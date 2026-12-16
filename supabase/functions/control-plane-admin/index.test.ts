import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ControlPlaneAdminError, decodeControlPlaneAdminResponse } from "../../../src/app/lib/control-plane/client.ts";
import {
    CONTROL_PLANE_ADMIN_UPSTREAM_TIMEOUT_MILLISECONDS,
    createControlPlaneAdminHandler,
} from "../_shared/control-plane-admin.ts";
import { createRegionRequestNotifier, type RegionRequestNotifier } from "../_shared/region-request-notification.ts";
import regionMailFixture from "../../../tests/fixtures/region-mail-v1.json";

const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const TOKEN = "access-token-with-enough-characters";
const SERVICE_ROLE_KEY = "synthetic-service-role-key";
const ORIGIN = "https://bannerlordcoop.com";
const ADMIN = {
    id: "22222222-2222-4222-8222-222222222222",
    app_metadata: { role: "Admin" },
    identities: [{
        provider: "discord",
        id: "763278507085922325",
        identity_data: { provider_id: "763278507085922325" },
    }],
};

test("keeps the upstream budget above bounded OVH discovery and below the browser budget", () => {
    assert.equal(CONTROL_PLANE_ADMIN_UPSTREAM_TIMEOUT_MILLISECONDS, 65_000);
});

test("allows only the configured browser origin", async () => {
    const handler = createHandler(async () => new Response(null, { status: 500 }));
    const allowed = await handler(new Request("https://function.example.test", {
        method: "OPTIONS",
        headers: { origin: ORIGIN },
    }));
    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers.get("access-control-allow-origin"), ORIGIN);

    const denied = await handler(new Request("https://function.example.test", {
        method: "OPTIONS",
        headers: { origin: "https://attacker.example" },
    }));
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get("access-control-allow-origin"), null);
});

test("reauthenticates a Discord Admin and forwards the closed envelope", async () => {
    const calls: Array<{ url: string; authorization: string | null; body: string | null }> = [];
    const handler = createHandler(async (input, init) => {
        const url = String(input);
        calls.push({
            url,
            authorization: new Headers(init?.headers).get("authorization"),
            body: typeof init?.body === "string" ? init.body : null,
        });
        if (url.endsWith("/auth/v1/user")) return Response.json(ADMIN);
        return Response.json({ version: 1, requestId: REQUEST_ID, ok: true, result: { healthy: true } });
    });
    const response = await handler(adminRequest());

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), ORIGIN);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(calls.length, 2);
    assert.equal(calls[1]?.url, "https://control-plane.example.test/v1/admin/control-plane");
    assert.equal(calls[1]?.authorization, `Bearer ${TOKEN}`);
    assert.match(calls[1]?.body ?? "", new RegExp(REQUEST_ID, "u"));
});

