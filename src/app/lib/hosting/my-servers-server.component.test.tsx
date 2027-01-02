// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import deletionStatus from "../../../../test/fixtures/server-deletion-status/v1.json";
import passwordViews from "../../../../test/fixtures/view-password-v1.json";
import { getMyServerPassword, getMyServerDeletionStatus, getMyServerManagers, getMyServerMoveStatus, getMyServerNotices, getMyServerSummary, getMyServerStartStatus, getServerOnboarding, listAllMyServers } from "./my-servers-server";
import { onboardingRegion, onboardingSummary } from "../../../../tests/onboarding-fixtures";
import myServersCapture from "../../../../tests/fixtures/my-servers-v1.json";

const TOKEN = "access-token-with-enough-characters";
const headers = { "content-type": "application/json" };
const server = { serverId: "11111111-1111-4111-8111-111111111111", displayName: "Campaign 👨‍👩‍👧‍👦",
    accessRole: "owner", friendlyRegion: "united-states", operationState: "running", observedGameState: "running",
    releaseChannel: "stable", updatedAt: "2026-09-30T22:00:00.000Z", connectionIp: "203.0.113.10", gamePorts: [4203] };
const page = { items: [server], nextCursor: null };
type Input = { requestId: string; operation: string; input: { serverId?: string; cursor?: string | null; limit?: number } };
const input = (init?: RequestInit) => JSON.parse(String(init?.body)) as Input;
const accepted = (request: Input, result: unknown = page) => Response.json({ version: 1, requestId: request.requestId, ok: true, result });

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("requests only the configured password without caching and accepts both CP responses", async () => {
    for (const { request, response } of passwordViews) {
        const send = vi.fn(async () => Response.json(response));
        vi.stubGlobal("fetch", send);
        vi.spyOn(crypto, "randomUUID").mockReturnValue(request.requestId as ReturnType<typeof crypto.randomUUID>);
        expect(await getMyServerPassword(TOKEN, request.input.serverId)).toEqual(response.result);
        expect(send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            method: "POST", cache: "no-store", redirect: "manual", body: JSON.stringify(request),
            headers: expect.objectContaining({ authorization: `Bearer ${TOKEN}` }),
        }));
    }
});

it("does not mistake bad replies or a prior control plane for a passwordless server", async () => {
    for (const result of [{}, { password: "old response" }, { password: null, restartPending: 0 },
        { password: "", restartPending: false }, { password: "x".repeat(129), restartPending: false },
        { password: null, restartPending: true, id: server.serverId }]) {
        vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => accepted(input(init), result));
        await expect(getMyServerPassword(TOKEN, server.serverId)).rejects.toMatchObject({ code: "invalid_response" });
    }
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => Response.json({
        version: 1, requestId: input(init).requestId, ok: false,
        error: { code: "invalid_request", message: "Unsupported operation", retryable: false },
    }, { status: 400 }));
    await expect(getMyServerPassword(TOKEN, server.serverId)).rejects.toMatchObject({ code: "invalid_request" });
});

function expectSummary(actual: unknown, expected: Record<string, unknown>, insightRequested = true) {
    expect(actual).toMatchObject(expected);
    const parsed = actual as { runtimeInsightWarning?: unknown };
    if (Object.hasOwn(expected, "runtimeInsight") || !insightRequested) expect(parsed.runtimeInsightWarning).toBeUndefined();
    else expect(parsed.runtimeInsightWarning).toEqual({ fieldPath: "runtimeInsight", reason: "not provided" });
}

it("sends the captured My Servers request and accepts the control plane's response with a sleeping server", async () => {
    const { request, responses: { asleep } } = myServersCapture;
    vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
        const { requestId, ...body } = input(init);
        expect(new URL(String(url)).pathname).toBe(request.path);
        expect(init?.method).toBe(request.method);
        expect({ ...body, requestId: request.body.requestId }).toEqual(request.body);
        return Response.json({ ...asleep, requestId });
    });
    expect(await listAllMyServers(TOKEN)).toEqual(asleep.result.items);
});

it.each(["empty", "response"] as const)("reads the captured Delete status (%s)", async key => {
    const { request } = deletionStatus;
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = input(init);
        expect({ ...body, requestId: request.requestId }).toEqual(request);
        return Response.json({ ...deletionStatus[key], requestId: body.requestId });
    });
    expect(await getMyServerDeletionStatus(TOKEN, request.input.serverId)).toEqual(deletionStatus[key].result);
});

it("reads every owner page afresh through the fixed route with current roles and optional join fields", async () => {
    const requestIds = new Set<string>();
    let calls = 0;
    const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        expect(String(url)).toBe("https://control-plane.bannerlordcoop.com/v1/user/control-plane");
        expect(init).toMatchObject({ method: "POST", credentials: "omit", cache: "no-store", redirect: "manual" });
        const request = input(init), actual = new Headers(init?.headers);
        expect(request).toEqual({ version: 1, requestId: expect.any(String), operation: "my-servers",
            input: { cursor: calls % 2 ? "next-page" : null, limit: 100 } });
        expect(actual.get("authorization")).toBe(`Bearer ${TOKEN}`);
        expect(actual.get("x-request-id")).toBe(request.requestId);
        for (const name of ["cookie", "apikey", "x-control-plane-protected-admin"]) expect(actual.get(name)).toBeNull();
        expect(requestIds.has(request.requestId)).toBe(false); requestIds.add(request.requestId);
        calls++;
        return accepted(request, { items: [{ ...server, serverId: `00000000-0000-4000-8000-${String(calls).padStart(12, "0")}`, accessRole: calls % 2 ? "owner" : "support" }],
            nextCursor: calls % 2 ? "next-page" : null });
    });
    vi.stubGlobal("fetch", fetch);
    const first = await listAllMyServers(TOKEN), second = await listAllMyServers(TOKEN);
    expect(first.map(row => row.serverId.slice(-1))).toEqual(["1", "2"]);
    expect(second.map(row => row.serverId.slice(-1))).toEqual(["3", "4"]);
    expect(first.map(row => row.accessRole)).toEqual(["owner", "support"]);
    expect(first[0]).toMatchObject({ displayName: server.displayName, connectionIp: server.connectionIp, gamePorts: [4203] });
    expect(first[0]).not.toHaveProperty("visibility");
    expect(fetch).toHaveBeenCalledTimes(4);
});

it("honors fresh grant or session rejection instead of reusing an earlier inventory", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => ++calls === 1 ? accepted(input(init))
        : Response.json({ version: 1, requestId: input(init).requestId, ok: false,
            error: { code: "forbidden", message: "Current server access is required.", retryable: false } }, { status: 403 }));
    expect(await listAllMyServers(TOKEN)).toEqual([server]);
    await expect(listAllMyServers(TOKEN)).rejects.toMatchObject({ code: "forbidden", retryable: false });
    expect(calls).toBe(2);
});

it.each([301, 302, 303, 307, 308])("refuses redirect %s without a second request or fallback", async status => {
    const cancel = vi.fn();
    const fetch = vi.fn(async () => new Response(new ReadableStream({ cancel }), { status, headers: { location: "https://other.test/private" } }));
    vi.stubGlobal("fetch", fetch);
    await expect(listAllMyServers(TOKEN)).rejects.toMatchObject({ code: "invalid_response" });
    expect(fetch).toHaveBeenCalledOnce(); expect(cancel).toHaveBeenCalledOnce();
});

it.each([["inventory", listAllMyServers], ["onboarding", getServerOnboarding]] as const)("rejects invalid tokens and pre-cancelled %s reads before transport", async (_name, read) => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    for (const token of ["short", "x".repeat(8193)]) await expect(read(token)).rejects.toMatchObject({ code: "invalid_request" });
    const caller = new AbortController(); caller.abort();
    await expect(read(TOKEN, caller.signal)).rejects.toMatchObject(read === listAllMyServers ? { name: "AbortError" } : { code: "server_api_unavailable" });
    expect(fetch).not.toHaveBeenCalled();
});

