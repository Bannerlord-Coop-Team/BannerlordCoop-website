import assert from "node:assert/strict";
import test from "node:test";
import type { GatewayDatabase } from "./database";
import { deviceFunctionUrl } from "./forwarding";
import { type UpstreamFetch } from "./http";
import { createGateway } from "./index";
import { CANONICAL_GATEWAY_ORIGIN, LEGACY_GATEWAY_ORIGIN } from "./origins";
import { websiteRedirectFor } from "./redirects";
import { noLog } from "./test-log";

const FUNCTION_URL = "https://wfvqnijwuyqjibhlcrhz.supabase.co/functions/v1/nightly-gateway";
const V2_FUNCTION_URL = "https://wfvqnijwuyqjibhlcrhz.supabase.co/functions/v1/nightly-gateway-v2";
const LEGACY_R2 = "https://pub-bf6bfe4b880e4d1b83f4b09b10419f78.r2.dev";
const SESSION = Object.freeze({ device_code: "d".repeat(43), user_code: "AB2D-EF3H", expires_in: 600, interval: 3 });

type UpstreamCall = { url: string; init: RequestInit; body: string };

// Env without Hyperdrive: these routes must answer without opening a database connection.
function statelessEnv(functionUrl = FUNCTION_URL, v2FunctionUrl = V2_FUNCTION_URL): Env {
    return { LEGACY_R2_ORIGIN: LEGACY_R2, NIGHTLY_FUNCTION_URL: functionUrl, NIGHTLY_V2_FUNCTION_URL: v2FunctionUrl } as unknown as Env;
}

// A body stream that fails on its first read, standing in for a dropped connection.
function erroringStream(): ReadableStream<Uint8Array> {
    return new ReadableStream({ pull(controller) { controller.error(new Error("connection reset")); } });
}

// Collects the Worker's structured log events in memory, so tests can check what it logged without touching console.
function recordingLog(): { log: (event: Record<string, unknown>) => void; events: Array<Record<string, unknown>> } {
    const events: Array<Record<string, unknown>> = [];
    return { events, log: (event) => { events.push(event); } };
}

// Records each upstream call and answers with the given response factory.
function recordingFetch(respond: () => Response | Promise<Response>): { fetch: UpstreamFetch; calls: UpstreamCall[] } {
    const calls: UpstreamCall[] = [];
    return {
        calls,
        fetch: async (url, init) => {
            const body = init.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : String(init.body ?? "");
            calls.push({ url, init, body });
            return respond();
        },
    };
}