test("replays the shared region-change fixture through the Edge handler and browser decoder", async () => {
    const root = new URL("../../../test/fixtures/admin-region-change/", import.meta.url);
    const fixtureBytes = readFileSync(new URL("v1.json", root));
    const captureBytes = readFileSync(new URL("capture-v1.json", root));
    const provenance = JSON.parse(readFileSync(new URL("provenance.json", root), "utf8")) as {
        fixtureVersion: number; fixtureSha256: string; captureSha256: string;
    };
    const fixture = JSON.parse(fixtureBytes.toString("utf8")) as {
        fixtureVersion: number;
        request: { requestId: string; operation: string; input: Record<string, unknown> };
        acceptedResponse: { result: { outcome: string; job: Record<string, unknown> } };
    };
    const capture = JSON.parse(captureBytes.toString("utf8")) as {
        request: typeof fixture.request;
        response: { status: number; body: { result: { outcome: string; job: Record<string, unknown> } } };
    };
    assert.equal(provenance.fixtureVersion, fixture.fixtureVersion);
    assert.equal(createHash("sha256").update(fixtureBytes).digest("hex"), provenance.fixtureSha256);
    assert.equal(createHash("sha256").update(captureBytes).digest("hex"), provenance.captureSha256);
    assert.equal(capture.request.operation, fixture.request.operation);
    assert.equal(capture.response.status, 200);
    const upstreamUrl = "https://control-plane.example.test/v1/admin/control-plane";
    const oldControlPlane = {
        version: 1, requestId: capture.request.requestId, ok: false,
        error: { code: "invalid_request", message: "The request is invalid.", retryable: false },
    };
    for (const reply of [capture.response, { status: 400, body: oldControlPlane }]) {
        let forwarded = 0;
        const handler = createHandler(async (input, init) => {
            const url = String(input);
            if (url.endsWith("/auth/v1/user")) {
                assert.equal(init?.method, "GET");
                return Response.json(ADMIN);
            }
            assert.equal(url, upstreamUrl);
            assert.equal(init?.method, "POST");
            assert.equal(init?.redirect, "error");
            assert.deepEqual(Object.fromEntries(new Headers(init?.headers)), {
                authorization: `Bearer ${TOKEN}`, "content-type": "application/json",
            });
            assert.equal(init?.body, JSON.stringify(capture.request));
            forwarded++;
            return Response.json(reply.body, { status: reply.status });
        });
        const response = await handler(adminRequest(JSON.stringify(capture.request)));
        assert.equal(response.status, reply.status);
        const text = await response.text();
        if (reply.status === 200) {
            const result = decodeControlPlaneAdminResponse<typeof fixture.acceptedResponse.result>(text, capture.request.requestId, true);
            assert.equal(result.outcome, fixture.acceptedResponse.result.outcome);
            for (const [key, value] of Object.entries(fixture.acceptedResponse.result.job)) assert.equal(result.job[key], value);
        } else {
            assert.throws(() => decodeControlPlaneAdminResponse(text, capture.request.requestId, false),
                (error: unknown) => error instanceof ControlPlaneAdminError && error.code === "invalid_request" && !error.retryable);
        }
        assert.equal(forwarded, 1);
    }
});

test("forwards and exposes the Retry-After header on an upstream VPS throttle", async () => {
    const request = { version: 1, requestId: REQUEST_ID, operation: "vps-hosts",
        input: { includeLiveData: true, includeProviderInventory: false, storedAfter: "cursor" } };
    const throttle = { version: 1, requestId: REQUEST_ID, ok: false,
        error: { code: "rate_limited", message: "Try again shortly.", retryable: true } };
    const handler = createHandler(async (input, init) => {
        if (String(input).endsWith("/auth/v1/user")) return Response.json(ADMIN);
        assert.equal(String(input), "https://control-plane.example.test/v1/admin/control-plane");
        assert.deepEqual(JSON.parse(String(init?.body)), request);
        return Response.json(throttle, { status: 429, headers: { "Retry-After": "30" } });
    });
    const response = await handler(adminRequest(JSON.stringify(request)));
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("retry-after"), "30");
    assert.equal(response.headers.get("access-control-expose-headers"), "retry-after");
    assert.deepEqual(await response.json(), throttle);
});

test("reports only its measured authentication and complete upstream durations", async (context) => {
    const times = [100, 127, 228];
    context.mock.method(performance, "now", () => times.shift() ?? 228);
    const handler = createHandler(async (input) => String(input).endsWith("/auth/v1/user")
        ? Response.json(ADMIN)
        : Response.json({ version: 1, requestId: REQUEST_ID, ok: true, result: {} }, {
            headers: { "server-timing": "untrusted-secret;dur=1" },
        }));
    const response = await handler(adminRequest());
    assert.equal(response.headers.get("server-timing"), "edge_auth;dur=27, control_plane;dur=101");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("timing-allow-origin"), null);
});

test("rejects non-admin sessions before the upstream call", async () => {
    for (const user of [
        { ...ADMIN, app_metadata: { role: "User" } },
        { ...ADMIN, app_metadata: { role: "Server Manager" }, identities: [] },
    ]) {
        let calls = 0;
        const handler = createHandler(async (input) => {
            calls += 1;
            assert.match(String(input), /\/auth\/v1\/user$/u);
            return Response.json(user);
        });
        const response = await handler(adminRequest(regionRequestsRequest));
        assert.equal(response.status, 403);
        assert.equal(response.headers.get("server-timing"), null);
        assert.equal(calls, 1);
    }
});

