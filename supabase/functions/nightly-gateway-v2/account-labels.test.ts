import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { createAccountLabels } from "../_shared/nightly-v2/account-labels.ts";
import { singleConnectionDatabase } from "../nightly-gateway/test-harness.ts";
import { FRIEND, STRANGER, SUPPORTER } from "./test-harness.ts";

// Which names a sponsor sees for the accounts holding their seats.

let database: PGlite;

before(async () => {
    database = new PGlite();
    await database.exec("create schema auth; create table auth.users(id uuid primary key, raw_user_meta_data jsonb);");
});
after(async () => { await database.close(); });

test("a label is the website's display name for the account, at most 64 characters, or null without one", async () => {
    await database.query("insert into auth.users values ($1, $2), ($3, $4), ($5, null)", [
        SUPPORTER, JSON.stringify({ display_name: "  Chosen name ", full_name: "Discord name" }),
        FRIEND, JSON.stringify({ display_name: " ", name: "🐎".repeat(70) }),
        STRANGER,
    ]);
    const labels = await createAccountLabels(singleConnectionDatabase(database))([SUPPORTER, FRIEND, STRANGER]);
    assert.deepEqual([labels.get(SUPPORTER), labels.get(FRIEND), labels.get(STRANGER)], ["Chosen name", "🐎".repeat(64), null]);
});