// Builds an installer-style urlencoded POST that also carries a cookie the forwarder must drop.
function formRequest(origin: string, path: string, body: string): Request {
    return new Request(`${origin}${path}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", cookie: "nightly_sponsor=secret" },
        body,
    });
}

test("device session creation is forwarded with a timeout and the gateway adds its own activation link", async () => {
    const upstream = recordingFetch(() => Response.json(SESSION, { status: 201 }));
    const gateway = createGateway({ fetch: upstream.fetch, log: noLog });

    const response = await gateway.fetch(formRequest(CANONICAL_GATEWAY_ORIGIN, "/v1/device/sessions", "client=installer"), statelessEnv());

    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { ...SESSION, verification_uri: `${CANONICAL_GATEWAY_ORIGIN}/activate?code=AB2D-EF3H` });
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(upstream.calls.length, 1);
    const [call] = upstream.calls;
    assert.equal(call.url, `${FUNCTION_URL}/v1/device/sessions`);
    assert.equal(call.init.method, "POST");
    assert.equal(call.init.redirect, "manual");
    assert.ok(call.init.signal instanceof AbortSignal);
    assert.equal(call.body, "client=installer");
    const headers = new Headers(call.init.headers);
    assert.equal(headers.get("content-type"), "application/x-www-form-urlencoded");
    assert.equal(headers.get("cookie"), null);
});

test("v2 device session creation is forwarded to the v2 Edge Function and links the v2 activation page", async () => {
    const stale = { ...SESSION, verification_uri: "https://attacker.invalid/activate?code=AB2D-EF3H" };
    const upstream = recordingFetch(() => Response.json(stale, { status: 201 }));
    const gateway = createGateway({ fetch: upstream.fetch, log: noLog });

    const response = await gateway.fetch(formRequest(CANONICAL_GATEWAY_ORIGIN, "/v2/device/sessions", "client=installer"), statelessEnv());

    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { ...SESSION, verification_uri: `${CANONICAL_GATEWAY_ORIGIN}/v2/activate?code=AB2D-EF3H` });
    assert.equal(response.headers.get("cache-control"), "no-store");
    const [call] = upstream.calls;
    assert.equal(call.url, `${V2_FUNCTION_URL}/v2/device/sessions`);
    assert.equal(call.init.redirect, "manual");
    assert.ok(call.init.signal instanceof AbortSignal);
    assert.equal(call.body, "client=installer");
    assert.equal(new Headers(call.init.headers).get("cookie"), null);
});

test("v2 device token polling passes every contract status through from the v2 Edge Function", async () => {
    const outcomes = [
        { status: 200, body: { access_token: "a".repeat(43), token_type: "Bearer", expires_in: 3600 } },
        { status: 428, body: { error: "authorization_pending" } },
        { status: 403, body: { error: "funding_required" } },
        { status: 503, body: { error: "entitlement_unavailable" } },
    ];
    for (const outcome of outcomes) {
        const upstream = recordingFetch(() => Response.json(outcome.body, { status: outcome.status }));
        const gateway = createGateway({ fetch: upstream.fetch, log: noLog });
        const response = await gateway.fetch(
            formRequest(LEGACY_GATEWAY_ORIGIN, "/v2/device/token", `device_code=${"d".repeat(43)}`),
            statelessEnv(FUNCTION_URL, `${V2_FUNCTION_URL}/`),
        );
        assert.equal(response.status, outcome.status);
        assert.deepEqual(await response.json(), outcome.body);
        assert.equal(upstream.calls[0].url, `${V2_FUNCTION_URL}/v2/device/token`);
    }
});

test("a missing v2 Edge Function URL fails only v2 device requests and leaves v1 forwarding working", async () => {
    const upstream = recordingFetch(() => Response.json(SESSION, { status: 201 }));
    const gateway = createGateway({ fetch: upstream.fetch, log: noLog });
    const env = statelessEnv(FUNCTION_URL, undefined as unknown as string);
    delete (env as unknown as Record<string, unknown>).NIGHTLY_V2_FUNCTION_URL;

    const v2 = await gateway.fetch(formRequest(CANONICAL_GATEWAY_ORIGIN, "/v2/device/sessions", "client=installer"), env);
    assert.equal(v2.status, 500);
    assert.equal(upstream.calls.length, 0);

    const v1 = await gateway.fetch(formRequest(CANONICAL_GATEWAY_ORIGIN, "/v1/device/sessions", "client=installer"), env);
    assert.equal(v1.status, 201);
    assert.equal(upstream.calls[0].url, `${FUNCTION_URL}/v1/device/sessions`);
});

test("the activation link follows the allowlisted request host and replaces any upstream link", async () => {
    const cases = [
        { origin: CANONICAL_GATEWAY_ORIGIN, expected: CANONICAL_GATEWAY_ORIGIN },
        { origin: LEGACY_GATEWAY_ORIGIN, expected: LEGACY_GATEWAY_ORIGIN },
        { origin: "https://gateway.attacker.invalid", expected: CANONICAL_GATEWAY_ORIGIN },
    ];
    for (const entry of cases) {
        const stale = { ...SESSION, verification_uri: "https://attacker.invalid/activate?code=AB2D-EF3H" };
        const gateway = createGateway({ fetch: recordingFetch(() => Response.json(stale, { status: 201 })).fetch, log: noLog });
        const response = await gateway.fetch(formRequest(entry.origin, "/v1/device/sessions", "client=installer"), statelessEnv());
        const body = await response.json() as { verification_uri: string };
        assert.equal(body.verification_uri, `${entry.expected}/activate?code=AB2D-EF3H`, entry.origin);
    }
});

test("session responses without a created, valid user code are passed through untouched", async () => {
    const outcomes = [
        { status: 200, body: SESSION },
        { status: 201, body: { ...SESSION, user_code: "not-a-code" } },
        { status: 201, body: [SESSION] },
        { status: 400, body: { error: "invalid_request" } },
    ];
    for (const outcome of outcomes) {
        const gateway = createGateway({ fetch: recordingFetch(() => Response.json(outcome.body, { status: outcome.status })).fetch, log: noLog });
        const response = await gateway.fetch(formRequest(CANONICAL_GATEWAY_ORIGIN, "/v1/device/sessions", "client=installer"), statelessEnv());
        assert.equal(response.status, outcome.status);
        assert.deepEqual(await response.json(), outcome.body);
    }
});

test("device token polling passes every status through without an activation link", async () => {
    const outcomes = [
        { status: 200, body: { access_token: "a".repeat(43), token_type: "Bearer", expires_in: 3600 } },
        { status: 428, body: { error: "authorization_pending" } },
        { status: 403, body: { error: "supporter_role_required" } },
        { status: 409, body: { error: "already_used" } },
        { status: 502, body: { error: "discord_membership_required", upstream_status: 403, upstream_code: 50001 } },
    ];
    for (const outcome of outcomes) {
        const upstream = recordingFetch(() => Response.json(outcome.body, { status: outcome.status }));
        const gateway = createGateway({ fetch: upstream.fetch, log: noLog });
        const response = await gateway.fetch(
            formRequest(LEGACY_GATEWAY_ORIGIN, "/v1/device/token", `device_code=${"d".repeat(43)}`),
            statelessEnv(`${FUNCTION_URL}/`),
        );
        assert.equal(response.status, outcome.status);
        assert.deepEqual(await response.json(), outcome.body);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.equal(upstream.calls[0].url, `${FUNCTION_URL}/v1/device/token`);
    }
});

test("an unreachable or broken Edge Function becomes a logged 502 with a named code, cause class and upstream status", async () => {
    const failures: Array<{ respond: () => Response | Promise<Response>; code: string; cause?: string; upstreamStatus?: number }> = [
        { respond: () => Promise.reject(new TypeError("fetch failed")), code: "function_unreachable", cause: "TypeError" },
        { respond: () => Promise.reject(new DOMException("timed out", "TimeoutError")), code: "function_unreachable", cause: "TimeoutError" },
        { respond: () => new Response("<html>Bad gateway</html>", { status: 502, headers: { "content-type": "text/html" } }), code: "function_response_invalid", cause: "SyntaxError", upstreamStatus: 502 },
        { respond: () => new Response("<html>Gateway timeout</html>", { status: 504, headers: { "content-type": "text/html" } }), code: "function_response_invalid", cause: "SyntaxError", upstreamStatus: 504 },
        { respond: () => new Response(null, { status: 503 }), code: "function_response_invalid", upstreamStatus: 503 },
        { respond: () => new Response(null, { status: 200 }), code: "function_response_invalid", upstreamStatus: 200 },
        { respond: () => new Response(new Uint8Array([0x7b, 0xff, 0x7d]), { status: 500 }), code: "function_response_invalid", cause: "TypeError", upstreamStatus: 500 },
        { respond: () => new Response("x".repeat(64 * 1024), { status: 200 }), code: "function_response_invalid", upstreamStatus: 200 },
        { respond: () => new Response(null, { status: 302, headers: { location: "https://example.invalid/" } }), code: "function_response_invalid", upstreamStatus: 302 },
        { respond: () => Response.json({ error: "moved" }, { status: 307, headers: { location: "https://example.invalid/" } }), code: "function_response_invalid", upstreamStatus: 307 },
        { respond: () => new Response(erroringStream(), { status: 200 }), code: "function_response_invalid", cause: "Error", upstreamStatus: 200 },
        { respond: () => Response.json({ code: "NOT_FOUND", message: "Requested function was not found" }, { status: 404 }), code: "function_response_invalid", upstreamStatus: 404 },
        { respond: () => Response.json({ error: "not_found" }, { status: 404 }), code: "function_response_invalid", upstreamStatus: 404 },
    ];
    for (const failure of failures) {
        const logger = recordingLog();
        const gateway = createGateway({ fetch: recordingFetch(failure.respond).fetch, log: logger.log });
        const response = await gateway.fetch(
            formRequest(CANONICAL_GATEWAY_ORIGIN, "/v1/device/sessions", "client=installer"),
            statelessEnv(),
        );
        assert.equal(response.status, 502);
        assert.deepEqual(await response.json(), { error: failure.code });
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.deepEqual(logger.events, [{
            event: "nightly_gateway_request_failed",
            path: "/v1/device/sessions",
            error: failure.code,
            ...(failure.upstreamStatus === undefined ? {} : { upstream_status: failure.upstreamStatus }),
            ...(failure.cause === undefined ? {} : { cause: failure.cause }),
        }], `${failure.code} ${failure.upstreamStatus ?? "unreachable"}`);
    }
});

test("a failing installer request stream is an internal error, not an oversized body", async () => {
    const upstream = recordingFetch(() => Response.json({}));
    const logger = recordingLog();
    const gateway = createGateway({ fetch: upstream.fetch, log: logger.log });
    const request = new Request(`${CANONICAL_GATEWAY_ORIGIN}/v1/device/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: erroringStream(),
        duplex: "half",
    } as RequestInit);
    const response = await gateway.fetch(request, statelessEnv());
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "internal_error" });
    assert.equal(upstream.calls.length, 0);
    assert.deepEqual(logger.events, [{ event: "nightly_gateway_request_failed", path: "/v1/device/token", error: "internal_error", cause: "Error" }]);
});

