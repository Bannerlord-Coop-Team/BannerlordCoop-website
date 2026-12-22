import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import logPartsCapture from "../../../test/fixtures/server-log-parts/capture-v1.json" with { type: "json" };
import logPartsProvenance from "../../../test/fixtures/server-log-parts/provenance.json" with { type: "json" };
import ownerFileSizeCapture from "../../../test/fixtures/owner-file-admission/v2.json" with { type: "json" };
import { serverLogDownloadHeaders, MAXIMUM_SERVER_LOG_BYTES } from "../_shared/server-log-contract.ts";
import { createMyServersHandler } from "../_shared/my-servers.ts";
import { DEFAULT_MANAGED_SERVER_CONFIGURATION } from "../_shared/managed-server-configuration.ts";
import { withoutCatalogSettings } from "../_shared/managed-server-configuration.test-utils.ts";
import { parseRunnerConfigurationFile } from "../_shared/server-configuration-contract.ts";
import { parseOwnerFileMutation, parseOwnerFileDownload, parseOwnerFileResult, parseOwnerFileStatus, OWNER_CONFIGURATION_ERROR_CODES, OWNER_FILE_FAILURE_REASONS, OWNER_FILE_REJECTION_REASONS } from "../_shared/server-file-contract.ts";
const requestId = "aaaaaaaa-1111-4111-8111-111111111111";
const input = { action: "import-config", serverId: requestId, expectedUpdatedAt: "2026-09-13T00:00:00.000Z", managedConfig: DEFAULT_MANAGED_SERVER_CONFIGURATION };
const result = { kind: "configuration", outcome: "updated", updatedAt: "2026-09-13T00:00:01.000Z" };
const token = "original-token-with-enough-characters";
test("rejection reasons survive submission and status checks, accepting legacy responses without leaking private fields", async () => {
    for (const failureReason of [undefined, ...OWNER_FILE_REJECTION_REASONS]) {
        const rejected = { kind: "rejected", ...(failureReason === undefined ? {} : { failureReason }) };
        assert.deepEqual(parseOwnerFileResult(rejected), rejected);
        const run = handler(async (_url, init) => {
            const upstream = JSON.parse(String(init?.body));
            return Response.json({ version: 1, requestId: upstream.requestId, ok: true, result: rejected });
        });
        for (const req of [request(input), new Request(`https://edge.test/my-servers?resource=file-transfer-status&serverId=${requestId}&transferRequestId=${requestId}`,
            { headers: { authorization: `Bearer ${token}` } })]) {
            const response = await run(req);
            assert.equal(response.status, 200);
            assert.deepEqual((await response.json()).result, rejected);
        }
    }
    for (const extra of [{ failureReason: "private-token" }, { failureReason: null }, { message: "private data" }, { errorCode: "unsafe_file" }]) {
        const rejected = { kind: "rejected", ...extra };
        assert.throws(() => parseOwnerFileResult(rejected));
        const response = await handler(async (_url, init) => Response.json({ version: 1,
            requestId: JSON.parse(String(init?.body)).requestId, ok: true, result: rejected }))(request(input));
        assert.ok(response.status >= 400);
        assert.doesNotMatch(await response.text(), /private-token|private data/u);
    }
});
test("transfer failures accept only optional closed reasons and pass through the edge unchanged", async () => {
    const job = { kind: "job", outcome: "existing", jobId: requestId, action: "import-save", state: "failed" };
    assert.deepEqual(parseOwnerFileResult(job), job);
    for (const failureReason of OWNER_FILE_FAILURE_REASONS) {
        const failed = { ...job, failureReason };
        assert.deepEqual(parseOwnerFileResult(failed), failed);
        const response = await handler(async (_url, init) => {
            const upstream = JSON.parse(String(init?.body));
            return Response.json({ version: 1, requestId: upstream.requestId, ok: true, result: failed });
        })(new Request(`https://edge.test/my-servers?resource=file-transfer-status&serverId=${requestId}&transferRequestId=${requestId}`, { headers: { authorization: `Bearer ${token}` } }));
        assert.equal(response.status, 200);
        assert.deepEqual((await response.json()).result, failed);
    }
    for (const invalid of [{ ...job, failureReason: "https://private-object/token" }, { ...job, failureReason: null },
        { ...job, state: "queued", failureReason: "storage-unavailable" }, { ...job, errorCode: "secret" }]) {
        assert.throws(() => parseOwnerFileResult(invalid));
    }
});
function request(body: unknown, auth = true, id = true) { return new Request("https://edge.test/my-servers?resource=file-transfer", { method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: `Bearer ${token}` } : {}), ...(id ? { "x-request-id": requestId } : {}) }, body: JSON.stringify(body) }); }
function handler(fetchImplementation: typeof fetch) { return createMyServersHandler({ allowedOrigins: ["https://website.test"], controlPlaneUrl: "https://cp.test", waitUntil: () => {}, fetchImplementation }); }

