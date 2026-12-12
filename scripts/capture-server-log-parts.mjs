import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createMyServersHandler } from "../supabase/functions/_shared/my-servers.ts";
import { getMyServerLogParts } from "../src/app/lib/hosting/server-files.ts";
import { createServerLogDownloadHandler } from "../src/app/lib/hosting/server-log-download.ts";

const [controlPlanePath, output] = process.argv.slice(2);
if (!controlPlanePath || !output) throw new Error("Usage: node --import tsx scripts/capture-server-log-parts.mjs <ControlPlane checkout> <output file>");
const controlPlane = resolve(controlPlanePath);
const requireControlPlane = createRequire(resolve(controlPlane, "package.json"));
const pino = requireControlPlane("pino");
const { HostingControlPlaneWebAdminServer } = await import(pathToFileURL(resolve(
    controlPlane, "src/hosting/control-plane/web/control-plane-web-admin-server.ts",
)).href);

const requestId = "11111111-1111-4111-8111-111111111111";
const serverId = "22222222-2222-4222-8222-222222222222";
const token = "local-log-parts-fixture-token";
const base = "Coop_server.log";
const third = "Coop_server.log.3";
const bytes = Buffer.from([0xff, 0x00, 0x0a]);
const options = { host: "127.0.0.1", port: 0 };
const reservation = createServer();
await new Promise(resolve => reservation.listen(options, resolve));
const { port } = reservation.address();
await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));

let filenames = [];
const verifyScope = (actor, requestedServer) => {
    assert.equal(actor.discordUserId, "1286659364455252030");
    assert.equal(requestedServer, serverId);
};
const server = new HostingControlPlaneWebAdminServer({
    bridge: { controller: {
        async listServerLogParts(actor, requestedServer) { verifyScope(actor, requestedServer); return filenames; },
        async downloadServerLogPart(actor, requestedServer, filename) {
            verifyScope(actor, requestedServer);
            return filenames.includes(filename) ? { filename, bytes: Buffer.from(bytes), byteSize: bytes.byteLength, next: null } : null;
        },
        async downloadLatestServerLog(actor, requestedServer) {
            verifyScope(actor, requestedServer);
            return { filename: base, bytes: Buffer.from(bytes) };
        },
    } },
    authenticator: { async authenticateUser(bearer) {
        assert.equal(bearer, token);
        return { supabaseUserId: requestId, discordUserId: "1286659364455252030" };
    } },
    logger: pino({ enabled: false }),
    guildId: "1286659364455252021", administratorRoleId: "1286659364455252022", port,
});

async function recordResponse(response) {
    const type = response.headers.get("content-type");
    return {
        status: response.status, contentType: type,
        ...(type === "application/octet-stream" ? {
            contentDisposition: response.headers.get("content-disposition"),
            contentLength: response.headers.get("content-length"),
            bodyBase64: Buffer.from(await response.arrayBuffer()).toString("base64"),
        } : { body: type?.startsWith("application/json") ? await response.json() : await response.text() }),
    };
}

const rows = [];
let row;
const actualFetch = globalThis.fetch;
const edge = createMyServersHandler({ allowedOrigins: ["https://website.test"], controlPlaneUrl: "https://cp.test",
    waitUntil: task => void task, fetchImplementation: async (url, init) => {
        const endpoint = new URL(String(url));
        const headers = new Headers(init.headers);
        row.controlPlaneRequest = { path: endpoint.pathname, method: init.method, accept: headers.get("accept"),
            authorization: "[redacted]", requestId: headers.get("x-request-id"), body: JSON.parse(init.body) };
        const response = await actualFetch(new URL(endpoint.pathname, "http://127.0.0.1:" + port), init);
        row.controlPlaneResponse = await recordResponse(response.clone());
        return response;
    },
});
globalThis.fetch = async (url, init) => {
    const endpoint = new URL(String(url));
    const headers = new Headers(init?.headers);
    headers.set("origin", "https://website.test");
    row.websiteRequest = { path: endpoint.pathname + endpoint.search, method: init?.method ?? "GET",
        accept: headers.get("accept"), authorization: "[redacted]" };
    const response = await edge(new Request(endpoint, { ...init, headers }));
    row.websiteResponse = await recordResponse(response.clone());
    return response;
};
const nativeDownload = createServerLogDownloadHandler({ getViewer: async () => ({ user: { id: requestId }, accessToken: token }) });
async function requestDownload(filename) {
    const url = new URL("https://website.test/api/servers/" + serverId + "/logs/download");
    if (filename !== undefined) url.searchParams.set("filename", filename);
    row.browserRequest = { path: url.pathname + url.search, method: "GET" };
    const response = await nativeDownload(new Request(url), { params: Promise.resolve({ serverId }) });
    row.browserResponse = await recordResponse(response);
    return row.browserResponse;
}
const originalUuid = crypto.randomUUID;
crypto.randomUUID = () => requestId;
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://edge.test";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "local-log-parts-fixture-key";

async function capture(name, run) {
    row = { name };
    await run();
    rows.push(row);
}

await server.start();
try {
    for (const [name, parts] of [["empty", []], ["single", [base]], ["gapped", [base, "Coop_server.log.1", third]]]) {
        filenames = parts;
        await capture(name, async () => assert.deepEqual(await getMyServerLogParts(token, serverId), parts));
    }
    await capture("named", async () => {
        const result = await requestDownload(third);
        assert.equal(result.status, 200);
        assert.deepEqual(Buffer.from(result.bodyBase64, "base64"), bytes);
        assert.match(result.contentDisposition, /Coop_server\.log\.3$/u);
    });
    await capture("missing", async () => {
        assert.equal((await requestDownload("Coop_server.log.2")).status, 404);
        assert.equal(row.websiteResponse.status, 404);
    });
    await capture("legacy", async () => {
        const result = await requestDownload();
        assert.equal(result.status, 200);
        assert.deepEqual(Buffer.from(result.bodyBase64, "base64"), bytes);
        assert.match(result.contentDisposition, /Coop_server\.log$/u);
    });
    await capture("unsafe-name", async () => {
        const endpoint = new URL("https://edge.test/functions/v1/my-servers");
        endpoint.search = new URLSearchParams({ resource: "download-server-log-part", serverId, filename: "../Coop_server.log" });
        const response = await fetch(endpoint, { headers: { authorization: "Bearer " + token, "x-request-id": requestId } });
        assert.equal(response.status, 400);
        assert.equal(row.controlPlaneRequest, undefined);
    });
    await writeFile(output, JSON.stringify({ schemaVersion: 1, contract: "managed-hosting.server-log-parts", rows }, null, 2) + "\n");
    process.stdout.write("Verified seven synthetic Website and ControlPlane log exchanges.\n");
} finally {
    await server.stop();
    globalThis.fetch = actualFetch;
    crypto.randomUUID = originalUuid;
}