test("oversized device request bodies are refused before anything is forwarded", async () => {
    const upstream = recordingFetch(() => Response.json({}));
    const gateway = createGateway({ fetch: upstream.fetch, log: noLog });
    const response = await gateway.fetch(
        formRequest(CANONICAL_GATEWAY_ORIGIN, "/v1/device/token", `device_code=${"d".repeat(8 * 1024)}`),
        statelessEnv(),
    );
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { error: "request_too_large" });
    assert.equal(upstream.calls.length, 0);
});

test("the Edge Function URL must be a plain https base URL", () => {
    assert.equal(deviceFunctionUrl(FUNCTION_URL, "/v1/device/sessions"), `${FUNCTION_URL}/v1/device/sessions`);
    assert.equal(deviceFunctionUrl(`${FUNCTION_URL}/`, "/v1/device/token"), `${FUNCTION_URL}/v1/device/token`);
    for (const invalid of [undefined, "", "http://example.invalid/fn", `${FUNCTION_URL}?x=1`, "https://user:pass@example.invalid/fn", "not a url"]) {
        assert.throws(() => deviceFunctionUrl(invalid, "/v1/device/sessions"), /gateway_function_url_invalid/);
    }
});

test("a misconfigured Edge Function URL fails closed without calling anything", async () => {
    const upstream = recordingFetch(() => Response.json({}));
    const logger = recordingLog();
    const gateway = createGateway({ fetch: upstream.fetch, log: logger.log });
    const response = await gateway.fetch(formRequest(CANONICAL_GATEWAY_ORIGIN, "/v1/device/sessions", "client=installer"), statelessEnv("http://insecure.invalid"));
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "internal_error" });
    assert.equal(upstream.calls.length, 0);
    assert.deepEqual(logger.events, [{
        event: "nightly_gateway_request_failed",
        path: "/v1/device/sessions",
        error: "internal_error",
        cause: "Error",
        message: "gateway_function_url_invalid",
    }]);
});