// Catalog settings the expanded configuration below changes from their defaults.
const changedCatalogSettings = { preferredBattleHosts: ["00000000000000000"], pvpResponseTimerSeconds: 10 };
// Builds a configuration at the catalog defaults, the same one as a reply that omits them, and one that changes values.
function liveConfigurations() {
    const baseConfig = structuredClone(DEFAULT_MANAGED_SERVER_CONFIGURATION);
    baseConfig.modConfig.voice.sceneMaximumDistance = 75;
    baseConfig.modConfig.modOptions.coopClansEnabled = false;
    const omittingConfig = { ...baseConfig, modConfig: withoutCatalogSettings(baseConfig.modConfig) };
    const expandedConfig = { ...baseConfig, modConfig: { ...baseConfig.modConfig, modOptions: { ...baseConfig.modConfig.modOptions,
        wandererLimit: 1_001, playerBattleAiJoinWindowHours: 8_761, looterPartySizeMultiplier: 101, ...changedCatalogSettings } } };
    return { baseConfig, omittingConfig, expandedConfig };
}

test("a save status read fills settings the reply omits and accepts the expanded configuration", async () => {
    const { baseConfig, omittingConfig, expandedConfig } = liveConfigurations();
    for (const [sent, shown] of [[omittingConfig, baseConfig], [expandedConfig, expandedConfig]]) {
        for (const state of ["stopped", "running"]) {
            const files = { serverId: requestId, updatedAt: input.expectedUpdatedAt, operationState: state,
                observedGameState: state, activeSave: { saveId: requestId, displayName: "Default New Game" }, managedConfig: shown };
            const response = await handler(async (_url, init) => {
                const upstream = JSON.parse(String(init?.body));
                assert.equal(upstream.operation, "server-files");
                return Response.json({ version: 1, requestId: upstream.requestId, ok: true, result: { ...files, managedConfig: sent } });
            })(new Request(`https://edge.test/my-servers?resource=files&serverId=${requestId}`, { headers: { authorization: `Bearer ${token}` } }));
            const body = await response.json();
            assert.equal(response.status, 200, JSON.stringify(body.error));
            assert.deepEqual(body.result, { ...files, managedConfig: sent });
            assert.deepEqual(parseOwnerFileStatus(body.result), files);
        }
    }
});

test("a gameplay config read omits catalog settings at their defaults on the wire and fills them for the editor", async () => {
    const { baseConfig, omittingConfig, expandedConfig } = liveConfigurations();
    const expandedWire = withoutCatalogSettings(expandedConfig.modConfig);
    Object.assign(expandedWire.modOptions, changedCatalogSettings);
    const read = (settings: unknown) => handler(async () => Response.json({ requestId, ok: true,
        result: { configPart: "mod", revision: "a".repeat(64), settings } }))(
        new Request(`https://edge.test/my-servers?resource=config&serverId=${requestId}&configPart=mod`, { headers: { authorization: `Bearer ${token}` } }));
    for (const { sent, wired, shown } of [
        { sent: omittingConfig.modConfig, wired: omittingConfig.modConfig, shown: baseConfig.modConfig },
        { sent: expandedConfig.modConfig, wired: expandedWire, shown: expandedConfig.modConfig },
    ]) {
        const response = await read(sent);
        assert.equal(response.status, 200);
        const { result } = await response.json();
        assert.deepEqual(result.settings, wired);
        assert.deepEqual(parseRunnerConfigurationFile(result).settings, shown);
    }
    const invalid = { ...expandedConfig.modConfig, modOptions: { ...expandedConfig.modConfig.modOptions, preferredBattleHosts: ["invalid"] } };
    assert.equal((await read(invalid)).status, 502);
});