it("reads onboarding eligibility and capacity afresh and propagates current authority rejection", async () => {
    const first = onboardingSummary(), next = onboardingSummary(); onboardingRegion(next, "us-west").available = false;
    next.eligibility = { ...next.eligibility, used: 1, remaining: 0, eligible: false, reason: "quota_exhausted" };
    let calls = 0;
    vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
        expect(String(url)).toBe("https://control-plane.bannerlordcoop.com/v1/user/control-plane");
        expect(init).toMatchObject({ method: "POST", credentials: "omit", cache: "no-store", redirect: "manual" });
        const request = input(init);
        expect(request).toEqual({ version: 1, requestId: expect.any(String), operation: "server-onboarding", input: { version: 3 } });
        expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
        if (++calls < 3) return accepted(request, (calls === 1 ? first : next));
        return Response.json({ version: 1, requestId: request.requestId, ok: false,
            error: { code: "forbidden", message: "Current session is required.", retryable: false } }, { status: 403 });
    });
    expect(await getServerOnboarding(TOKEN)).toEqual(first);
    expect(await getServerOnboarding(TOKEN)).toEqual(next);
    await expect(getServerOnboarding(TOKEN)).rejects.toMatchObject({ code: "forbidden", retryable: false });
    expect(calls).toBe(3);
});

it("rejects malformed onboarding DTOs rather than displaying eligibility", async () => {
    for (const result of [{ ...onboardingSummary(), privateHost: "extra" }, { ...onboardingSummary(), regions: [] },
        { ...onboardingSummary(), eligibility: { ...onboardingSummary().eligibility, remaining: 100 } },
        { ...onboardingSummary(), version: 2 }]) {
        vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), result));
        await expect(getServerOnboarding(TOKEN)).rejects.toMatchObject({ code: "invalid_response" });
    }
});

it("reads the version-3 summary once and propagates any rejection without a second read", async () => {
    const inputs: unknown[] = [];
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
        const request = input(init); inputs.push(request.input);
        return Response.json({ version: 1, requestId: request.requestId, ok: false,
            error: { code: "invalid_request", message: "The request is invalid.", retryable: false } }, { status: 400 });
    });
    await expect(getServerOnboarding(TOKEN)).rejects.toMatchObject({ code: "invalid_request" });
    expect(inputs).toEqual([{ version: 3 }]);
});

it("keeps the onboarding response at 64 KiB including streamed bodies and cancels overflow", async () => {
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.stringify({ version: 1, requestId: input(init).requestId, ok: true, result: onboardingSummary() });
        return new Response(body.padEnd(65_536, " "), { headers });
    });
    expect(await getServerOnboarding(TOKEN)).toEqual(onboardingSummary());
    for (const declared of [false, true]) {
        const cancel = vi.fn();
        vi.stubGlobal("fetch", async () => new Response(new ReadableStream({
            pull(controller) { controller.enqueue(new Uint8Array(65_537)); }, cancel,
        }), { headers: { ...headers, ...(declared ? { "content-length": "65537" } : {}) } }));
        await expect(getServerOnboarding(TOKEN)).rejects.toMatchObject({ code: "response_too_large" });
        expect(cancel).toHaveBeenCalledOnce();
    }
});

it("preserves strict owner envelope, status, correlation and error validation", async () => {
    const cases = [
        () => ({ body: { version: 1, requestId: "wrong", ok: true, result: page }, status: 200 }),
        (request: Input) => ({ body: { version: 1, requestId: request.requestId, ok: true, result: page }, status: 403 }),
        (request: Input) => ({ body: { version: 1, requestId: request.requestId, ok: true, result: page, extra: true }, status: 200 }),
        (request: Input) => ({ body: { version: 1, requestId: request.requestId, ok: false, error: { code: "forbidden", message: "bad\nerror", retryable: false } }, status: 403 }),
        (request: Input) => ({ body: { version: 1, requestId: request.requestId, ok: false, error: { code: "forbidden", message: "Access denied.", retryable: false, detail: "extra" } }, status: 403 }),
    ];
    for (const create of cases) {
        vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => { const { body, status } = create(input(init)); return Response.json(body, { status }); });
        await expect(listAllMyServers(TOKEN)).rejects.toMatchObject({ code: "invalid_response" });
    }
});

it("bounds pagination and rejects duplicate rows, excessive items and malformed cursors", async () => {
    for (const nextCursor of ["", "x".repeat(2049), undefined]) {
        vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), { items: [], nextCursor }));
        await expect(listAllMyServers(TOKEN)).rejects.toMatchObject({ code: "invalid_response" });
    }
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), { items: Array(101).fill(server), nextCursor: null }));
    await expect(listAllMyServers(TOKEN)).rejects.toMatchObject({ code: "invalid_response" });
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), { ...page, nextCursor: "next" }));
    await expect(listAllMyServers(TOKEN)).rejects.toMatchObject({ code: "invalid_response" });
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), { items: [], nextCursor: "next" }));
    vi.stubGlobal("fetch", fetch);
    await expect(listAllMyServers(TOKEN)).rejects.toMatchObject({ code: "response_too_large" });
    expect(fetch).toHaveBeenCalledTimes(10);
});

it("rejects malformed headers and streamed bytes or chunks over their limits, cancelling each body", async () => {
    for (const [extra, code] of [[{ "content-type": "text/html" }, "invalid_response"], [{ "content-length": "-1" }, "invalid_response"],
        [{ "content-length": "invalid" }, "invalid_response"], [{ "content-length": String(8 * 1048576 + 1) }, "response_too_large"]] as const) {
        const cancel = vi.fn();
        vi.stubGlobal("fetch", async () => new Response(new ReadableStream({ cancel }), { headers: { ...headers, ...extra } }));
        await expect(listAllMyServers(TOKEN)).rejects.toMatchObject({ code }); expect(cancel).toHaveBeenCalledOnce();
    }
    for (const mode of ["bytes", "chunks", "utf8"] as const) {
        let pulls = 0; const cancel = vi.fn();
        vi.stubGlobal("fetch", async () => new Response(new ReadableStream({
            pull(controller) { pulls++; controller.enqueue(mode === "bytes" ? new Uint8Array(8 * 1048576 + 1) : mode === "utf8" ? new Uint8Array([0xff]) : new Uint8Array()); }, cancel,
        }), { headers }));
        await expect(listAllMyServers(TOKEN)).rejects.toMatchObject({ code: mode === "utf8" ? "invalid_response" : "response_too_large" });
        expect(cancel).toHaveBeenCalledOnce(); expect(pulls).toBeLessThanOrEqual(8194);
    }
});

it("preserves Unicode split across response chunks", async () => {
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
        const bytes = new TextEncoder().encode(JSON.stringify({ version: 1, requestId: input(init).requestId, ok: true, result: page }));
        const split = bytes.indexOf(0xf0) + 1;
        return new Response(new ReadableStream({ start(controller) { controller.enqueue(bytes.subarray(0, split)); controller.enqueue(bytes.subarray(split)); controller.close(); } }), { headers });
    });
    expect(await listAllMyServers(TOKEN)).toEqual([server]);
});

it.each(["caller", "deadline"])("cancels stalled inventory and onboarding response bodies on %s abort", async source => {
    for (const read of [listAllMyServers, getServerOnboarding]) {
        const caller = new AbortController(), deadline = new AbortController(), opened = Promise.withResolvers<void>(), cancel = vi.fn();
        vi.spyOn(AbortSignal, "timeout").mockImplementation(milliseconds => { expect(milliseconds).toBe(30_000); return deadline.signal; });
        vi.stubGlobal("fetch", async () => new Response(new ReadableStream({ pull() { opened.resolve(); }, cancel }), { headers }));
        const rejected = expect(read(TOKEN, caller.signal)).rejects.toMatchObject({ code: "server_api_unavailable" });
        await opened.promise; (source === "caller" ? caller : deadline).abort();
        await rejected; expect(cancel).toHaveBeenCalledOnce();
    }
});