test("rejects malformed and oversized request envelopes", async () => {
    const handler = createHandler(async () => Response.json(ADMIN));
    const malformed = await handler(adminRequest(JSON.stringify({ version: 1, operation: "overview" })));
    assert.equal(malformed.status, 400);

    const oversized = await handler(adminRequest(JSON.stringify({
        version: 1,
        requestId: REQUEST_ID,
        operation: "overview",
        padding: "x".repeat(70_000),
    })));
    assert.equal(oversized.status, 413);
});

test("accepts authenticated server-side calls without emitting CORS", async () => {
    const handler = createHandler(async (input) => String(input).endsWith("/auth/v1/user")
        ? Response.json(ADMIN)
        : Response.json({ version: 1, requestId: REQUEST_ID, ok: true, result: {} }));
    const response = await handler(adminRequest(undefined, false));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
});

/** Creates an isolated Edge handler with injected network. */
function createHandler(fetchImplementation: typeof fetch, defaultContext = true, notifyRegionRequest?: RegionRequestNotifier, discordBotToken?: string) {
    return createControlPlaneAdminHandler({
        allowedOrigins: [ORIGIN, "https://bannerlordcoop.netlify.app"],
        supabaseUrl: "https://project.supabase.co",
        supabasePublishableKey: "publishable-key-with-enough-characters",
        supabaseServiceRoleKey: SERVICE_ROLE_KEY,
        discordBotToken,
        controlPlaneAdminUrl: "https://control-plane.example.test",
        fetchImplementation: (input, init) => defaultContext && String(input).endsWith("/rpc/website_session_context") ? Promise.resolve(Response.json({ impersonationId: null })) : fetchImplementation(input, init),
        notifyRegionRequest,
    });
}

/** Creates an authenticated request with the requested envelope. */
function adminRequest(body = JSON.stringify({ version: 1, requestId: REQUEST_ID, operation: "overview" }), includeOrigin = true) {
    return new Request("https://function.example.test", {
        method: "POST",
        headers: {
            authorization: `Bearer ${TOKEN}`,
            "content-type": "application/json",
            ...(includeOrigin ? { origin: ORIGIN } : {}),
        },
        body,
    });
}

for (const identities of [undefined, [], [{ provider: "google", id: "google", identity_data: {} }]]) {
    test(`allows an Admin without Discord identity: ${JSON.stringify(identities)}`, async () => {
        let calls = 0;
        const handler = createHandler(async (input) => {
            calls += 1;
            return String(input).endsWith("/auth/v1/user")
                ? Response.json({ ...ADMIN, identities })
                : Response.json({ version: 1, requestId: REQUEST_ID, ok: true, result: {} });
        });
        assert.equal((await handler(adminRequest())).status, 200);
        assert.equal(calls, 2);
    });
}

/** Creates the same paginated release-list envelope used by the admin website. */
function releaseRequest(requestId = REQUEST_ID, channel = "stable", cursor: string | null = null, limit = 100) {
    return adminRequest(JSON.stringify({ version: 1, requestId, operation: "builds", input: { channel, cursor, limit } }));
}

/** Returns a successful release page correlated with the forwarded request. */
function releaseResponse(init?: RequestInit) {
    const request = JSON.parse(String(init?.body));
    return Response.json({ version: 1, requestId: request.requestId, ok: true,
        result: { items: [{ buildId: "v0.1.5", channel: request.input.channel }], nextCursor: null } });
}

test("reads changed releases immediately while reauthenticating and correlating each request", async () => {
    let authCalls = 0;
    let upstreamCalls = 0;
    const handler = createHandler(async (input, init) => {
        if (String(input).endsWith("/auth/v1/user")) { authCalls++; return Response.json(ADMIN); }
        upstreamCalls++;
        return Response.json({ version: 1, requestId: JSON.parse(String(init?.body)).requestId, ok: true, result: { items: [{ buildId: `v0.1.${upstreamCalls}` }], nextCursor: null } });
    });
    await handler(releaseRequest());
    const requestId = "33333333-3333-4333-8333-333333333333";
    const current = await handler(releaseRequest(requestId));
    assert.deepEqual(await current.json(), { version: 1, requestId, ok: true, result: { items: [{ buildId: "v0.1.2" }], nextCursor: null } });
    assert.equal(current.headers.get("cache-control"), "no-store");
    assert.equal(upstreamCalls, 2);
    assert.equal(authCalls, 2);
    await handler(releaseRequest());
    assert.equal(upstreamCalls, 3);
});