test("configuration transfer preserves verified bearer, exact input and durable request ID", async () => {
    const response = await handler(async (url, init) => {
        assert.equal(String(url), "https://cp.test/v1/user/files");
        assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${token}`);
        const wired = { ...input, managedConfig: { ...input.managedConfig, modConfig: withoutCatalogSettings(input.managedConfig.modConfig) } };
        assert.deepEqual(JSON.parse(String(init?.body)), { version: 1, requestId, operation: "file-transfer", input: wired });
        return Response.json({ version: 1, requestId, ok: true, result });
    })(request(input));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
});

test("replays captured control-plane admission replies for file transfers and save downloads", async () => {
    const fixturePath = new URL("../../../test/fixtures/owner-file-admission/", import.meta.url);
    const capture = readFileSync(new URL("v1.json", fixturePath), "utf8").replaceAll("\r\n", "\n");
    const { fixtureSha256 } = JSON.parse(readFileSync(new URL("provenance-v1.json", fixturePath), "utf8"));
    assert.equal(createHash("sha256").update(capture).digest("hex"), fixtureSha256);
    const { schemaVersion, exchanges } = JSON.parse(capture);
    assert.equal(schemaVersion, 1);
    assert.equal(exchanges.length, 6);
    for (const { path, request: upstream, status, retryAfter, response: envelope } of exchanges) {
        const run = handler(async (url, init) => {
            assert.equal(String(url), `https://cp.test${path}`);
            assert.equal(init?.method, "POST");
            assert.deepEqual(JSON.parse(String(init?.body)), upstream);
            return Response.json(envelope, { status, headers: retryAfter ? { "Retry-After": retryAfter } : undefined });
        });
        const url = new URL(`https://edge.test/my-servers?resource=${upstream.operation}`);
        const headers = { authorization: `Bearer ${token}`, origin: "https://website.test", "x-request-id": upstream.requestId };
        if (upstream.operation === "download-save-export") {
            for (const [key, value] of Object.entries(upstream.input)) url.searchParams.set(key, String(value));
        }
        const options = upstream.operation === "file-transfer"
            ? { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(upstream.input) }
            : { headers };
        const response = await run(new Request(url, options));
        assert.equal(response.status, status);
        assert.equal(response.headers.get("Retry-After"), retryAfter);
        assert.match(response.headers.get("access-control-expose-headers") ?? "", /\bretry-after\b/u);
        assert.deepEqual(await response.json(), envelope);
    }
});

test("log admission relays the retry delay when present and accepts older throttles without it", async () => {
    for (const retryAfter of ["2", null]) {
        const run = handler(async (_url, init) => Response.json({
            version: 1, requestId: new Headers(init?.headers).get("x-request-id"), ok: false,
            error: { code: "rate_limited", retryable: true, message: "Try again shortly." },
        }, { status: 429, headers: retryAfter ? { "Retry-After": retryAfter } : undefined }));
        const response = await run(new Request(`https://edge.test/my-servers?resource=download-server-log&serverId=${requestId}`,
            { headers: { authorization: `Bearer ${token}` } }));
        assert.equal(response.status, 429);
        assert.equal(response.headers.get("Retry-After"), retryAfter);
        assert.equal((await response.json()).error.code, "rate_limited");
    }
});

test("rejects forged privileges, secret config fields, unsafe file pairs and absent auth/correlation before forwarding", async () => {
    let calls = 0;
    const run = handler(async () => { calls++; throw Error("Unexpected fetch"); });
    for (const req of [request(input, false), request(input, true, false), request({ ...input, role: "owner" }), request({ ...input, managedConfig: { ...input.managedConfig, password: "secret" } })]) assert.ok((await run(req)).status >= 400);
    assert.equal(calls, 0);
    const save = { action: "import-save", serverId: requestId, expectedUpdatedAt: input.expectedUpdatedAt, displayName: "Campaign", files: [{ basename: "Campaign.sav", base64: "YQ==" }, { basename: "Campaign.json", base64: "e30=" }] };
    assert.deepEqual(parseOwnerFileMutation(save), save);
    for (const name of ["../Campaign.sav", "Campaign.zip", "Other.sav", "Campaign\\file.sav"]) assert.throws(() => parseOwnerFileMutation({ ...save, files: [{ ...save.files[0], basename: name }, save.files[1]] }));
    assert.throws(() => parseOwnerFileMutation({ ...save, files: [{ ...save.files[0], base64: "a" }, save.files[1]] }));
    assert.throws(() => parseOwnerFileMutation({ ...save, files: [{ ...save.files[0], base64: "!AAA" }, save.files[1]] }));
});