it("uses the closed owner read in native workerd with fresh pages and no redirected credentials", async () => {
    const bundled = await build({ stdin: { contents: `import { getMyServerSummary, getServerOnboarding, listAllMyServers } from "./my-servers-server";
        export default { async fetch(request) { try { return Response.json(await (request.url.endsWith("/summary") ? getMyServerSummary("${TOKEN}", "${server.serverId}") : (request.url.endsWith("/onboarding") ? getServerOnboarding : listAllMyServers)("${TOKEN}"))); }
        catch(error) { return Response.json({ error: error.code }, { status: 502 }); } } };`, resolveDir: dirname(fileURLToPath(import.meta.url)) },
        bundle: true, format: "esm", platform: "browser", write: false, external: ["node:net"],
        alias: { "server-only": fileURLToPath(new URL("../../../../node_modules/next/dist/compiled/server-only/empty.js", import.meta.url)) } });
    let calls = 0, redirectStatus = 0;
    const runtime = new Miniflare(convertV4MiniflareOptions({ workers: [{ name: "direct-owner-test", modules: true, script: bundled.outputFiles[0].text,
        compatibilityDate: "2026-08-31", compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
        outboundService: async request => {
            calls++; expect(request.url).toBe("https://control-plane.bannerlordcoop.com/v1/user/control-plane"); expect(request.method).toBe("POST");
            expect(request.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
            for (const name of ["cookie", "apikey", "x-control-plane-protected-admin"]) expect(request.headers.get(name)).toBeNull();
            const body = await request.json() as Input; expect(body.requestId).toBe(request.headers.get("x-request-id"));
            expect(["my-servers", "server-onboarding", "server-summary"]).toContain(body.operation);
            expect(body.input).toEqual(body.operation === "my-servers" ? { cursor: null, limit: 100 } : body.operation === "server-summary" ? { serverId: server.serverId, includeRuntimeInsight: true } : { version: 3 });
            if (redirectStatus) return new Response(null, { status: redirectStatus, headers: { location: "https://other.test/private" } });
            if (body.operation === "server-summary") return accepted(body, summary);
            const onboarding = onboardingSummary(); onboardingRegion(onboarding, "us-west").available = calls % 2 === 0;
            return accepted(body, body.operation === "server-onboarding" ? onboarding
                : { items: [{ ...server, displayName: `Current ${calls} 👨‍👩‍👧‍👦` }], nextCursor: null });
        },
    }] }));
    try {
        for (let revision = 1; revision <= 2; revision++) expect(await (await runtime.dispatchFetch("http://localhost/")).json()).toEqual([{ ...server, displayName: `Current ${revision} 👨‍👩‍👧‍👦` }]);
        for (let revision = 1; revision <= 2; revision++) {
            const summary = onboardingSummary(); onboardingRegion(summary, "us-west").available = revision % 2 === 0;
            expect(await (await runtime.dispatchFetch("http://localhost/onboarding")).json()).toEqual(summary);
        }
        expect(await (await runtime.dispatchFetch("http://localhost/summary")).json()).toEqual({ ...summary, runtimeInsightWarning: { fieldPath: "runtimeInsight", reason: "not provided" } });
        for (const status of [301, 302, 303, 307, 308]) for (const path of ["/", "/onboarding", "/summary"]) {
            redirectStatus = status; const before = calls;
            expect(await (await runtime.dispatchFetch(`http://localhost${path}`)).json()).toEqual({ error: "invalid_response" }); expect(calls).toBe(before + 1); }
    } finally { await runtime.dispose(); }
});

const startJobId = "22222222-2222-4222-8222-222222222222";
const startStatus = { serverId: server.serverId, jobId: startJobId, state: "running", phase: "starting", progress: "Loading your campaign" };
it("reads only the exact accepted Start afresh and propagates access revocation", async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const request = input(init);
        expect(request).toMatchObject({ operation: "server-start-status", input: { serverId: server.serverId, jobId: startJobId } });
        expect(init).toMatchObject({ cache: "no-store", redirect: "manual", credentials: "omit" });
        return accepted(request, startStatus);
    });
    vi.stubGlobal("fetch", fetch);
    expect(await getMyServerStartStatus(TOKEN, server.serverId, startJobId)).toEqual(startStatus);
    fetch.mockImplementation(async (_url: RequestInfo | URL, init?: RequestInit) => Response.json({ version: 1,
        requestId: input(init).requestId, ok: false, error: { code: "forbidden", message: "Access removed", retryable: false } }, { status: 403 }));
    await expect(getMyServerStartStatus(TOKEN, server.serverId, startJobId)).rejects.toMatchObject({ code: "forbidden" });
    expect(fetch).toHaveBeenCalledTimes(2);
});

it("accepts a failed Start's mod-load diagnosis only in its closed shape", async () => {
    const failed = { ...startStatus, state: "failed", progress: "Mod Broken.Mod failed to load. Disable it and start again." };
    for (const modLoadFailure of [{ modId: "Broken.Mod", reason: "load-error" }, { modId: "Broken.Mod", reason: "missing-dll" },
        { modId: "Bannerlord.UIExtenderEx", reason: "missing-assembly", assembly: "TaleWorlds.GauntletUI" },
        { modId: "Broken.Mod", reason: "missing-assembly", assembly: "TaleWorlds.CampaignSystem.ViewModelCollection" }]) {
        vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), { ...failed, modLoadFailure }));
        expect(await getMyServerStartStatus(TOKEN, server.serverId, startJobId)).toEqual({ ...failed, modLoadFailure });
    }
    for (const result of [
        { ...startStatus, modLoadFailure: { modId: "Broken.Mod", reason: "load-error" } },
        { ...failed, modLoadFailure: { modId: "Broken.Mod", reason: "missing-assembly" } },
        { ...failed, modLoadFailure: { modId: "Broken.Mod", reason: "load-error", assembly: "X" } },
        { ...failed, modLoadFailure: { modId: "../etc", reason: "load-error" } },
        { ...failed, modLoadFailure: { modId: "Broken.Mod", reason: "unknown" } },
        { ...failed, modLoadFailure: null },
    ]) {
        vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), result));
        await expect(getMyServerStartStatus(TOKEN, server.serverId, startJobId)).rejects.toMatchObject({ code: "invalid_response" });
    }
});

it.each([
    { ...startStatus, serverId: startJobId }, { ...startStatus, jobId: server.serverId },
    { ...startStatus, phase: "ready" }, { ...startStatus, state: "succeeded" },
    { ...startStatus, state: "unknown" }, { ...startStatus, phase: "unknown" },
    { ...startStatus, progress: "Private\ntext" }, { ...startStatus, progress: "x".repeat(257) },
    { ...startStatus, privateStage: "extra" },
])("rejects malformed or mismatched Start status %j", async result => {
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), result));
    await expect(getMyServerStartStatus(TOKEN, server.serverId, startJobId)).rejects.toMatchObject({ code: "invalid_response" });
});

const summary = { ...server, maintenanceSlot: "06:00-07:00", timezone: "America/Chicago", visibility: "private" };

it.each([null, "1", "open", "password", "unknown"])("gates access on the operation-specific success header %s", async header => {
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
        const request = input(init);
        const response = accepted(request, request.operation === "server-summary" ? summary : onboardingSummary());
        if (header) response.headers.set("x-server-access", header);
        return response;
    });
    const server = await getMyServerSummary(TOKEN, summary.serverId, undefined, { includeRuntimeInsight: false });
    expect(server.serverAccess).toBe(header === "open" || header === "password" ? header : undefined);
    expect((await getServerOnboarding(TOKEN)).supportsServerAccess).toBe(header === "1" ? true : undefined);
});