test("never serves releases after authentication or admin access is lost", async () => {
    let role = "Admin";
    let upstreamCalls = 0;
    const handler = createHandler(async (input, init) => {
        if (String(input).endsWith("/auth/v1/user")) return role === "expired"
            ? new Response(null, { status: 401 }) : Response.json({ ...ADMIN, app_metadata: { role } });
        upstreamCalls++;
        return releaseResponse(init);
    });
    await handler(releaseRequest());
    role = "User";
    assert.equal((await handler(releaseRequest())).status, 403);
    role = "expired";
    assert.equal((await handler(releaseRequest())).status, 401);
    assert.equal(upstreamCalls, 1);
});

test("forwards every channel, cursor and page size to the current catalog", async () => {
    let upstreamCalls = 0;
    const handler = createHandler(async (input, init) => {
        if (String(input).endsWith("/auth/v1/user")) return Response.json(ADMIN);
        upstreamCalls++;
        return releaseResponse(init);
    });
    await handler(releaseRequest());
    await handler(releaseRequest(REQUEST_ID, "nightly"));
    await handler(releaseRequest());
    assert.equal(upstreamCalls, 3);
    await handler(releaseRequest(REQUEST_ID, "stable", "v0.1.5"));
    await handler(releaseRequest(REQUEST_ID, "stable", "v0.1.5", 20));
    await handler(releaseRequest());
    assert.equal(upstreamCalls, 6);
});

test("does not fall back to the preceding catalog after an upstream failure", async () => {
    let unavailable = false;
    let upstreamCalls = 0;
    const handler = createHandler(async (input, init) => {
        if (String(input).endsWith("/auth/v1/user")) return Response.json(ADMIN);
        upstreamCalls++;
        if (unavailable) throw new Error("private upstream failure");
        return releaseResponse(init);
    });
    await handler(releaseRequest());
    unavailable = true;
    assert.equal((await handler(releaseRequest())).status, 502);
    assert.equal((await handler(releaseRequest())).status, 502);
    unavailable = false;
    assert.equal((await handler(releaseRequest())).status, 200);
    assert.equal(upstreamCalls, 4);
});

test("does not cache error envelopes, malformed pages or mismatched request IDs", async () => {
    for (const response of [
        { version: 1, requestId: REQUEST_ID, ok: false, error: { code: "forbidden" } },
        { version: 1, requestId: REQUEST_ID, ok: true, result: {} },
        { version: 1, requestId: "other", ok: true, result: { items: [], nextCursor: null } },
    ]) {
        let upstreamCalls = 0;
        const handler = createHandler(async (input) => {
            if (String(input).endsWith("/auth/v1/user")) return Response.json(ADMIN);
            upstreamCalls++;
            return Response.json(response);
        });
        await handler(releaseRequest());
        await handler(releaseRequest());
        assert.equal(upstreamCalls, 2);
    }
});

test("does not cache lifecycle operations or requests with unknown release fields", async () => {
    let upstreamCalls = 0;
    const handler = createHandler(async (input, init) => {
        if (String(input).endsWith("/auth/v1/user")) return Response.json(ADMIN);
        upstreamCalls++;
        return releaseResponse(init);
    });
    for (const envelope of [
        { operation: "start-server", input: { channel: "stable", cursor: null, limit: 100 } },
        { operation: "builds", input: { channel: "stable", cursor: null, limit: 100, unknown: true } },
    ]) {
        const raw = JSON.stringify({ version: 1, requestId: REQUEST_ID, ...envelope });
        await handler(adminRequest(raw));
        await handler(adminRequest(raw));
    }
    assert.equal(upstreamCalls, 4);
});