test("retired gateway pages redirect to the website on both gateway hosts", async () => {
    const gateway = createGateway({ fetch: () => Promise.reject(new Error("redirects must not call upstream")), log: noLog });
    const cases = [
        { method: "GET", path: "/", status: 302, location: "https://bannerlordcoop.com/nightly" },
        { method: "GET", path: "/activate?code=AB2D-EF3H", status: 302, location: "https://bannerlordcoop.com/nightly/activate?code=AB2D-EF3H" },
        { method: "GET", path: "/v2/activate?code=AB2D-EF3H", status: 302, location: "https://bannerlordcoop.com/nightly/v2/activate?code=AB2D-EF3H" },
        { method: "HEAD", path: "/v2/activate?code=AB2D-EF3H", status: 302, location: "https://bannerlordcoop.com/nightly/v2/activate?code=AB2D-EF3H" },
        { method: "GET", path: "/sponsor", status: 301, location: "https://bannerlordcoop.com/nightly/sponsor" },
        { method: "GET", path: "/sponsor/login", status: 301, location: "https://bannerlordcoop.com/nightly/sponsor/login" },
        { method: "GET", path: "/oauth/callback?code=abc&state=xyz", status: 301, location: "https://bannerlordcoop.com/nightly/callback?code=abc&state=xyz" },
        { method: "POST", path: "/v1/sponsorship/claim", status: 301, location: "https://bannerlordcoop.com/nightly/sponsor" },
        { method: "POST", path: "/v1/sponsor/code", status: 301, location: "https://bannerlordcoop.com/nightly/sponsor" },
        { method: "POST", path: "/v1/sponsor/remove", status: 301, location: "https://bannerlordcoop.com/nightly/sponsor" },
    ];
    for (const origin of [CANONICAL_GATEWAY_ORIGIN, LEGACY_GATEWAY_ORIGIN]) {
        for (const entry of cases) {
            const response = await gateway.fetch(new Request(`${origin}${entry.path}`, { method: entry.method, redirect: "manual" }), statelessEnv());
            assert.equal(response.status, entry.status, `${entry.method} ${origin}${entry.path}`);
            assert.equal(response.headers.get("location"), entry.location);
            assert.equal(response.headers.get("cache-control"), "no-store");
        }
    }
});

