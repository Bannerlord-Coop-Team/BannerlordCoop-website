import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createMyServersHandler } from "../../../../supabase/functions/_shared/my-servers.ts";
import { getMyServerCampaignResetStatus, listMyServerCampaigns, resetMyServerCampaign } from "./server-campaigns.ts";
import { MyServersApiError } from "./my-servers.ts";

const fixtureBytes = readFileSync(new URL("../../../../test/fixtures/campaign-reset/v1.json", import.meta.url));
const fixture = JSON.parse(fixtureBytes.toString("utf8"));
const captureBytes = readFileSync(new URL("../../../../test/fixtures/campaign-reset/capture-v1.json", import.meta.url));
const capture = JSON.parse(captureBytes.toString("utf8"));
const provenance = JSON.parse(readFileSync(new URL("../../../../test/fixtures/campaign-reset/provenance.json", import.meta.url), "utf8"));
const { serverId, jobId } = fixture;
const originalFetch = globalThis.fetch;
const previous = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY };
afterEach(() => {
    globalThis.fetch = originalFetch;
    for (const [name, value] of [["NEXT_PUBLIC_SUPABASE_URL", previous.url], ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", previous.key]]) {
        if (value === undefined) delete process.env[name!]; else process.env[name!] = value;
    }
});

test("campaign list replays the paired HTTP exchanges and retries only an old reader refusal", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://website.fixture.invalid";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "synthetic-publishable-key-for-campaigns";
    const { request, response, empty } = JSON.parse(readFileSync(new URL("../../../../test/fixtures/campaign-mods/v1.json", import.meta.url), "utf8"));
    const requests: unknown[] = [];
    let reply = response;
    const edge = createMyServersHandler({ allowedOrigins: ["https://website.fixture.invalid"], controlPlaneUrl: "https://cp.fixture.invalid", waitUntil: () => undefined,
        fetchImplementation: async (_, init) => {
            const body = JSON.parse(String(init?.body));
            requests.push({ ...body, requestId: request.requestId });
            if (!reply && body.input.includeModIds) return Response.json({ version: 1, requestId: body.requestId, ok: false,
                error: { code: "invalid_request", retryable: false, message: "Invalid request" } }, { status: 400 });
            return Response.json({ ...(reply ?? empty), requestId: body.requestId });
        } });
    globalThis.fetch = async (input, init) => edge(new Request(input, init));
    const list = () => listMyServerCampaigns("synthetic-owner-token", request.input.serverId);
    assert.deepEqual((await list()).items, response.result.items);
    reply = empty;
    assert.deepEqual((await list()).items, []);
    reply = null;
    assert.deepEqual((await list()).items, []);
    const legacy = structuredClone(request);
    delete legacy.input.includeModIds;
    assert.deepEqual(requests, [request, request, request, legacy]);
    for (const ids of [["Native"], ["<script>"], ["x".repeat(65)], Array(129).fill("mod")]) {
        reply = structuredClone(response);
        reply.result.items[0].modIds = ids;
        await assert.rejects(list(), (error: unknown) => error instanceof MyServersApiError && error.code === "invalid_response");
    }
});

function wire(response: (requestId: string) => Response) {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://website.fixture.invalid";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "synthetic-publishable-key-for-reset-contract";
    let edgeCalls = 0; let upstreamCalls = 0;
    const requestFailures: unknown[] = [];
    const edge = createMyServersHandler({ allowedOrigins: ["https://website.fixture.invalid"], controlPlaneUrl: "https://cp.fixture.invalid", waitUntil: () => undefined, fetchImplementation: async (url, init) => {
        upstreamCalls++;
        try {
        assert.equal(String(url), "https://cp.fixture.invalid/v1/user/control-plane");
        assert.equal(init?.method, "POST");
        assert.equal(new Headers(init.headers).get("authorization"), "Bearer synthetic-owner-token");
        const body = JSON.parse(String(init.body));
        assert.deepEqual(Object.keys(body).sort(), ["input", "operation", "requestId", "version"]);
        assert.equal(body.version, 1);
        assert.equal(new Headers(init.headers).get("x-request-id"), body.requestId);
        assert.deepEqual([...new Headers(init.headers).keys()].sort(), ["authorization", "content-type", "x-request-id"]);
        assert.deepEqual(body.input, { serverId, jobId, includeModRemoval: true });
        assert.equal(body.operation, "reset-campaign-status");
        return response(body.requestId);
        } catch (error) { requestFailures.push(error); throw error; }
    } });
    globalThis.fetch = async (input, init) => {
        edgeCalls++;
        try {
        const url = new URL(String(input));
        assert.equal(url.origin + url.pathname, "https://website.fixture.invalid/functions/v1/my-servers");
        assert.deepEqual(Object.fromEntries(url.searchParams), { resource: "reset-campaign-status", serverId, jobId });
        assert.equal(init?.method, "GET"); assert.equal(init.body, undefined);
        assert.equal(new Headers(init.headers).get("authorization"), "Bearer synthetic-owner-token");
        assert.deepEqual([...new Headers(init.headers).keys()].sort(), ["accept", "apikey", "authorization", "x-campaign-mod-removal", "x-request-id"]);
        assert.equal(init.cache, "no-store");
        return edge(new Request(url, init));
        } catch (error) { requestFailures.push(error); throw error; }
    };
    return () => { assert.deepEqual(requestFailures, []); assert.equal(edgeCalls, 1); assert.equal(upstreamCalls, 1); };
}