test("replays the paired 30 MiB acceptance and one-byte combined refusal", async () => {
    const fixturePath = new URL("../../../test/fixtures/owner-file-admission/", import.meta.url);
    const capture = readFileSync(new URL("v2.json", fixturePath), "utf8").replaceAll("\r\n", "\n");
    const { fixtureSha256 } = JSON.parse(readFileSync(new URL("provenance.json", fixturePath), "utf8"));
    assert.equal(createHash("sha256").update(capture).digest("hex"), fixtureSha256);
    assert.equal(ownerFileSizeCapture.schemaVersion, 2);
    assert.deepEqual(ownerFileSizeCapture.exchanges.map(({ status }) => status), [200, 413]);
    for (const exchange of ownerFileSizeCapture.exchanges) {
        const { request: recorded, requestBytes, requestSha256, status, retryAfter, response: envelope } = exchange;
        const files = recorded.input.files.map(({ basename, byteSize, fillByte, prefixBase64 }) => {
            const bytes = Buffer.alloc(byteSize, fillByte);
            Buffer.from(prefixBase64, "base64").copy(bytes);
            return { basename, base64: bytes.toString("base64") };
        });
        const input = { ...recorded.input, files };
        const wire = JSON.stringify({ ...recorded, input });
        assert.equal(Buffer.byteLength(wire), requestBytes);
        assert.equal(createHash("sha256").update(wire).digest("hex"), requestSha256);
        let calls = 0;
        const run = handler(async (url, init) => {
            calls++;
            assert.equal(status, 200, "Edge must refuse the oversized pair before forwarding");
            assert.equal(String(url), `https://cp.test${exchange.path}`);
            assert.equal(init?.method, exchange.method);
            assert.equal(new Headers(init?.headers).get("x-request-id"), recorded.requestId);
            assert.equal(String(init?.body), wire);
            return Response.json(envelope, { status });
        });
        const response = await run(new Request("https://edge.test/my-servers?resource=file-transfer", {
            method: exchange.method, headers: { authorization: `Bearer ${token}`,
                "content-type": "application/json", "x-request-id": recorded.requestId },
            body: JSON.stringify(input),
        }));
        assert.equal(response.status, status);
        assert.equal(response.headers.get("Retry-After"), retryAfter);
        assert.deepEqual(await response.json(), envelope);
        assert.equal(calls, Number(status === 200));
    }
});

test("refuses a companion one byte over its independent limit before forwarding", async () => {
    const response = await handler(async () => assert.fail("Oversized companion must not be forwarded"))(request({
        action: "import-save", serverId: requestId, expectedUpdatedAt: input.expectedUpdatedAt, displayName: "Campaign",
        files: [
            { basename: "Campaign.sav", base64: "YQ==" },
            { basename: "Campaign.json", base64: Buffer.alloc(5 * 1_048_576 + 1).toString("base64") },
        ],
    }));
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), {
        version: 1, requestId, ok: false, error: {
            code: "payload_too_large", message: "The companion .json file must be 5 MiB or less.", retryable: false,
        },
    });
});

test("refuses a declared or streamed file-transfer JSON body over 42 MiB", async () => {
    const maximumBytes = 42 * 1_048_576;
    const run = handler(async () => assert.fail("Oversized bodies must not be forwarded"));
    for (const incoming of [
        new Request("https://edge.test/my-servers?resource=file-transfer", {
            method: "POST", headers: { authorization: `Bearer ${token}`, "x-request-id": requestId,
                "content-type": "application/json", "content-length": String(maximumBytes + 1) },
        }),
        request(" ".repeat(maximumBytes - 1)),
    ]) {
        const response = await run(incoming);
        assert.equal(response.status, 413);
        assert.deepEqual(await response.json(), {
            version: 1, requestId, ok: false, error: {
                code: "payload_too_large", message: "The JSON request body must be 42 MiB or less.", retryable: false,
            },
        });
    }
});

test("download response has its own bounded allowance and retains binary data larger than normal mutation results", async () => {
    const base64 = Buffer.alloc(100_000, 7).toString("base64");
    const download = { kind: "file", fileName: "Campaign.zip", byteSize: 100_000, base64 };
    const response = await handler(async (_url, init) => {
        const upstream = JSON.parse(String(init?.body));
        assert.equal(upstream.operation, "download-save-export");
        return Response.json({ version: 1, requestId: upstream.requestId, ok: true, result: download });
    })(new Request(`https://edge.test/my-servers?resource=download-save-export&serverId=${requestId}&transferRequestId=${requestId}`, { headers: { authorization: `Bearer ${token}` } }));
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).result, download);
    assert.throws(() => parseOwnerFileDownload({ ...download, fileName: "../secret" }));
    assert.throws(() => parseOwnerFileDownload({ ...download, byteSize: 1 }));
    assert.throws(() => parseOwnerFileDownload({ kind: "link", url: "javascript:alert(1)", byteSize: 100, expiresAt: input.expectedUpdatedAt }));
});