test("routes the gateway still serves are never redirected", () => {
    for (const path of ["/health", "/install?pin=x", "/install.cmd", "/v1/pins/install.cmd", "/v1/manifests/client", "/v1/device/sessions", "/activate/extra", "/v2/device/sessions", "/v2/activate/extra"]) {
        assert.equal(websiteRedirectFor("GET", new URL(`${CANONICAL_GATEWAY_ORIGIN}${path}`)), null, path);
    }
    assert.equal(websiteRedirectFor("POST", new URL(`${CANONICAL_GATEWAY_ORIGIN}/`)), null);
    assert.equal(websiteRedirectFor("POST", new URL(`${CANONICAL_GATEWAY_ORIGIN}/activate?code=AB2D-EF3H`)), null);
    assert.equal(websiteRedirectFor("POST", new URL(`${CANONICAL_GATEWAY_ORIGIN}/v2/activate?code=AB2D-EF3H`)), null);
});

test("health is served behind the database: it fails when Postgres is unreachable and answers once it opens", async () => {
    const reachable = { query() { throw new Error("unused"); }, transaction() { throw new Error("unused"); } } as unknown as GatewayDatabase;
    let databaseOpens = 0;
    const gateway = createGateway({
        fetch: () => Promise.reject(new Error("health must not call upstream")),
        log: recordingLog().log,
        openDatabase: async () => {
            databaseOpens += 1;
            if (databaseOpens === 1) throw new Error("database unreachable");
            return reachable;
        },
    });

    const unreachable = await gateway.fetch(new Request(`${LEGACY_GATEWAY_ORIGIN}/health`), statelessEnv());
    assert.equal(unreachable.status, 500);
    assert.deepEqual(await unreachable.json(), { error: "internal_error" });

    const healthy = await gateway.fetch(new Request(`${LEGACY_GATEWAY_ORIGIN}/health`), statelessEnv());
    assert.deepEqual({ status: healthy.status, body: await healthy.json() }, { status: 200, body: { ok: true } });
});
