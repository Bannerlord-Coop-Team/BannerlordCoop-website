import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { createAccountDirectory } from "../_shared/nightly-v2/accounts.ts";
import { createGatewayDatabase, singleConnectionDatabase } from "../nightly-gateway/test-harness.ts";
import { FRIEND, STRANGER, SUPPORTER, v2Gateway } from "./test-harness.ts";

// The Supabase-backed account directory: how Auth's answers reach a website caller, and which names sponsors see.

let database: PGlite;

/** The real directory over a scripted Supabase Auth. */
function directory(auth: () => Response) {
    return createAccountDirectory({
        supabaseUrl: "https://example.supabase.co", serviceRoleKey: "service-key", fetch: async () => auth(), db: singleConnectionDatabase(database),
    });
}

before(async () => {
    database = await createGatewayDatabase();
    await database.exec("create schema auth; create table auth.users(id uuid primary key, raw_user_meta_data jsonb);");
});
after(async () => { await database.close(); });

test("a rejected or missing user token is 401 authorization_expired, and an Auth outage is 500 internal_error", async () => {
    const cases = [
        { auth: () => new Response(null, { status: 403 }), status: 401, error: "authorization_expired" },
        { auth: () => new Response(null, { status: 503 }), status: 500, error: "internal_error" },
    ];
    for (const { auth, status, error } of cases) {
        const gateway = v2Gateway(database, { funded: new Set(), accounts: directory(auth) });
        assert.deepEqual(await gateway.website(SUPPORTER, "/v2/sponsor/portal"), { status, body: { error } });
    }
    await assert.rejects(directory(() => assert.fail("Auth is not asked without a token")).authenticate(null), /authorization_expired/u);
});

test("a label is the website's display name for the account, at most 64 characters, or null without one", async () => {
    await database.query("insert into auth.users values ($1, $2), ($3, $4), ($5, null)", [
        SUPPORTER, JSON.stringify({ display_name: "  Chosen name ", full_name: "Discord name" }),
        FRIEND, JSON.stringify({ display_name: " ", name: "🐎".repeat(70) }),
        STRANGER,
    ]);
    const labels = await directory(() => assert.fail("labels do not ask Auth")).labels([SUPPORTER, FRIEND, STRANGER]);
    assert.deepEqual([labels.get(SUPPORTER), labels.get(FRIEND), labels.get(STRANGER)], ["Chosen name", "🐎".repeat(64), null]);
});