it.each([["1", true], ["0", false], [null, undefined], ["true", undefined], ["1, 0", undefined]] as const)(
    "reads only explicit summary pending status %s", async (header, expected) => {
        vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
            const response = accepted(input(init), summary);
            response.headers.set("x-server-access", "password");
            if (header) response.headers.set("x-server-access-pending", header);
            return response;
        });
        const result = await getMyServerSummary(TOKEN, summary.serverId, undefined, { includeRuntimeInsight: false });
        expect(result.serverAccess).toBe("password");
        expect(result.serverAccessPending).toBe(expected);
    });

const failedStartInsight = { action: "start", jobId: startJobId, state: "failed", phase: "failed", progress: "The game crashed while loading. Automatic retries have stopped. Attempt 1 of 5.",
    attemptCount: 1, maximumAttempts: 5, nextRetryAt: null, stoppedRetrying: true, failureCode: "game_crashed_during_load", recommendedAction: "review-backups" };
const runtimeInsight = { desiredState: "running", observedAt: server.updatedAt, allowedActions: ["start"], crashLoopDetected: false,
    failureCode: "game_crashed_during_load", recommendedAction: "review-backups", failureMessage: "The game crashed while loading.", recommendation: "Review backups before choosing recovery.", start: failedStartInsight };

it("preserves the pre-PR summary model when insight was not requested", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const request = input(init);
        expect(request.input).toEqual({ serverId: server.serverId });
        return accepted(request, summary);
    });
    vi.stubGlobal("fetch", fetch);
    expectSummary(await getMyServerSummary(TOKEN, server.serverId, undefined, { includeRuntimeInsight: false }), summary, false);
    expect(fetch).toHaveBeenCalledOnce();
    expect(warning).not.toHaveBeenCalled();
});

it("degrades a requested summary that omits runtime insight", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
        const request = input(init);
        expect(request.input).toEqual({ serverId: server.serverId, includeRuntimeInsight: true });
        return accepted(request, summary);
    });
    const result = await getMyServerSummary(TOKEN, server.serverId, undefined, { includeRuntimeInsight: true });
    expect(result.runtimeInsightWarning).toEqual({ fieldPath: "runtimeInsight", reason: "not provided" });
    expect(warning).toHaveBeenCalledOnce();
    expect(warning).toHaveBeenCalledWith("Managed server runtime insight unavailable", { fieldPath: "runtimeInsight", reason: "not provided" });
});

it("reads the opt-in failure and attempt receipt through both owner reads", async () => {
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
        const request = input(init);
        expect(request.input).toHaveProperty("includeRuntimeInsight", true);
        return accepted(request, request.operation === "server-summary" ? { ...summary, runtimeInsight } : { serverId: server.serverId, ...failedStartInsight });
    });
    expectSummary(await getMyServerSummary(TOKEN, server.serverId), { ...summary, runtimeInsight });
    expect(await getMyServerStartStatus(TOKEN, server.serverId, startJobId)).toEqual({ serverId: server.serverId, ...failedStartInsight });
});

it.each(["server-summary", "server-start-status"])("falls back only after an old control plane rejects the opt-in: %s", async operation => {
    const inputs: unknown[] = [];
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
        const request = input(init); inputs.push(request.input);
        if ("includeRuntimeInsight" in request.input) return Response.json({ version: 1, requestId: request.requestId, ok: false,
            error: { code: "invalid_request", message: "Invalid request", retryable: false } }, { status: 400 });
        expect(request.input).not.toHaveProperty("includeRuntimeInsight");
        return accepted(request, operation === "server-summary" ? summary : startStatus);
    });
    if (operation === "server-summary") expectSummary(await getMyServerSummary(TOKEN, server.serverId), summary, false);
    else expect(await getMyServerStartStatus(TOKEN, server.serverId, startJobId)).toEqual(startStatus);
    expect(inputs).toHaveLength(operation === "server-summary" ? 2 : 3);
    expect(inputs[0]).toHaveProperty("includeRuntimeInsight", true);
});

it("keeps runtime insight when only queue details are unsupported", async () => {
    const inputs: unknown[] = [];
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
        const request = input(init); inputs.push(request.input);
        if ("includeQueueDetails" in request.input) return Response.json({ version: 1, requestId: request.requestId, ok: false,
            error: { code: "invalid_request", message: "Invalid request", retryable: false } }, { status: 400 });
        expect(request.input).toHaveProperty("includeRuntimeInsight", true);
        return accepted(request, { serverId: server.serverId, ...failedStartInsight });
    });
    expect(await getMyServerStartStatus(TOKEN, server.serverId, startJobId)).toEqual({ serverId: server.serverId, ...failedStartInsight });
    expect(inputs).toHaveLength(2);
});

const queuedStart = { serverId: server.serverId, ...failedStartInsight, state: "queued", phase: "queued", attemptCount: 0,
    progress: "Waiting to begin. Attempt 0 of 5.", failureCode: null, recommendedAction: null, stoppedRetrying: false };
it("accepts only closed queue details and never falls back on malformed admission data", async () => {
    const queue = { waitingReason: "capacity", canCancel: true, updatedAt: server.updatedAt };
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), { ...queuedStart, queue }));
    vi.stubGlobal("fetch", fetch);
    expect(await getMyServerStartStatus(TOKEN, server.serverId, startJobId)).toMatchObject({ queue });
    for (const invalid of [{ ...queue, otherTenant: "private" }, { ...queue, waitingReason: "raw-diagnostics" },
        { ...queue, updatedAt: "yesterday" }, { ...queue, canCancel: "true" }]) {
        fetch.mockClear().mockImplementation(async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), { ...queuedStart, queue: invalid }));
        await expect(getMyServerStartStatus(TOKEN, server.serverId, startJobId)).rejects.toMatchObject({ code: "invalid_response" });
        expect(fetch).toHaveBeenCalledOnce();
    }
    fetch.mockImplementation(async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), { ...queuedStart,
        state: "running", phase: "preparing", attemptCount: 1, queue: { ...queue, waitingReason: null } }));
    await expect(getMyServerStartStatus(TOKEN, server.serverId, startJobId)).rejects.toMatchObject({ code: "invalid_response" });
});

it.each([{ ...runtimeInsight, privatePath: "extra" },
    { ...runtimeInsight, desiredState: "suspended" }, { ...runtimeInsight, start: { ...failedStartInsight, nextRetryAt: server.updatedAt } },
    { ...runtimeInsight, start: { ...failedStartInsight, attemptCount: 6 } }, { ...runtimeInsight, start: { ...failedStartInsight, phase: "preparing" } },
    { ...runtimeInsight, failureMessage: "invalid\ncopy", allowedActions: ["start", "stop"] }])("omits malformed runtime insight without legacy fallback: %j", async runtimeInsight => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
        const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), { ...summary, runtimeInsight }));
        vi.stubGlobal("fetch", fetch);
        const result = await getMyServerSummary(TOKEN, server.serverId);
        expect(result.runtimeInsight).toBeUndefined();
        expect(result.runtimeInsightWarning).toMatchObject({ fieldPath: expect.stringMatching(/^runtimeInsight/) });
        expect(fetch).toHaveBeenCalledOnce();
        expect(warning).toHaveBeenCalledOnce();
    } finally { warning.mockRestore(); }
});