test("correlation and downstream validation failures remain unconfirmed, never successful", async () => {
    for (const response of [{ version: 1, requestId: "bbbbbbbb-1111-4111-8111-111111111111", ok: true, result }, { version: 1, requestId, ok: true, result: { ...result, password: "forbidden" } }]) {
        assert.equal((await handler(async () => Response.json(response))(request(input))).status, 502);
    }
});

test("individual config imports forward only the selected patch and reject host settings", async () => {
    for (const selection of [{ configPart: "server", settings: { autosaveMinutes: 10 } }, { configPart: "mod", settings: { modOptions: { autoPauseEnabled: false } } }]) {
        const patch = { action: "import-config", serverId: input.serverId, expectedUpdatedAt: input.expectedUpdatedAt, ...selection };
        assert.equal((await handler(async (_url, init) => {
            assert.deepEqual(JSON.parse(String(init?.body)).input, patch);
            return Response.json({ version: 1, requestId, ok: true, result });
        })(request(patch))).status, 200);
    }
    let forwarded = false;
    const response = await handler(async () => { forwarded = true; throw Error("Unexpected request"); })(request({ action: "import-config", serverId: input.serverId, expectedUpdatedAt: input.expectedUpdatedAt, configPart: "server", settings: { autosaveMinutes: 10, password: "forbidden" } }));
    assert.equal(response.status, 400); assert.equal(forwarded, false);
});