test("forwards manual VPS onboarding byte-for-byte and relays the control plane's validation verdict", async () => {
    // The Edge keeps no operation allowlist: the control plane alone validates the strict manual-entry input.
    const raw = JSON.stringify({ version: 1, requestId: REQUEST_ID, operation: "onboard-manual-vps-host", input: {
        provider: "hosthatch-vps", serviceName: "hosthatch-ams-1", sshLogin: "root@45.91.20.7", vCpu: 8, region: "benelux",
        countryCode: "NL", locationId: "ams", publicHostname: null, datacenter: null,
    } });
    const bodies: string[] = [];
    let reply: unknown = { version: 1, requestId: REQUEST_ID, ok: true, result: { onboarding: { state: "queued", progressStage: "queued" } } };
    let status = 200;
    const handler = createHandler(async (input, init) => {
        if (String(input).endsWith("/auth/v1/user")) return Response.json(ADMIN);
        bodies.push(String(init?.body));
        return Response.json(reply, { status });
    });
    const accepted = await handler(adminRequest(raw));
    assert.equal(accepted.status, 200);
    assert.deepEqual(await accepted.json(), reply);
    assert.deepEqual(bodies, [raw]);

    reply = { version: 1, requestId: REQUEST_ID, ok: false, error: { code: "invalid_input", message: "The SSH login is invalid.", retryable: false } };
    status = 400;
    const rejected = await handler(adminRequest(raw));
    assert.equal(rejected.status, 400);
    assert.deepEqual(await rejected.json(), reply);
    assert.equal(rejected.headers.get("cache-control"), "no-store");
    assert.deepEqual(bodies, [raw, raw]);
});

test("never forwards manual VPS onboarding for a non-admin session", async () => {
    let upstreamCalls = 0;
    const handler = createHandler(async (input) => {
        if (String(input).endsWith("/auth/v1/user")) return Response.json({ ...ADMIN, app_metadata: { role: "User" } });
        upstreamCalls++;
        return Response.json({});
    });
    const response = await handler(adminRequest(JSON.stringify({ version: 1, requestId: REQUEST_ID, operation: "onboard-manual-vps-host", input: {} })));
    assert.equal(response.status, 403);
    assert.equal(upstreamCalls, 0);
});

test("starts user and context together, but never forwards until both validate", async () => {
    let finishUser!: (response: Response) => void;
    let finishContext!: (response: Response) => void;
    const calls: string[] = [];
    const handler = createHandler(async (input, init) => {
        const url = String(input);
        calls.push(url);
        if (url.endsWith("/auth/v1/user")) return new Promise(resolve => { finishUser = resolve; });
        if (url.endsWith("/rpc/website_session_context")) return new Promise(resolve => { finishContext = resolve; });
        return releaseResponse(init);
    }, false);
    const pending = handler(releaseRequest());
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.length, 2);
    assert.ok(calls[0].endsWith("/auth/v1/user"));
    assert.ok(calls[1].endsWith("/rpc/website_session_context"));
    finishUser(Response.json(ADMIN));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.length, 2);
    finishContext(Response.json({ impersonationId: null }));
    assert.equal((await pending).status, 200);
    assert.equal(calls.length, 3);
});

for (const failure of ["user", "context"] as const) {
    test(`cancels a late ignored-abort response after ${failure} rejects and never forwards`, async () => {
        let finish!: (response: Response) => void;
        let signal: AbortSignal | undefined;
        let upstream = 0;
        const handler = createHandler(async (input, init) => {
            const url = String(input);
            if (url.includes("control-plane.example.test")) { upstream++; return releaseResponse(init); }
            if (url.endsWith("/user") === (failure === "user")) return new Response(null, { status: 401 });
            signal = init?.signal ?? undefined;
            return new Promise(resolve => { finish = resolve; });
        }, false);
        assert.equal((await handler(releaseRequest())).status, 401);
        assert.equal(signal?.aborted, true);
        let cancelled = false;
        finish(new Response(new ReadableStream({ cancel() { cancelled = true; } })));
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(cancelled, true);
        assert.equal(upstream, 0);
    });
}

test("context rejection cancels and releases an in-progress user body", async () => {
    let cancelled = false;
    const response = new Response(new ReadableStream({ cancel() { cancelled = true; } }));
    const handler = createHandler(async input => String(input).endsWith("/user")
        ? response : new Response(null, { status: 403 }), false);
    assert.equal((await handler(releaseRequest())).status, 401);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cancelled, true);
    assert.equal(response.body?.locked, false);
});