// Control-plane owner projection, 2026-11-18 incident. Customer identifiers are intentionally omitted.
const INCIDENT_RETRY_WAIT_PROJECTION = { attemptCount: 104, maximumAttempts: 5, state: "retry-wait", errorCode: "game_maintenance_state_unknown" } as const;
it("degrades the exact retry-wait counter regression to the validated core page", async () => {
    const incidentInsight = { ...runtimeInsight, failureCode: "operation_failed", recommendedAction: "wait", start: {
        ...failedStartInsight, action: "restart-game", state: INCIDENT_RETRY_WAIT_PROJECTION.state, phase: "retry-wait", attemptCount: INCIDENT_RETRY_WAIT_PROJECTION.attemptCount, maximumAttempts: INCIDENT_RETRY_WAIT_PROJECTION.maximumAttempts,
        nextRetryAt: server.updatedAt, stoppedRetrying: false, failureCode: null, recommendedAction: null,
        progress: "Waiting to retry",
    } };
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
        const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), { ...summary, runtimeInsight: incidentInsight }));
        vi.stubGlobal("fetch", fetch);
        const result = await getMyServerSummary(TOKEN, server.serverId);
        expect(result.serverId).toBe(server.serverId);
        expect(result.runtimeInsight).toBeUndefined();
        expect(result.runtimeInsightWarning).toEqual({ fieldPath: "runtimeInsight.start.attemptCount", reason: "must be less than or equal to maximumAttempts" });
    } finally { warning.mockRestore(); }
});

it.each([
    ["attemptCount exceeds maximumAttempts", { ...failedStartInsight, attemptCount: 104, maximumAttempts: 5 }],
    ["maximumAttempts is out of bounds", { ...failedStartInsight, maximumAttempts: 999 }],
    ["unknown enum value", { ...failedStartInsight, state: "retrying" }],
    ["missing required key", (() => { const { progress: _progress, ...missing } = failedStartInsight; return missing; })()],
    ["oversized string", { ...failedStartInsight, progress: "x".repeat(257) }],
] as const)("shows the server and omits invalid insight for %s", async (_name, start) => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), { ...summary, runtimeInsight: { ...runtimeInsight, start } }));
    vi.stubGlobal("fetch", fetch);
    const result = await getMyServerSummary(TOKEN, server.serverId);
    expect(result.serverId).toBe(server.serverId);
    expect(result.runtimeInsight).toBeUndefined();
    expect(result.runtimeInsightWarning).toBeDefined();
});

it.each(["bad\nfield", "x".repeat(5_000)])("bounds rejected insight field paths for an untrusted key %j", async key => {
    const invalidInsight = { ...runtimeInsight, [key]: "untrusted" };
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), { ...summary, runtimeInsight: invalidInsight }));
    vi.stubGlobal("fetch", fetch);
    const result = await getMyServerSummary(TOKEN, server.serverId);
    expect(result.runtimeInsight).toBeUndefined();
    expect(result.runtimeInsightWarning).toEqual({ fieldPath: "runtimeInsight", reason: "unknown field" });
});

it.each([0, 999])("reads fleet target %s with one request rather than ten inventory pages", async index => {
    const fleet = Array.from({ length: 1000 }, (_, row) => ({ ...summary, serverId: `00000000-0000-4000-8000-${String(row + 1).padStart(12, "0")}` }));
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const request = input(init);
        if (request.operation === "server-summary") {
            expect(request.input).toEqual({ serverId: fleet[index].serverId, includeRuntimeInsight: true });
            expect(init).toMatchObject({ cache: "no-store", redirect: "manual", credentials: "omit" });
            expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
            return accepted(request, fleet[index]);
        }
        const offset = Number(request.input.cursor ?? 0);
        return accepted(request, { items: fleet.slice(offset, offset + 100), nextCursor: offset < 900 ? String(offset + 100) : null });
    });
    vi.stubGlobal("fetch", fetch);
    expect((await listAllMyServers(TOKEN))[index]).toEqual(fleet[index]);
    expect(fetch).toHaveBeenCalledTimes(10);
    fetch.mockClear();
    expectSummary(await getMyServerSummary(TOKEN, fleet[index].serverId), fleet[index]);
    expect(fetch).toHaveBeenCalledOnce();
});

it.each(["server_not_found", "forbidden", "invalid_request"])("propagates %s without inventory fallback or reuse of an earlier summary", async code => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), summary));
    vi.stubGlobal("fetch", fetch);
    expectSummary(await getMyServerSummary(TOKEN, server.serverId), summary);
    fetch.mockImplementation(async (_url, init) => Response.json({ version: 1, requestId: input(init).requestId, ok: false,
        error: { code, message: "Unavailable", retryable: false } }, { status: code === "forbidden" ? 403 : 404 }));
    await expect(getMyServerSummary(TOKEN, server.serverId)).rejects.toMatchObject({ code });
    expect(fetch).toHaveBeenCalledTimes(code === "invalid_request" ? 3 : 2);
});

it.each([null, "v0.1.6", "0.1.6 hotfix"])("accepts installedVersion %j when present, alone and beside runtime insight", async installedVersion => {
    for (const result of [{ ...summary, installedVersion }, { ...summary, installedVersion, runtimeInsight }]) {
        vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), result));
        expectSummary(await getMyServerSummary(TOKEN, server.serverId), result);
    }
});

it.each([true, false])("accepts warSailsCapable %j when present, alone and beside runtime insight; older summaries omit it", async warSailsCapable => {
    for (const result of [summary, { ...summary, warSailsCapable }, { ...summary, warSailsCapable, installedVersion: "v0.1.6", runtimeInsight }]) {
        vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), result));
        expectSummary(await getMyServerSummary(TOKEN, server.serverId), result);
    }
});

it.each(["war_sails_save_mismatch", "war_sails_unsupported"])("accepts the %s launch failure in the summary insight and a Start status", async failureCode => {
    const start = { ...failedStartInsight, failureCode, recommendedAction: null };
    const insight = { ...runtimeInsight, failureCode, recommendedAction: null, start };
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
        const request = input(init);
        return accepted(request, request.operation === "server-summary" ? { ...summary, runtimeInsight: insight } : { serverId: server.serverId, ...start });
    });
    expect((await getMyServerSummary(TOKEN, server.serverId)).runtimeInsight?.failureCode).toBe(failureCode);
    expect((await getMyServerStartStatus(TOKEN, server.serverId, startJobId)).failureCode).toBe(failureCode);
});

it.each([
    { ...summary, warSailsCapable: null }, { ...summary, warSailsCapable: "true" }, { ...summary, warSailsCapable: 1 },
    { ...summary, serverId: "22222222-2222-4222-8222-222222222222" },
    { ...summary, updatedAt: "yesterday" }, { ...summary, accessRole: "administrator" },
    { ...summary, operationState: "unbounded".repeat(20) }, { ...summary, observedGameState: "invalid" },
    { ...summary, gamePorts: [65536] }, { ...summary, connectionIp: "https://private.test" },
    { ...summary, visibility: "unlisted" }, { ...summary, maintenanceSlot: undefined },
    { ...summary, installedVersion: "" }, { ...summary, installedVersion: "v".repeat(65) },
    { ...summary, installedVersion: "v0.1.6\n" }, { ...summary, installedVersion: 6 },
    { ...summary, privatePayload: "must not enter presentation" }, null,
])("rejects malformed or wrong-server summary %j", async result => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), result));
    vi.stubGlobal("fetch", fetch);
    await expect(getMyServerSummary(TOKEN, server.serverId)).rejects.toMatchObject({ code: "invalid_response" });
    expect(fetch).toHaveBeenCalledOnce();
});

