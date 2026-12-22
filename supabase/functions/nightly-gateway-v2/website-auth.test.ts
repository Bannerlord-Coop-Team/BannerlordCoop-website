import assert from "node:assert/strict";
import { test } from "node:test";
import { createWebsiteAuthenticator, type WebsiteAuthenticator } from "../_shared/nightly-v2/website-auth.ts";
import { createNightlyGatewayV2Handler } from "../_shared/nightly-v2/gateway.ts";
import { Entitlements } from "../_shared/nightly-v2/entitlements.ts";
import { body, failingDatabase, noLog, WEBSITE_KEY } from "../nightly-gateway/test-harness.ts";
import { FRIEND, SUPPORTER, websiteRequest } from "./test-harness.ts";

// How Supabase Auth's answers reach a website caller, over a scripted Supabase; no request here gets as far as the database.

const PROJECT_URL = "https://example.supabase.co";
const AUTH_USER_URL = `${PROJECT_URL}/auth/v1/user`;
const SESSION_CONTEXT_URL = `${PROJECT_URL}/rest/v1/rpc/website_session_context`;

/** The real authenticator over a scripted Supabase, given as the reply per URL. */
function authenticatorOver(replies: Record<string, () => Response>) {
    return createWebsiteAuthenticator({
        supabaseUrl: PROJECT_URL,
        serviceRoleKey: "service-key",
        fetch: async (input) => (replies[String(input)] ?? (() => assert.fail(`unexpected request to ${String(input)}`)))(),
    });
}

/** The status and body a sponsor's portal request gets behind an authenticator. */
async function portalReply(authenticate: WebsiteAuthenticator, log: (event: Record<string, unknown>) => void = noLog) {
    const handler = createNightlyGatewayV2Handler({
        websiteKey: WEBSITE_KEY, authenticate, log, entitlements: new Entitlements([], noLog),
        database: failingDatabase(() => new Error("unexpected_query")), accountLabels: async () => new Map(),
    });
    const response = await handler(websiteRequest("/v2/sponsor/portal", {}, SUPPORTER));
    return { status: response.status, body: await body(response) };
}

test("a valid user token resolves to its Auth user's account id", async () => {
    const authenticate = authenticatorOver({
        [AUTH_USER_URL]: () => Response.json({ id: FRIEND }),
        [SESSION_CONTEXT_URL]: () => Response.json({ impersonationId: null }),
    });
    assert.equal(await authenticate("Bearer user-token"), FRIEND);
});

test("a rejected or missing user token is 401 authorization_expired", async () => {
    const authenticate = authenticatorOver({ [AUTH_USER_URL]: () => new Response(null, { status: 403 }) });
    assert.deepEqual(await portalReply(authenticate), { status: 401, body: { error: "authorization_expired" } });
    await assert.rejects(authenticatorOver({})(null), /authorization_expired/u);
});

test("an Auth outage is 500 internal_error, logged as website_auth_unavailable with what failed", async () => {
    const outages: [origin: string, replies: Record<string, () => Response>][] = [
        ["auth_unavailable", { [AUTH_USER_URL]: () => new Response(null, { status: 503 }) }],
        ["TimeoutError", { [AUTH_USER_URL]: () => { throw new DOMException("The operation timed out", "TimeoutError"); } }],
        ["session_context_unavailable", {
            [AUTH_USER_URL]: () => Response.json({ id: SUPPORTER }), [SESSION_CONTEXT_URL]: () => new Response(null, { status: 403 }),
        }],
    ];
    for (const [origin, replies] of outages) {
        const logs: Record<string, unknown>[] = [];
        const reply = await portalReply(authenticatorOver(replies), (event) => logs.push(event));
        assert.deepEqual(reply, { status: 500, body: { error: "internal_error" } }, origin);
        assert.deepEqual(logs.map(({ error, message, origin: logged }) => ({ error, message, origin: logged })),
            [{ error: "internal_error", message: "website_auth_unavailable", origin }]);
    }
});