for (const context of [
    {},
    { impersonationId: REQUEST_ID, actorId: REQUEST_ID, targetId: REQUEST_ID, expiresAt: "2099-01-01T00:00:00Z" },
    { impersonationId: REQUEST_ID, actorId: REQUEST_ID, targetId: ADMIN.id, expiresAt: "2000-01-01T00:00:00Z" },
]) {
    test(`rejects invalid, cross-user, or expired context before forwarding: ${JSON.stringify(context)}`, async () => {
        let upstream = 0;
        const handler = createHandler(async (input, init) => {
            const url = String(input);
            if (url.endsWith("/user")) return Response.json(ADMIN);
            if (url.endsWith("/rpc/website_session_context")) return Response.json(context);
            upstream++;
            return releaseResponse(init);
        }, false);
        assert.equal((await handler(releaseRequest())).status, 401);
        assert.equal(upstream, 0);
    });
}

test("reads session revocation freshly after a successful request", async () => {
    let active = true;
    let upstream = 0;
    const handler = createHandler(async (input, init) => {
        const url = String(input);
        if (url.endsWith("/user")) return Response.json(ADMIN);
        if (url.endsWith("/rpc/website_session_context")) return active ? Response.json({ impersonationId: null }) : new Response(null, { status: 403 });
        upstream++;
        return releaseResponse(init);
    }, false);
    assert.equal((await handler(releaseRequest())).status, 200);
    active = false;
    assert.equal((await handler(releaseRequest())).status, 401);
    assert.equal(upstream, 1);
});


test("a completed context is not expired by its fetch timer while the verified user is pending", async () => {
    const originalTimeout = AbortSignal.timeout;
    const contextDeadline = new AbortController();
    const authDeadline = new AbortController();
    let finishUser!: (response: Response) => void;
    AbortSignal.timeout = milliseconds => milliseconds === 4_000 ? contextDeadline.signal : authDeadline.signal;
    try {
        const handler = createHandler(async (input, init) => {
            if (String(input).endsWith("/user")) return new Promise(resolve => { finishUser = resolve; });
            if (String(input).endsWith("/rpc/website_session_context")) return Response.json({ impersonationId: null });
            return releaseResponse(init);
        }, false);
        const pending = handler(releaseRequest());
        await new Promise(resolve => setImmediate(resolve));
        contextDeadline.abort();
        finishUser(Response.json(ADMIN));
        assert.equal((await pending).status, 200);
    } finally { AbortSignal.timeout = originalTimeout; }
});

const regionRequestsRequest = JSON.stringify({
    version: 1, requestId: REQUEST_ID, operation: "region-requests", input: { cursor: null, limit: 100 },
});