it("validates identifiers, tokens and cancellation before one-server transport, and bounds the streamed response", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    await expect(getMyServerSummary(TOKEN, "invalid")).rejects.toMatchObject({ code: "invalid_request" });
    await expect(getMyServerSummary("short", server.serverId)).rejects.toMatchObject({ code: "invalid_request" });
    const caller = new AbortController(); caller.abort();
    await expect(getMyServerSummary(TOKEN, server.serverId, caller.signal)).rejects.toMatchObject({ code: "server_api_unavailable" });
    expect(fetch).not.toHaveBeenCalled();
    const cancel = vi.fn();
    fetch.mockResolvedValue(new Response(new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(65537)); }, cancel }), { headers }));
    await expect(getMyServerSummary(TOKEN, server.serverId)).rejects.toMatchObject({ code: "response_too_large" });
    expect(cancel).toHaveBeenCalledOnce();
});

const notice = {
    noticeId: "66666666-6666-4666-8666-666666666666", kind: "administrator", severity: "warning", title: "Maintenance tonight",
    body: "The host restarts at 22:00 UTC.\nExpect a short outage.", parameters: {}, createdAt: "2026-10-18T09:00:00.000Z", expiresAt: null,
};
const scheduled = {
    ...notice, noticeId: "77777777-7777-4777-8777-777777777777", kind: "placement-scheduled",
    parameters: { scheduledAt: "2026-10-19T03:00:00.000Z", windowMinutes: 120 }, expiresAt: "2026-10-19T05:00:00.000Z",
};

it("reads this viewer's undismissed server notices through the closed owner read", async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const request = input(init);
        expect(request).toEqual({ version: 1, requestId: expect.any(String), operation: "server-notices", input: { serverId: server.serverId } });
        expect(init).toMatchObject({ cache: "no-store", redirect: "manual", credentials: "omit" });
        expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
        return accepted(request, { serverId: server.serverId, notices: [notice, scheduled] });
    });
    vi.stubGlobal("fetch", fetch);
    expect(await getMyServerNotices(TOKEN, server.serverId)).toEqual([notice, scheduled]);
    fetch.mockImplementation(async (_url, init) => Response.json({ version: 1, requestId: input(init).requestId, ok: false,
        error: { code: "server_not_found", message: "Unavailable", retryable: false } }, { status: 404 }));
    await expect(getMyServerNotices(TOKEN, server.serverId)).rejects.toMatchObject({ code: "server_not_found" });
    expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([
    { serverId: "22222222-2222-4222-8222-222222222222", notices: [] },
    { serverId: server.serverId, notices: [notice], extra: true },
    { serverId: server.serverId, notices: Array.from({ length: 11 }, (_, index) => ({ ...notice, noticeId: `66666666-6666-4666-8666-${String(index).padStart(12, "0")}` })) },
    { serverId: server.serverId, notices: [notice, notice] },
    { serverId: server.serverId, notices: [{ ...notice, kind: "email" }] },
    { serverId: server.serverId, notices: [{ ...notice, severity: "critical" }] },
    { serverId: server.serverId, notices: [{ ...notice, title: "Two\nlines" }] },
    { serverId: server.serverId, notices: [{ ...notice, title: "x".repeat(121) }] },
    { serverId: server.serverId, notices: [{ ...notice, body: "" }] },
    { serverId: server.serverId, notices: [{ ...notice, body: "bell" + String.fromCharCode(7) }] },
    { serverId: server.serverId, notices: [{ ...notice, title: "delete" + String.fromCharCode(127) }] },
    { serverId: server.serverId, notices: [{ ...notice, parameters: { nested: { value: 1 } } }] },
    { serverId: server.serverId, notices: [{ ...notice, parameters: [] }] },
    { serverId: server.serverId, notices: [{ ...notice, createdAt: "yesterday" }] },
    { serverId: server.serverId, notices: [{ ...notice, html: "<b>bold</b>" }] },
    { serverId: server.serverId, notices: null },
])("rejects malformed or wrong-server notices %j", async result => {
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), result));
    await expect(getMyServerNotices(TOKEN, server.serverId)).rejects.toMatchObject({ code: "invalid_response" });
});

it("reads notices whose text has characters the control plane accepts, such as a pasted next-line", async () => {
    // U+0085 and the other C1 characters pass the control plane's validation, so they must not hide the banner.
    const pasted = { ...notice, title: "Maintenance\u0085tonight", body: "Line one\u0085line two\n\tindented" };
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), { serverId: server.serverId, notices: [pasted] }));
    expect(await getMyServerNotices(TOKEN, server.serverId)).toEqual([pasted]);
});

it("validates the server ID and token before reading notices", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    await expect(getMyServerNotices(TOKEN, "invalid")).rejects.toMatchObject({ code: "invalid_request" });
    await expect(getMyServerNotices("short", server.serverId)).rejects.toMatchObject({ code: "invalid_request" });
    expect(fetch).not.toHaveBeenCalled();
});

const moving = {
    state: "moving", scheduledAt: "2026-10-19T03:00:00.000Z", startedAt: "2026-10-19T03:01:00.000Z", completedAt: null,
    step: "restoring", address: null, stayedOnOriginal: null,
};
const scheduledMove = { ...moving, state: "scheduled", startedAt: null, step: null };
const returning = { ...moving, state: "returning", step: null };
const moved = { ...moving, state: "moved", scheduledAt: null, completedAt: "2026-10-19T03:20:00.000Z", step: null, address: "203.0.113.20:4201" };
const failed = { ...moved, state: "failed", address: null, stayedOnOriginal: true };

it("reads the server's move status through the closed owner read", async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const request = input(init);
        expect(request).toEqual({ version: 1, requestId: expect.any(String), operation: "server-move-status", input: { serverId: server.serverId } });
        expect(init).toMatchObject({ cache: "no-store", redirect: "manual", credentials: "omit" });
        expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
        return accepted(request, { serverId: server.serverId, move: moving });
    });
    vi.stubGlobal("fetch", fetch);
    expect(await getMyServerMoveStatus(TOKEN, server.serverId)).toEqual(moving);
    // An older control plane rejects the unknown operation; callers treat that as no move.
    fetch.mockImplementation(async (_url, init) => Response.json({ version: 1, requestId: input(init).requestId, ok: false,
        error: { code: "invalid_request", message: "Unknown operation", retryable: false } }, { status: 400 }));
    await expect(getMyServerMoveStatus(TOKEN, server.serverId)).rejects.toMatchObject({ code: "invalid_request" });
    expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([
    null,
    scheduledMove,
    { ...scheduledMove, state: "starting" },
    { ...moving, step: null },
    { ...moving, scheduledAt: null },
    returning,
    { ...returning, scheduledAt: null },
    moved,
    { ...moved, address: "[2001:db8::1]:4201" },
    { ...moved, address: null },
    failed,
    { ...failed, stayedOnOriginal: false },
])("accepts the move status %j", async move => {
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), { serverId: server.serverId, move }));
    expect(await getMyServerMoveStatus(TOKEN, server.serverId)).toEqual(move);
});