test("latest log download forwards server and bearer and preserves file bytes", async () => {
    const bytes = new Uint8Array(100_000).fill(7);
    const headers = { "content-type": "application/octet-stream", "content-disposition": "attachment; filename*=UTF-8''server-%C3%A9.log", "content-length": String(bytes.length) };
    const response = await handler(async (url, init) => {
        assert.equal(String(url), "https://cp.test/api/v1/logs/latest");
        assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${token}`);
        const upstream = JSON.parse(String(init?.body));
        assert.equal(init?.method, "POST");
        assert.deepEqual(upstream, { serverId: requestId });
        assert.equal(new Headers(init?.headers).get("accept"), "application/octet-stream");
        return new Response(bytes, { headers });
    })(new Request(`https://edge.test/my-servers?resource=download-server-log&serverId=${requestId}`, { headers: { authorization: `Bearer ${token}` } }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("content-disposition"), headers["content-disposition"]);
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
    const atLimit = new Headers({ ...headers, "content-length": String(MAXIMUM_SERVER_LOG_BYTES) });
    assert.deepEqual(serverLogDownloadHeaders(atLimit), { filename: "server-é.log", byteSize: 100 * 1_048_576 });
    atLimit.set("content-length", String(MAXIMUM_SERVER_LOG_BYTES + 1));
    assert.throws(() => serverLogDownloadHeaders(atLimit));
});

test("log inventory and named parts use the authenticated owner envelope", async () => {
    const bytes = Uint8Array.of(0, 10, 255);
    const run = handler(async (url, init) => {
        assert.equal(String(url), "https://cp.test/v1/user/control-plane");
        const headers = new Headers(init?.headers);
        const upstream = JSON.parse(String(init?.body));
        assert.equal(headers.get("authorization"), "Bearer " + token);
        assert.equal(upstream.version, 1);
        assert.equal(upstream.requestId, requestId);
        if (upstream.operation === "server-log-parts") {
            assert.deepEqual(upstream.input, { serverId: requestId });
            return Response.json({ version: 1, requestId, ok: true, result: { filenames: ["Coop_server.log", "Coop_server.log.3"] } });
        }
        assert.equal(upstream.operation, "download-server-log-part");
        assert.deepEqual(upstream.input, { serverId: requestId, filename: "Coop_server.log.3" });
        assert.equal(headers.get("accept"), "application/octet-stream");
        return new Response(bytes, { headers: {
            "content-type": "application/octet-stream", "content-length": "3",
            "content-disposition": 'attachment; filename="Coop_server.log.3"',
        } });
    });
    const endpoint = new URL("https://edge.test/my-servers");
    endpoint.search = new URLSearchParams({ resource: "server-log-parts", serverId: requestId }).toString();
    const headers = { authorization: "Bearer " + token, "x-request-id": requestId };
    const listed = await run(new Request(endpoint, { headers }));
    assert.deepEqual(await listed.json(), {
        version: 1, requestId, ok: true, result: { filenames: ["Coop_server.log", "Coop_server.log.3"] },
    });

    endpoint.searchParams.set("resource", "download-server-log-part");
    for (const filename of ["../Coop_server.log", "Coop_server.log.8", "Coop_server.log.01", "Coop_server.log.3\n"]) {
        endpoint.searchParams.set("filename", filename);
        assert.equal((await run(new Request(endpoint, { headers }))).status, 400);
    }
    endpoint.searchParams.set("filename", "Coop_server.log.3");
    const part = await run(new Request(endpoint, { headers }));
    assert.equal(part.status, 200);
    assert.deepEqual(new Uint8Array(await part.arrayBuffer()), bytes);

    for (const filename of ["Coop_server.log.1", "Coop_server.log.8"]) {
        const wrong = handler(async () => new Response(bytes, { headers: {
            "content-type": "application/octet-stream", "content-length": "3",
            "content-disposition": 'attachment; filename="' + filename + '"',
        } }));
        assert.equal((await wrong(new Request(endpoint, { headers }))).status, 502);
    }
});

test("replays the paired server log exchanges through the Edge handler", async () => {
    const fixture = readFileSync(new URL("../../../test/fixtures/server-log-parts/capture-v1.json", import.meta.url));
    assert.equal(createHash("sha256").update(fixture).digest("hex"), logPartsProvenance.captureSha256);
    for (const row of logPartsCapture.rows) {
        let forwarded = 0;
        const run = handler(async (url, init) => {
            forwarded++;
            assert.ok(row.controlPlaneRequest && row.controlPlaneResponse, row.name);
            const requestHeaders = new Headers(init?.headers);
            assert.equal(new URL(String(url)).pathname, row.controlPlaneRequest.path);
            assert.equal(init?.method, row.controlPlaneRequest.method);
            assert.equal(requestHeaders.get("authorization"), "Bearer " + token);
            assert.equal(requestHeaders.get("accept"), row.controlPlaneRequest.accept);
            assert.deepEqual(JSON.parse(String(init?.body)), row.controlPlaneRequest.body);
            const upstream = row.controlPlaneResponse;
            const headers = { "content-type": upstream.contentType };
            if (upstream.bodyBase64 !== undefined) {
                return new Response(new Uint8Array(Buffer.from(upstream.bodyBase64, "base64")), {
                    status: upstream.status,
                    headers: { ...headers, "content-disposition": upstream.contentDisposition, "content-length": upstream.contentLength },
                });
            }
            return new Response(JSON.stringify(upstream.body), { status: upstream.status, headers });
        });
        const response = await run(new Request(new URL(row.websiteRequest.path, "https://edge.test"), {
            headers: { authorization: "Bearer " + token, "x-request-id": row.controlPlaneRequest?.requestId ?? requestId },
        }));
        const expected = row.websiteResponse;
        assert.equal(forwarded, row.controlPlaneRequest ? 1 : 0, row.name);
        assert.equal(response.status, expected.status, row.name);
        assert.equal(response.headers.get("content-type"), expected.contentType, row.name);
        if (expected.bodyBase64 !== undefined) {
            assert.equal(response.headers.get("content-disposition"), expected.contentDisposition, row.name);
            assert.equal(response.headers.get("content-length"), expected.contentLength, row.name);
            assert.equal(Buffer.from(await response.arrayBuffer()).toString("base64"), expected.bodyBase64, row.name);
        } else {
            // The edge validates the incoming request before there is an upstream request ID.
            const body = expected.body && { ...expected.body, requestId: row.controlPlaneRequest?.requestId ?? requestId };
            assert.deepEqual(await response.json(), body, row.name);
        }
    }
});

test("latest log rejects path input and reports an empty directory", async () => {
    const run = handler(async (_url, init) => {
        return Response.json({ version: 1, requestId: new Headers(init?.headers).get("x-request-id"), ok: false,
            error: { code: "log_not_found", message: "No game log file is available.", retryable: false } }, { status: 404 });
    });
    const url = `https://edge.test/my-servers?resource=download-server-log&serverId=${requestId}`;
    const headers = { authorization: `Bearer ${token}` };
    assert.equal((await run(new Request(`${url}&path=../secret`, { headers }))).status, 400);
    assert.equal((await run(new Request(url))).status, 401);
    const response = await run(new Request(url, { headers }));
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, "log_not_found");
});


test("direct log download preserves access errors and rejects JSON success without retrying", async () => {
    for (const status of [404, 200]) {
        let calls = 0;
        const run = handler(async (_url, init) => {
            calls++;
            const id = new Headers(init?.headers).get("x-request-id");
            if (status === 404) return Response.json({ version: 1, requestId: id, ok: false,
                error: { code: "server_not_found", message: "Managed server is unavailable.", retryable: false } }, { status });
            return Response.json({ version: 1, requestId: id, ok: true, result: null });
        });
        const response = await run(new Request(`https://edge.test/my-servers?resource=download-server-log&serverId=${requestId}`, {
            headers: { authorization: `Bearer ${token}` },
        }));
        assert.equal(response.status, status === 404 ? 404 : 502);
        assert.equal((await response.json()).error.code, status === 404 ? "server_not_found" : "invalid_response");
        assert.equal(calls, 1);
    }
});

const configFile = { configPart: "server", revision: "a".repeat(64), settings: DEFAULT_MANAGED_SERVER_CONFIGURATION.serverConfig };
const configRequest = { action: "save-config", serverId: requestId, configPart: "server", expectedRevision: configFile.revision, settings: configFile.settings };
const adapterReadId = "dddddddd-1111-4111-8111-111111111111";
function configPost(body: unknown, id = true) {
    return new Request("https://edge.test/my-servers", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(id ? { "x-request-id": requestId } : {}) }, body: JSON.stringify(body) });
}
function configGet(query: string) {
    return new Request(`https://edge.test/my-servers?resource=config&${query}`, { headers: { authorization: `Bearer ${token}`, "x-request-id": requestId } });
}