test("shows confirmed emails with Discord names and preserves email-only fallbacks for admins", async () => {
    const accountId = "33333333-3333-4333-8333-333333333333";
    const missingAccountId = "44444444-4444-4444-8444-444444444444";
    const linkedId = "987654321098765432";
    const storedEmail = "old-requester@example.test";
    const currentEmail = "current-requester@example.test";
    const unusedEmail = "linked-requester@example.test";
    const legacyConfirmedEmail = "confirmed-legacy@example.test";
    const request = {
        requestId: REQUEST_ID, guildId: "709516043332354119", discordUserId: accountId,
        region: "germany", status: "outstanding", createdAt: "2026-10-08T12:00:00.000Z",
        requesterEmail: storedEmail, allocatedRegions: ["france"], notifiedAt: null,
    };
    const legacyId = "123456789012345678";
    const missingDiscordId = "123456789012345679";
    const missingDiscordRequestId = "66666666-6666-4666-8666-666666666666";
    const nextCursor = "next-region-request";
    const botToken = "synthetic-discord-bot-token";
    const discordCalls: string[] = [];
    let labelReads = 0;
    const handler = createHandler(async (input, init) => {
        const url = String(input);
        if (url.endsWith("/auth/v1/user")) return Response.json(ADMIN);
        const headers = new Headers(init?.headers);
        if (url.startsWith("https://discord.com/api/v10/users/")) {
            const id = url.split("/").at(-1)!;
            discordCalls.push(id);
            assert.equal(init?.method ?? "GET", "GET");
            assert.equal(init?.redirect, "error");
            assert.equal(headers.get("authorization"), `Bot ${botToken}`);
            assert.match(headers.get("user-agent") ?? "", /^DiscordBot /u);
            if (id === missingDiscordId) return Response.json({}, { status: 404 });
            assert.equal(id, legacyId);
            return Response.json({ id, username: "older_requester", global_name: "Older requester" });
        }
        assert.equal(init?.method, "POST");
        if (url === "https://project.supabase.co/rest/v1/rpc/admin_region_request_discord") {
            labelReads++;
            assert.equal(headers.get("apikey"), SERVICE_ROLE_KEY);
            assert.equal(headers.get("authorization"), `Bearer ${SERVICE_ROLE_KEY}`);
            assert.equal(headers.get("content-type"), "application/json");
            assert.deepEqual(JSON.parse(String(init?.body)), {
                p_principals: [accountId, missingAccountId, legacyId, missingDiscordId], p_include_confirmed_email: true,
            });
            return Response.json([
                { principal: accountId, discord_user_id: linkedId, username: "linked_requester#0", display_name: "Linked requester", website_email: unusedEmail },
                { principal: missingAccountId, discord_user_id: null, username: null, display_name: null, website_email: currentEmail },
                { principal: legacyId, discord_user_id: null, username: null, display_name: null, confirmed_website_email: legacyConfirmedEmail },
            ]);
        }
        assert.equal(url, "https://control-plane.example.test/v1/admin/control-plane");
        assert.equal(headers.get("authorization"), `Bearer ${TOKEN}`);
        assert.equal(init?.body, regionRequestsRequest);
        return Response.json({ version: 1, requestId: REQUEST_ID, ok: true, result: {
            items: [
                { ...request, requesterEmail: null, notificationEligible: true },
                // Old ControlPlane can return an address without proof it was verified at intake.
                { ...request, requestId: "55555555-5555-4555-8555-555555555555" },
                { ...request, requestId: "22222222-2222-4222-8222-222222222222", requesterEmail: null },
                { ...request, requestId: "33333333-3333-4333-8333-333333333333", discordUserId: missingAccountId, requesterEmail: null },
                { ...request, requestId: "44444444-4444-4444-8444-444444444444", discordUserId: legacyId, requesterEmail: null },
                { ...request, requestId: missingDiscordRequestId, discordUserId: missingDiscordId, requesterEmail: null },
            ],
            nextCursor,
        } });
    }, true, undefined, botToken);
    const response = await handler(adminRequest(regionRequestsRequest));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(labelReads, 1);
    const payload = await response.text();
    assert.ok(!payload.includes(storedEmail));
    assert.ok(!payload.includes(unusedEmail));
    const projected = {
        requestId: REQUEST_ID, discordUserId: request.discordUserId, region: request.region,
        createdAt: request.createdAt, allocatedRegions: request.allocatedRegions, notifiedAt: null, requesterWebsiteEmail: null,
    };
    const linked = { id: linkedId, username: "linked_requester", displayName: "Linked requester" };
    assert.deepEqual(JSON.parse(payload), { version: 1, requestId: REQUEST_ID, ok: true, result: {
        items: [
            { ...projected, requesterDiscord: linked, canNotify: true },
            { ...projected, requestId: "55555555-5555-4555-8555-555555555555", requesterDiscord: linked, canNotify: false },
            { ...projected, requestId: "22222222-2222-4222-8222-222222222222", requesterDiscord: linked, canNotify: false },
            { ...projected, requestId: "33333333-3333-4333-8333-333333333333", discordUserId: missingAccountId,
                requesterDiscord: null, requesterWebsiteEmail: currentEmail, canNotify: false },
            { ...projected, requestId: "44444444-4444-4444-8444-444444444444", discordUserId: legacyId, canNotify: false,
                requesterDiscord: { id: legacyId, username: "older_requester", displayName: "Older requester" },
                requesterWebsiteEmail: legacyConfirmedEmail },
            { ...projected, requestId: missingDiscordRequestId, discordUserId: missingDiscordId, canNotify: false,
                requesterDiscord: { id: missingDiscordId, username: null, displayName: null } },
        ],
        nextCursor,
    } });
    const refreshed = await handler(adminRequest(regionRequestsRequest));
    assert.equal(await refreshed.text(), payload);
    assert.deepEqual(discordCalls, [legacyId, missingDiscordId]);
});