test("paired reset fixture and recorded exchanges retain both implementation heads and content digests", () => {
    assert.equal(fixture.schemaVersion, 1);
    assert.equal(fixture.contract, "managed-hosting.campaign-reset-status");
    assert.equal(provenance.schemaVersion, 1);
    assert.equal(createHash("sha256").update(fixtureBytes).digest("hex"), provenance.fixtureSha256);
    assert.equal(createHash("sha256").update(captureBytes).digest("hex"), provenance.captureSha256);
    assert.equal(capture.fixtureSha256, provenance.fixtureSha256);
    assert.equal(capture.cpHead, provenance.producer.captureHead);
    assert.equal(capture.websiteHead, provenance.consumer.captureHead);
    assert.equal(capture.legacyHead, provenance.olderProducerHead);
});

test("real Website client and Edge consume the fixed refusal without submitting another reset", async () => {
    const { state, errorCode, instruction } = fixture.terminalFailures[0];
    const failure = { state, errorCode, instruction };
    // The recorded result came through the real CP HTTP/IPC/runtime; only synthetic identity bindings are replaced.
    const result = { ...capture.exchanges[2].response.body.result, serverId, jobId };
    assert.deepEqual(result, { serverId, jobId, ...failure });
    const check = wire(requestId => Response.json({ version: 1, requestId, ok: true, result }));
    const status = await getMyServerCampaignResetStatus("synthetic-owner-token", serverId, jobId);
    assert.deepEqual(status, result);
    check();
});

test("the client and Edge request and validate the legacy upload refusal", async () => {
    const refusal = JSON.parse(readFileSync("test/fixtures/campaign-reset/mod-removal-v1.json", "utf8"));
    const result = { ...refusal.result, serverId, jobId };
    const check = wire(requestId => Response.json({ ...refusal, requestId, result }));
    assert.deepEqual(await getMyServerCampaignResetStatus("synthetic-owner-token", serverId, jobId), result);
    check();
});

test("the client and Edge accept only a bounded list of owner mod IDs on a refused Reset", async () => {
    const refusal = JSON.parse(readFileSync("test/fixtures/campaign-reset/mod-refusal-v1.json", "utf8"));
    const result = { ...refusal.result, serverId, jobId };
    for (const modIds of [["LostRecord"], []]) {
        const check = wire(requestId => Response.json({ ...refusal, requestId, result: { ...result, modIds } }));
        assert.deepEqual(await getMyServerCampaignResetStatus("synthetic-owner-token", serverId, jobId), { ...result, modIds });
        check();
    }
    for (const change of [{ modIds: ["Native"] }, { modIds: ["../private"] }, { modIds: Array(129).fill("LostRecord") },
        { errorCode: "operation_failed" }, { state: "cancelled" }, { instruction: "raw details" }, { modIds: undefined }]) {
        const check = wire(requestId => Response.json({ ...refusal, requestId, result: { ...result, ...change } }));
        await assert.rejects(getMyServerCampaignResetStatus("synthetic-owner-token", serverId, jobId), MyServersApiError);
        check();
    }
});

test("reader-first deployment tolerates only structured old-peer refusals and never resubmits Reset", async () => {
    for (const peer of fixture.unsupported) {
        const check = wire(requestId => Response.json({ version: 1, requestId, ok: false,
            error: { code: peer.code, message: "The requested operation is unavailable.", retryable: peer.retryable } }, { status: peer.status }));
        assert.equal(await getMyServerCampaignResetStatus("synthetic-owner-token", serverId, jobId), null);
        check();
    }
    for (const [code, status, retryable] of [["forbidden", 404, false], ["control_plane_unavailable", 502, true], ["operation_unavailable", 503, true]]) {
        const check = wire(requestId => Response.json({ version: 1, requestId, ok: false,
            error: { code, message: "Unavailable", retryable } }, { status: Number(status) }));
        await assert.rejects(getMyServerCampaignResetStatus("synthetic-owner-token", serverId, jobId), MyServersApiError);
        check();
    }
});

test("bad reset status is not treated as legacy support and identity validation precedes every read", async () => {
    const check = wire(requestId => Response.json({ version: 1, requestId, ok: true,
        result: { serverId, jobId, state: "failed", errorCode: "agent_capability_unavailable", instruction: "private debug output" } }));
    await assert.rejects(getMyServerCampaignResetStatus("synthetic-owner-token", serverId, jobId), (error: unknown) => error instanceof MyServersApiError && error.code === "invalid_response");
    check();
    globalThis.fetch = async () => { throw Error("Invalid input must not dispatch"); };
    await assert.rejects(getMyServerCampaignResetStatus("synthetic-owner-token", "invalid", jobId), (error: unknown) => error instanceof MyServersApiError && error.code === "invalid_request");
});

test("reset submission keeps its exact durable POST and does not poll or retry on its own", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://website.fixture.invalid";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "synthetic-publishable-key-for-reset-contract";
    const input = { action: "reset-campaign" as const, serverId, expectedUpdatedAt: "2026-11-10T14:47:35.000Z" };
    let calls = 0;
    globalThis.fetch = async (_url, init) => {
        calls++; assert.equal(init?.method, "POST"); assert.deepEqual(JSON.parse(String(init.body)), input);
        return Response.json({ version: 1, requestId: jobId, ok: true, result: { outcome: "enqueued", jobId, action: "reset-campaign" } });
    };
    assert.deepEqual(await resetMyServerCampaign("synthetic-owner-token", jobId, input), { outcome: "enqueued", jobId, action: "reset-campaign" });
    assert.equal(calls, 1);
});
