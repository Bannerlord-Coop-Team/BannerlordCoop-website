import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { createAccountLabels, createWebsiteAuthenticator } from "../_shared/nightly-v2/accounts.ts";
import { singleConnectionDatabase } from "../nightly-gateway/test-harness.ts";
import { FRIEND, STRANGER, SUPPORTER, v2Gateway } from "./test-harness.ts";

// The Supabase-backed account side of v2: how Auth's answers reach a website caller, and which names sponsors see.

const PROJECT_URL = "https://example.supabase.co";
const AUTH_USER_URL = `${PROJECT_URL}/auth/v1/user`;
const SESSION_CONTEXT_URL = `${PROJECT_URL}/rest/v1/rpc/website_session_context`;

let database: PGlite;

/** The real authenticator over a scripted Supabase, given as the reply per URL. */
function authenticatorOver(replies: Record<string, () => Response>) {
    return createWebsiteAuthenticator({
        supabaseUrl: PROJECT_URL,
        serviceRoleKey: "service-key",
        fetch: async (input) => (replies[String(input)] ?? (() => assert.fail(`unexpected request to ${String(input)}`)))(),
    });
}

before(async () => {
    database = new PGlite();
    await database.exec("create schema auth; create table auth.users(id uuid primary key, raw_user_meta_data jsonb);");
});
after(async () => { await database.close(); });

test("a valid user token resolves to its Auth user's account id", async () => {
    const authenticate = authenticatorOver({
        [AUTH_USER_URL]: () => Response.json({ id: FRIEND }),
        [SESSION_CONTEXT_URL]: () => Response.json({ impersonationId: null }),
    });
    assert.equal(await authenticate("Bearer user-token"), FRIEND);
});

test("a rejected or missing user token is 401 authorization_expired", async () => {
    const authenticate = authenticatorOver({ [AUTH_USER_URL]: () => new Response(null, { status: 403 }) });
    const gateway = v2Gateway(database, { funded: new Set(), authenticate });
    assert.deepEqual(await gateway.website(SUPPORTER, "/v2/sponsor/portal"), { status: 401, body: { error: "authorization_expired" } });
    await assert.rejects(authenticatorOver({})(null), /authorization_expired/u);
});

test("an Auth outage is 500 internal_error, logged as website_auth_unavailable", async () => {
    const logs: Record<string, unknown>[] = [];
    const authenticate = authenticatorOver({ [AUTH_USER_URL]: () => new Response(null, { status: 503 }) });
    const gateway = v2Gateway(database, { funded: new Set(), authenticate, log: (event) => logs.push(event) });
    assert.deepEqual(await gateway.website(SUPPORTER, "/v2/sponsor/portal"), { status: 500, body: { error: "internal_error" } });
    assert.deepEqual(logs.map(({ error, message }) => ({ error, message })), [{ error: "internal_error", message: "website_auth_unavailable" }]);
});

test("a label is the website's display name for the account, at most 64 characters, or null without one", async () => {
    await database.query("insert into auth.users values ($1, $2), ($3, $4), ($5, null)", [
        SUPPORTER, JSON.stringify({ display_name: "  Chosen name ", full_name: "Discord name" }),
        FRIEND, JSON.stringify({ display_name: " ", name: "🐎".repeat(70) }),
        STRANGER,
    ]);
    const labels = await createAccountLabels(singleConnectionDatabase(database))([SUPPORTER, FRIEND, STRANGER]);
    assert.deepEqual([labels.get(SUPPORTER), labels.get(FRIEND), labels.get(STRANGER)], ["Chosen name", "🐎".repeat(64), null]);
});