it.each([
    null,
    { serverId: "22222222-2222-4222-8222-222222222222", move: null },
    { serverId: server.serverId },
    { serverId: server.serverId, move: null, notices: [] },
    { serverId: server.serverId, move: [] },
    { serverId: server.serverId, move: { ...moving, jobId: "33333333-3333-4333-8333-333333333333" } },
    { serverId: server.serverId, move: { state: "moving", step: "restoring" } },
    { serverId: server.serverId, move: { ...moving, state: "paused" } },
    { serverId: server.serverId, move: { ...moving, step: "copying" } },
    { serverId: server.serverId, move: { ...moved, step: "finishing" } },
    { serverId: server.serverId, move: { ...moving, startedAt: "2026-10-19 03:01" } },
    { serverId: server.serverId, move: { ...moving, startedAt: "2026-10-19T03:01:00Z" } },
    { serverId: server.serverId, move: { ...moving, scheduledAt: 1_760_000_000_000 } },
    { serverId: server.serverId, move: { ...moved, completedAt: "2026-02-30T03:20:00.000Z" } },
    { serverId: server.serverId, move: { ...scheduledMove, scheduledAt: null } },
    { serverId: server.serverId, move: { ...moved, completedAt: null } },
    { serverId: server.serverId, move: { ...moving, address: "203.0.113.20:4201" } },
    // Each state carries exactly its own fields.
    { serverId: server.serverId, move: { ...scheduledMove, startedAt: "2026-10-19T03:01:00.000Z" } },
    { serverId: server.serverId, move: { ...scheduledMove, completedAt: "2026-10-19T03:20:00.000Z" } },
    { serverId: server.serverId, move: { ...scheduledMove, step: "preparing" } },
    { serverId: server.serverId, move: { ...scheduledMove, state: "starting", scheduledAt: null } },
    { serverId: server.serverId, move: { ...scheduledMove, state: "starting", startedAt: "2026-10-19T03:01:00.000Z" } },
    { serverId: server.serverId, move: { ...moving, startedAt: null } },
    { serverId: server.serverId, move: { ...moving, completedAt: "2026-10-19T03:20:00.000Z" } },
    { serverId: server.serverId, move: { ...moving, stayedOnOriginal: false } },
    { serverId: server.serverId, move: { ...returning, step: "switching-address" } },
    { serverId: server.serverId, move: { ...returning, startedAt: null } },
    { serverId: server.serverId, move: { ...returning, completedAt: "2026-10-19T03:20:00.000Z" } },
    { serverId: server.serverId, move: { ...moved, scheduledAt: "2026-10-19T03:00:00.000Z" } },
    { serverId: server.serverId, move: { ...moved, startedAt: null } },
    { serverId: server.serverId, move: { ...failed, scheduledAt: "2026-10-19T03:00:00.000Z" } },
    { serverId: server.serverId, move: { ...failed, startedAt: null } },
    { serverId: server.serverId, move: { ...failed, completedAt: null } },
    { serverId: server.serverId, move: { ...failed, stayedOnOriginal: null } },
    { serverId: server.serverId, move: { ...failed, address: "203.0.113.20:4201" } },
    { serverId: server.serverId, move: { ...moved, address: "javascript:alert(1)" } },
    { serverId: server.serverId, move: { ...moved, address: "203.0.113.300:4201" } },
    { serverId: server.serverId, move: { ...moved, address: "203.0.113.20:70000" } },
    { serverId: server.serverId, move: { ...moved, address: "203.0.113.20:0" } },
    { serverId: server.serverId, move: { ...moved, address: "203.0.113.20" } },
    { serverId: server.serverId, move: { ...moved, address: "2001:db8::1:4201" } },
    { serverId: server.serverId, move: { ...moved, address: "[2001:db8::zz]:4201" } },
    { serverId: server.serverId, move: { ...moved, address: "play.example.com:4201" } },
    { serverId: server.serverId, move: { ...moved, address: 4201 } },
    { serverId: server.serverId, move: { ...moved, stayedOnOriginal: true } },
    { serverId: server.serverId, move: { ...failed, stayedOnOriginal: "yes" } },
])("rejects malformed or wrong-server move status %j", async result => {
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), result));
    await expect(getMyServerMoveStatus(TOKEN, server.serverId)).rejects.toMatchObject({ code: "invalid_response" });
});

it("validates the server ID and token before reading move status", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    await expect(getMyServerMoveStatus(TOKEN, "invalid")).rejects.toMatchObject({ code: "invalid_request" });
    await expect(getMyServerMoveStatus("short", server.serverId)).rejects.toMatchObject({ code: "invalid_request" });
    expect(fetch).not.toHaveBeenCalled();
});

it("reads the owner's manager grants through the closed owner read", async () => {
    const managers = [
        { accountId: "22222222-2222-4222-8222-222222222222", grantedAt: "2026-10-01T00:00:00.000Z" },
        { accountId: "123456789012345678", grantedAt: "2026-10-02T00:00:00.000Z" },
    ];
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const request = input(init);
        expect(request).toEqual({ version: 1, requestId: expect.any(String), operation: "server-managers", input: { serverId: server.serverId } });
        expect(init).toMatchObject({ cache: "no-store", redirect: "manual", credentials: "omit" });
        return accepted(request, { serverId: server.serverId, managers });
    });
    vi.stubGlobal("fetch", fetch);
    expect(await getMyServerManagers(TOKEN, server.serverId)).toEqual(managers);
});

it.each([
    { serverId: "11111111-1111-4111-8111-999999999999", managers: [] },
    { serverId: "11111111-1111-4111-8111-111111111111", managers: [{ accountId: "not-an-account", grantedAt: "2026-10-01T00:00:00.000Z" }] },
    { serverId: "11111111-1111-4111-8111-111111111111", managers: [{ accountId: "22222222-2222-4222-8222-222222222222", grantedAt: "yesterday" }] },
    { serverId: "11111111-1111-4111-8111-111111111111", managers: [{ accountId: "22222222-2222-4222-8222-222222222222", grantedAt: "2026-10-01T00:00:00.000Z", email: "x@example.com" }] },
    { serverId: "11111111-1111-4111-8111-111111111111", managers: Array.from({ length: 2 }, () => ({ accountId: "22222222-2222-4222-8222-222222222222", grantedAt: "2026-10-01T00:00:00.000Z" })) },
    { serverId: "11111111-1111-4111-8111-111111111111" },
])("rejects a malformed manager list %#", async (result) => {
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), result));
    await expect(getMyServerManagers(TOKEN, server.serverId)).rejects.toMatchObject({ code: "invalid_response" });
});


it("accepts an absent or null subscription hold and validates every supplied field", async () => {
    const hold = { state: "held", reason: "subscription-funding-lapsed", removalDueAt: "2026-10-25T00:50:42.044Z", canExportSave: true };
    for (const subscriptionHold of [undefined, null, hold, { ...hold, state: "removal-pending", canExportSave: false }]) {
        const value = { ...summary, ...(subscriptionHold === undefined ? {} : { subscriptionHold }) };
        vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), value));
        expectSummary(await getMyServerSummary(TOKEN, server.serverId), value);
    }
    for (const subscriptionHold of [{ ...hold, state: "unknown" }, { ...hold, removalDueAt: "tomorrow" },
        { ...hold, reason: "administrator" }, { ...hold, privateIdentity: "unexpected" }, { ...hold, canExportSave: "yes" },
        { ...hold, state: "removal-pending" }, { state: "held" }]) {
        vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), { ...summary, subscriptionHold }));
        await expect(getMyServerSummary(TOKEN, server.serverId)).rejects.toMatchObject({ code: "invalid_response" });
    }
});

it.each([{ allowedActions: ["start"] }, { allowedActions: ["start", "stop"] }, { allowedActions: ["stop"] }])("accepts sleeper actions %j through the owner summary parser", async ({ allowedActions }) => {
    const sleeping = { ...summary, operationState: "suspended", observedGameState: "stopped",
        runtimeInsight: { ...runtimeInsight, desiredState: "running", allowedActions, failureCode: null,
            recommendedAction: null, failureMessage: null, recommendation: null, start: null } };
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), sleeping));
    expectSummary(await getMyServerSummary(TOKEN, server.serverId), sleeping);
});

it.each([
    { desiredState: "stopped", allowedActions: ["start", "stop"] },
    { desiredState: "running", allowedActions: ["start", "restart-game"] },
    { desiredState: "running", allowedActions: ["start", "stop", "restart-game"] },
    { desiredState: "running", allowedActions: ["start", "start"] },
    { desiredState: "running", allowedActions: ["shell"] },
])("disables invalid sleeper actions %j", async insight => {
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), {
        ...summary, operationState: "suspended", observedGameState: "stopped", runtimeInsight: { ...runtimeInsight, ...insight },
    }));
    const parsed = await getMyServerSummary(TOKEN, server.serverId);
    expect(parsed.runtimeInsight).toEqual({ ...runtimeInsight, ...insight, allowedActions: [] });
    expect(parsed.runtimeInsightWarning?.fieldPath).toBe("runtimeInsight.allowedActions");
});

