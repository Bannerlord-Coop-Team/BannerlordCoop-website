import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
// The SQL PostgREST runs for the Edge function's `on_conflict=user_id` merge-duplicates upserts.
const UPSERT_STATE = `insert into public.afdian_oauth_states (state_hash, user_id, expires_at) values ($1, $2, now() + interval '10 minutes')
    on conflict (user_id) do update set state_hash = excluded.state_hash, expires_at = excluded.expires_at`;
const UPSERT_ACCOUNT = `insert into public.afdian_accounts (user_id, afdian_user_id) values ($1, $2)
    on conflict (user_id) do update set afdian_user_id = excluded.afdian_user_id, linked_at = excluded.linked_at`;

/** Runs the Afdian migration over stub Supabase roles, Supabase's default table grants and two auth users, then acts as `role`. */
async function migratedDatabase(role = "service_role") {
    const db = new PGlite();
    await db.exec(`
        create role anon; create role authenticated; create role service_role bypassrls;
        alter default privileges in schema public grant all on tables to anon, authenticated;
        create schema auth;
        grant usage on schema auth to service_role;
        create table auth.users (id uuid primary key);
        insert into auth.users values ('${USER_A}'), ('${USER_B}');
    `);
    await db.exec(await readFile("supabase/migrations/20261204213000_afdian_account_links.sql", "utf8"));
    await db.exec(`set role ${role}`);
    return db;
}

test("only the service role can read or write Afdian links", async () => {
    for (const role of ["anon", "authenticated"]) {
        const db = await migratedDatabase(role);
        try {
            for (const table of ["afdian_oauth_states", "afdian_accounts"]) {
                await assert.rejects(db.query(`select * from public.${table}`), { code: "42501" }, `${role} reads ${table}`);
                await assert.rejects(db.query(`delete from public.${table}`), { code: "42501" }, `${role} writes ${table}`);
            }
        } finally {
            await db.close();
        }
    }
});

test("a website user has one pending Afdian state, which starting again replaces and completing consumes", async () => {
    const db = await migratedDatabase();
    try {
        await db.query(UPSERT_STATE, ["a".repeat(64), USER_A]);
        await db.query(UPSERT_STATE, ["b".repeat(64), USER_A]);
        const rows = (await db.query("select state_hash from public.afdian_oauth_states where user_id = $1", [USER_A])).rows;
        assert.deepEqual(rows, [{ state_hash: "b".repeat(64) }]);
        // The SQL PostgREST runs for the Edge function's `consumeState` DELETE with return=representation.
        const consumed = await db.query(
            "delete from public.afdian_oauth_states where state_hash = $1 and user_id = $2 and expires_at > now() returning user_id",
            ["b".repeat(64), USER_A],
        );
        assert.deepEqual(consumed.rows, [{ user_id: USER_A }]);
    } finally {
        await db.close();
    }
});

test("an Afdian user links to at most one website account", async () => {
    const db = await migratedDatabase();
    try {
        await db.query(UPSERT_ACCOUNT, [USER_A, "afdian-1"]);
        await assert.rejects(db.query(UPSERT_ACCOUNT, [USER_B, "afdian-1"]), { code: "23505" });
        const rows = (await db.query("select user_id, afdian_user_id from public.afdian_accounts")).rows;
        assert.deepEqual(rows, [{ user_id: USER_A, afdian_user_id: "afdian-1" }]);
    } finally {
        await db.close();
    }
});