test("configuration read forwards a bodiless GET with the exact query and presents the website envelope", async () => {
    const response = await handler(async (url, init) => {
        assert.equal(String(url), `https://cp.test/api/v1/config?serverId=${requestId}&configPart=server`);
        assert.equal(init?.method, "GET");
        assert.equal(init?.body, undefined);
        const headers = new Headers(init?.headers);
        assert.equal(headers.get("authorization"), `Bearer ${token}`);
        assert.equal(headers.get("content-type"), null);
        return Response.json({ ok: true, requestId: adapterReadId, result: configFile });
    })(configGet(`serverId=${requestId}&configPart=server`));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await response.json(), { version: 1, requestId, ok: true, result: configFile });
});

test("configuration read normalizes adapter failures correlated with its own read ID and rejects bad queries", async () => {
    let calls = 0;
    const run = handler(async () => {
        calls++;
        return Response.json({ version: 1, requestId: adapterReadId, ok: false, error: { code: "server_not_found", message: "Managed server is unavailable.", retryable: false } }, { status: 404 });
    });
    const response = await run(configGet(`serverId=${requestId}&configPart=mod`));
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { version: 1, requestId, ok: false, error: { code: "server_not_found", message: "Managed server is unavailable.", retryable: false } });
    for (const query of [`serverId=${requestId}&configPart=combined`, `serverId=${requestId}`, `serverId=${requestId}&configPart=server&path=x`]) {
        assert.equal((await run(configGet(query))).status, 400);
    }
    assert.equal(calls, 1);
});

test("configuration write requires a durable request ID, forwards exact settings and rejects host fields or foreign results", async () => {
    const written = { ...configFile, revision: "b".repeat(64) };
    const response = await handler(async (url, init) => {
        assert.equal(String(url), "https://cp.test/api/v1/config");
        assert.equal(init?.method, "POST");
        assert.equal(new Headers(init?.headers).get("x-request-id"), requestId);
        assert.deepEqual(JSON.parse(String(init?.body)), { requestId, serverId: requestId, configPart: "server", expectedRevision: configFile.revision, settings: configFile.settings });
        return Response.json({ ok: true, requestId, result: written });
    })(configPost(configRequest));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { version: 1, requestId, ok: true, result: written });
    let calls = 0;
    const rejecting = handler(async () => { calls++; throw Error("Unexpected fetch"); });
    for (const req of [configPost(configRequest, false), configPost({ ...configRequest, settings: { ...configFile.settings, password: "forbidden" } }),
        configPost({ ...configRequest, expectedRevision: "stale" }), configPost({ ...configRequest, configPart: "combined" }), configPost({ ...configRequest, path: "/etc" })]) {
        assert.equal((await rejecting(req)).status, 400);
    }
    assert.equal(calls, 0);
    for (const upstream of [
        { ok: true, requestId, result: { configPart: "mod", revision: configFile.revision, settings: DEFAULT_MANAGED_SERVER_CONFIGURATION.modConfig } },
        { ok: true, requestId: adapterReadId, result: configFile },
        { ok: true, requestId, result: { ...configFile, settings: { ...configFile.settings, password: "leak" } } },
        { version: 1, requestId, ok: true, result: configFile },
    ]) assert.equal((await handler(async () => Response.json(upstream))(configPost(configRequest))).status, 502);
    const conflict = await handler(async () => Response.json({ version: 1, requestId, ok: false, error: { code: "configuration_unavailable", message: "The runner configuration operation could not be confirmed.", retryable: false } }, { status: 409 }))(configPost(configRequest));
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).error.code, "configuration_unavailable");
});