it.each([
    { name: "cold sleeper", operationState: "suspended", observedGameState: "stopped", desiredState: "running", allowedActions: ["start", "stop"], subscriptionHold: null },
    { name: "native sleeper", operationState: "suspended", observedGameState: "unknown", desiredState: "running", allowedActions: ["start", "stop"], subscriptionHold: null },
    { name: "grace hold", operationState: "suspended", observedGameState: "stopped", desiredState: "stopped", allowedActions: [], subscriptionHold: { state: "held", reason: "subscription-funding-lapsed", removalDueAt: "2026-11-01T00:00:00.000Z", canExportSave: true } },
    { name: "admin hold", operationState: "suspended", observedGameState: "stopped", desiredState: "stopped", allowedActions: [], subscriptionHold: null },
    { name: "running", operationState: "running", observedGameState: "running", desiredState: "running", allowedActions: ["stop", "restart-game"], subscriptionHold: null },
    { name: "stopped", operationState: "stopped", observedGameState: "stopped", desiredState: "stopped", allowedActions: ["start"], subscriptionHold: null },
])("parses the CP-shaped $name owner summary", async ({ operationState, observedGameState, desiredState, allowedActions, subscriptionHold }) => {
    const value = { ...summary, operationState, observedGameState, subscriptionHold,
        runtimeInsight: { desiredState, allowedActions, observedAt: server.updatedAt, crashLoopDetected: false,
            failureCode: null, recommendedAction: null, failureMessage: null, recommendation: null, start: null } };
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), value));
    expect(await getMyServerSummary(TOKEN, server.serverId)).toEqual(value);
});

it.each([
    { observedGameState: "running", subscriptionHold: null },
    { observedGameState: "stopped", subscriptionHold: { state: "held", reason: "subscription-funding-lapsed", removalDueAt: "2026-11-01T00:00:00.000Z", canExportSave: true } },
    { observedGameState: "unknown", subscriptionHold: { state: "held", reason: "subscription-funding-lapsed", removalDueAt: "2026-11-01T00:00:00.000Z", canExportSave: true } },
])("disables combined sleeper actions outside the cold-sleep context %j", async context => {
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), {
        ...summary, operationState: "suspended", ...context,
        runtimeInsight: { ...runtimeInsight, allowedActions: ["start", "stop"] },
    }));
    const parsed = await getMyServerSummary(TOKEN, server.serverId);
    expect(parsed.runtimeInsight).toEqual({ ...runtimeInsight, allowedActions: [] });
    expect(parsed.runtimeInsightWarning?.fieldPath).toBe("runtimeInsight.allowedActions");
});

it.each(["mod_load_failed", "game_crashed_during_load"])("accepts a guarded retry for %s without a mod diagnosis", async failureCode => {
    const value = { ...summary, operationState: "failed", observedGameState: "failed",
        runtimeInsight: { ...runtimeInsight, failureCode, allowedActions: ["start", "stop"], start: { ...failedStartInsight, failureCode } } };
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), value));
    expectSummary(await getMyServerSummary(TOKEN, server.serverId), value);
});

it.each([
    { name: "subscription hold", posture: { subscriptionHold: { state: "held", reason: "subscription-funding-lapsed",
        removalDueAt: "2026-11-01T00:00:00.000Z", canExportSave: true } }, insight: {} },
    { name: "unresolved drift", posture: { operationState: "drifted" }, insight: {} },
    { name: "unknown game", posture: { observedGameState: "unknown" }, insight: { failureCode: "mod_load_failed" } },
    { name: "stopped intent", posture: {}, insight: { desiredState: "stopped" } },
    { name: "crash loop", posture: {}, insight: { crashLoopDetected: true } },
    { name: "other failure", posture: {}, insight: { failureCode: "operation_failed" } },
])("rejects combined load retry actions for $name", async ({ posture, insight }) => {
    const value = { ...summary, operationState: "failed", observedGameState: "failed", ...posture,
        runtimeInsight: { ...runtimeInsight, allowedActions: ["start", "stop"], ...insight } };
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), value));
    const parsed = await getMyServerSummary(TOKEN, server.serverId);
    expect(parsed.runtimeInsight).toEqual({ ...value.runtimeInsight, allowedActions: [] });
    expect(parsed.runtimeInsightWarning?.fieldPath).toBe("runtimeInsight.allowedActions");
});

const failedModSummary = {
    ...summary, operationState: "failed", observedGameState: "failed",
    runtimeInsight: {
        ...runtimeInsight, allowedActions: ["start", "stop"], failureCode: "mod_load_failed", recommendedAction: "check-console",
        failureMessage: "Mod WPS_BannerColors could not load. Disable it in Mods, then start again.",
        recommendation: null, start: null, modLoadFailure: { modId: "WPS_BannerColors", reason: "load-error" },
    },
};

it.each([{ actions: ["stop"] }, { actions: ["start"] }, { actions: ["start", "stop"] }])("accepts failed-mod actions %j through the owner summary parser", async ({ actions }) => {
    const value = { ...failedModSummary, runtimeInsight: { ...failedModSummary.runtimeInsight, allowedActions: actions } };
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), value));
    expectSummary(await getMyServerSummary(TOKEN, server.serverId), value);
});

it.each([
    { name: "unknown operation state", server: { operationState: "waiting-for-owner" }, insight: {} },
    ...["start", "stop", "restart-game"].map(action => ({
        name: `unknown operation state with only ${action}`, server: { operationState: "waiting-for-owner" },
        insight: { allowedActions: [action] },
    })),
    { name: "unknown action", server: {}, insight: { allowedActions: ["start", "acknowledge"] } },
    { name: "open crash breaker", server: {}, insight: { crashLoopDetected: true } },
])("preserves the mod diagnosis with actions disabled for $name", async ({ server: posture, insight }) => {
    const value = { ...failedModSummary, ...posture, runtimeInsight: { ...failedModSummary.runtimeInsight, ...insight } };
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), value));
    expect(await getMyServerSummary(TOKEN, server.serverId)).toEqual({
        ...value, runtimeInsight: { ...value.runtimeInsight, allowedActions: [] },
        runtimeInsightWarning: { fieldPath: "runtimeInsight.allowedActions", reason: "unsupported action posture" },
    });
});

const longestModId = "M".repeat(64);
const longestAssembly = "A".repeat(128);
const missingAssemblyCopy = `Mod ${longestModId} needs ${longestAssembly}. Upload the dependency or disable this mod. Then start again.`;
const missingHarmonyCopy = `Mod ${longestModId}: Harmony (0Harmony.dll) failed. Don't re-upload Bannerlord.Harmony. Create a General Help support ticket in our Discord (https://discord.gg/5vJzfz5Zzy), or disable it and its dependants. Then start again.`;

it.each([
    { assembly: longestAssembly, copy: missingAssemblyCopy, length: 265 },
    { assembly: "0Harmony", copy: missingHarmonyCopy, length: 273 },
    { assembly: "0Harmony", copy: missingHarmonyCopy + " More guidance.", length: 288 },
])("keeps the mod diagnosis when owner copy has $length characters", async ({ assembly, copy, length }) => {
    expect(copy).toHaveLength(length);
    const value = { ...failedModSummary, runtimeInsight: {
        ...failedModSummary.runtimeInsight, failureMessage: copy,
        modLoadFailure: { modId: longestModId, reason: "missing-assembly", assembly },
    } };
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => accepted(input(init), value));
    expectSummary(await getMyServerSummary(TOKEN, server.serverId), {
        ...value, runtimeInsight: { ...value.runtimeInsight, failureMessage: length <= 273 ? copy : copy.slice(0, 272) + "…" },
    });
});