test("keeps region notification claim and release operations internal", async () => {
    let upstreamCalls = 0;
    const handler = createHandler(async input => {
        if (String(input).endsWith("/auth/v1/user")) return Response.json(ADMIN);
        upstreamCalls++;
        return Response.json({});
    });
    for (const operation of ["claim-region-request-notification", "release-region-request-notification", "claim-region-request-delivery", "settle-region-request-delivery"]) {
        const response = await handler(adminRequest(JSON.stringify({
            version: 1, requestId: REQUEST_ID, operation, input: { requestId: REQUEST_ID },
        })));
        assert.equal(response.status, 400);
        assert.equal((await response.json()).error.code, "invalid_request");
    }
    assert.equal(upstreamCalls, 0);
});

test("rechecks authorization before relaying a timestamp-fenced manual resend", async () => {
    const { manual } = regionMailFixture;
    let admin = false;
    let sends = 0;
    const upstream: string[] = [];
    const handler = createHandler(async (url, init) => {
        if (String(url).endsWith("/auth/v1/user")) return Response.json(admin ? ADMIN : { ...ADMIN, app_metadata: { role: "Standard" } });
        const request = JSON.parse(String(init?.body));
        upstream.push(request.operation);
        if (request.operation === manual.claim.operation) {
            assert.deepEqual(request.input, manual.claim.input);
            return Response.json({ ok: true, result: manual.claimResult });
        }
        assert.deepEqual(request.input, manual.settle.input);
        return Response.json({ ok: true, result: manual.settleResult });
    }, true, createRegionRequestNotifier({
        from: "admin@example.test", siteUrl: "https://bannerlordcoop.com", send: async () => { sends++; },
        supabaseUrl: "https://project.supabase.co", serviceKey: SERVICE_ROLE_KEY,
        fetch: async (url, init) => {
            assert.equal(String(url), `https://project.supabase.co/rest/v1/rpc/${manual.messageRpc}`);
            assert.deepEqual(JSON.parse(String(init?.body)), manual.messageInput);
            assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${SERVICE_ROLE_KEY}`);
            assert.deepEqual(upstream, [manual.claim.operation]);
            return Response.json(manual.messageResult);
        },
    }));
    const request = () => adminRequest(JSON.stringify({ ...manual.claim, operation: "notify-region-request" }));
    assert.equal((await handler(request())).status, 403);
    assert.deepEqual(upstream, []);
    admin = true;
    const response = await handler(request());
    assert.equal(response.status, 200);
    assert.doesNotMatch(await response.text(), /owner@example\.test/u);
    assert.deepEqual(upstream, [manual.claim.operation, manual.settle.operation]);
    assert.equal(sends, 1);
});

test("a relay ahead of ControlPlane keeps the old notification operation untouched", async () => {
    const { manual } = regionMailFixture;
    const calls: string[] = [];
    const handler = createHandler(async (url, init) => {
        if (String(url).endsWith("/auth/v1/user")) return Response.json(ADMIN);
        calls.push(JSON.parse(String(init?.body)).operation);
        return Response.json({ ok: false, error: { code: "invalid_request" } }, { status: 400 });
    }, true, createRegionRequestNotifier({
        from: "admin@example.test", siteUrl: "https://bannerlordcoop.com", supabaseUrl: "https://project.supabase.co",
        serviceKey: SERVICE_ROLE_KEY, send: async () => assert.fail("old ControlPlane cannot send"),
        fetch: async () => assert.fail("old ControlPlane cannot claim a private message"),
    }));
    const response = await handler(adminRequest(JSON.stringify({ ...manual.claim, operation: "notify-region-request", input: { requestId: REQUEST_ID } })));
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "notifications_unavailable");
    assert.deepEqual(calls, [manual.claim.operation]);
});

test("reports unavailable notifications when SMTP is not configured", async () => {
    const handler = createHandler(async (input) => String(input).endsWith("/auth/v1/user") ? Response.json(ADMIN) : Response.json({}));
    const response = await handler(adminRequest(JSON.stringify({
        version: 1, requestId: REQUEST_ID, operation: "notify-region-request", input: { requestId: REQUEST_ID },
    })));
    assert.equal(response.status, 503);
    assert.equal(((await response.json()) as { error: { code: string } }).error.code, "notifications_unavailable");
});