test("gameplay writes, reads and full imports omit catalog settings only at their defaults", async () => {
    const { modConfig } = DEFAULT_MANAGED_SERVER_CONFIGURATION;
    const omitted = withoutCatalogSettings(modConfig);
    const changed = { mapClickChangesTime: false, spawnRateWanderers: 10 };
    const changedSettings = { ...modConfig, modOptions: { ...modConfig.modOptions, ...changed } };
    const changedWire = { ...omitted, modOptions: { ...omitted.modOptions, ...changed } };
    for (const [sent, expected] of [[modConfig, omitted], [omitted, omitted], [changedSettings, changedWire]]) {
        const written = { configPart: "mod", revision: "b".repeat(64), settings: expected };
        const write = { ...configRequest, configPart: "mod", settings: sent };
        const saved = await handler(async (_url, init) => {
            assert.deepEqual(JSON.parse(String(init?.body)).settings, expected);
            // A newer control plane may answer with the default spelled out.
            return Response.json({ ok: true, requestId, result: { ...written, settings: sent } });
        })(configPost(write));
        assert.equal(saved.status, 200);
        assert.deepEqual((await saved.json()).result, written);
        const imported = await handler(async (_url, init) => {
            assert.deepEqual(JSON.parse(String(init?.body)).input.managedConfig.modConfig, expected);
            return Response.json({ version: 1, requestId, ok: true, result });
        })(request({ ...input, managedConfig: { ...input.managedConfig, modConfig: sent } }));
        assert.equal(imported.status, 200);
    }
});

test("a gameplay patch reaches the control plane with exactly the map click value it names", async () => {
    const patch = { action: "import-config", serverId: requestId, expectedUpdatedAt: input.expectedUpdatedAt,
        configPart: "mod", settings: { modOptions: { mapClickChangesTime: true } } };
    const response = await handler(async (_url, init) => {
        assert.deepEqual(JSON.parse(String(init?.body)).input, patch);
        return Response.json({ version: 1, requestId, ok: true, result });
    })(request(patch));
    assert.equal(response.status, 200);
});

test("typed configuration refusals pass through direct writes and transfer results unchanged", async () => {
    for (const code of OWNER_CONFIGURATION_ERROR_CODES) {
        const error = { code, message: "mapClickChangesTime is unavailable for this server.", retryable: false };
        const write = await handler(async () => Response.json({ version: 1, requestId, ok: false, error }, { status: 409 }))(
            configPost({ ...configRequest, configPart: "mod", settings: DEFAULT_MANAGED_SERVER_CONFIGURATION.modConfig }));
        assert.equal(write.status, 409);
        assert.deepEqual((await write.json()).error, error);
        const rejected = { kind: "rejected", configurationError: { code, message: error.message } };
        const transfer = await handler(async () => Response.json({ version: 1, requestId, ok: true, result: rejected }))(request(input));
        assert.equal(transfer.status, 200);
        assert.deepEqual((await transfer.json()).result, rejected);
    }
});

test("transfer results reject unknown, unbounded or unprintable configuration errors", () => {
    const valid = { code: "configuration_agent_unsupported", message: "Server-side update required." };
    for (const configurationError of [null, { ...valid, code: "internal_error" }, { ...valid, message: "" },
        { ...valid, message: "x".repeat(501) }, { ...valid, message: "line\nbreak" }, { ...valid, extra: "private" }]) {
        assert.throws(() => parseOwnerFileResult({ kind: "rejected", configurationError }));
    }
    assert.throws(() => parseOwnerFileResult({ ...result, configurationError: valid }));
});
