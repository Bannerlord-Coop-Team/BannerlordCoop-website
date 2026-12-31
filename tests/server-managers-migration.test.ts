import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const FRIEND = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const UNCONFIRMED = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SERVER = "3f2a9c1e-5b7d-4e0a-9c31-7d2e8b4f6a10";
const KEY = "shared-key";
type Post = { id: number; url: string; body: string; signature: string };

/** Runs the migration over stand-ins for what Supabase brings, among them pg_net, which here only notes what it would post. */
async function migratedDatabase() {
    const db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(`
        create role anon; create role authenticated; create role service_role bypassrls;
        create schema auth; create schema extensions; create schema net; create schema cron; create schema vault;
        create extension pgcrypto with schema extensions;
        create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.user', true), '')::uuid $$;
        grant usage on schema auth to authenticated;
        create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, deleted_at timestamptz, is_sso_user boolean not null default false);
        insert into auth.users (id, email, email_confirmed_at) values ('${OWNER}', 'owner@x.test', now()), ('${FRIEND}', 'friend@x.test', now()), ('${UNCONFIRMED}', 'new@x.test', null);
        create table net._http_response (id bigint, status_code integer);
        create table net.posts (id bigserial, url text not null, body text, signature text);
        create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds integer) returns bigint language sql as
            $$ insert into net.posts (url, body, signature) values (url, body::text, headers ->> 'X-BannerlordCoop-Signature') returning id $$;
        create function cron.schedule(text, text, text) returns bigint language sql as 'select 1::bigint';
        create table vault.decrypted_secrets (name text, decrypted_secret text);
    `);
    const migration = await readFile("supabase/migrations/20261226120000_server_managers.sql", "utf8");
    await db.exec(migration.replaceAll(/^create extension .*$/gmu, ""));
    await db.query("insert into public.manager_permissions values ($1, $2, $3)", [FRIEND, SERVER, OWNER]);
    return db;
}

/** Everything posted to V2 so far. */
const posts = async (db: PGlite) => (await db.query<Post>("select * from net.posts order by id")).rows;
/** One run of the job that comes every minute, a minute after the last. */
const nextMinute = (db: PGlite) => db.exec("update server_managers.revocations set sent_at = sent_at - interval '1 minute'; select server_managers.send_revocations()");

test("browsers read only their own manager rows, never write them, and cannot look up accounts", async () => {
    const db = await migratedDatabase();
    const rowsOf = async (user: string) => (await db.query(`select set_config('test.user', '${user}', false)`), (await db.query("select server_guid from public.manager_permissions")).rows);
    await db.exec("set role authenticated");
    assert.deepEqual([await rowsOf(FRIEND), await rowsOf(OWNER)], [[{ server_guid: SERVER }], []]);
    for (const attempt of ["delete from public.manager_permissions", "select public.find_manager_account(gen_random_uuid(), 'friend@x.test')", "select public.list_server_managers(gen_random_uuid())"]) {
        await assert.rejects(db.exec(attempt), { code: "42501" }, attempt);
    }
    await db.close();
});

test("an owner finds confirmed accounts by exact email, ten times an hour", async () => {
    const db = await migratedDatabase();
    const find = async (email: string) => (await db.query<{ id: string | null }>("select public.find_manager_account($1, $2) id", [OWNER, email])).rows[0].id;
    await db.exec("set role service_role");
    assert.deepEqual([await find(" Friend@X.test "), await find("new@x.test"), await find("%@x.test")], [FRIEND, null, null]);
    for (let tries = 3; tries < 10; tries++) await find("friend@x.test");
    await assert.rejects(find("friend@x.test"), /too_many_tries/u);
    await db.exec("reset role; update server_managers.lookups set window_started_at = window_started_at - interval '1 hour'; set role service_role");
    assert.equal(await find("friend@x.test"), FRIEND);
    await db.close();
});

test("a removal tells V2 at once, signed, and again every minute until V2 has answered 200", async () => {
    const db = await migratedDatabase();
    await db.exec(`insert into vault.decrypted_secrets values ('control_plane_v2_events_url', 'https://v2.test/v2/system/events'), ('control_plane_v2_events_key', '${KEY}')`);
    await db.exec(`set role service_role; delete from public.manager_permissions where server_guid = '${SERVER}'; reset role`);
    const [first] = await posts(db);
    const event = JSON.parse(first.body);
    assert.deepEqual([first.url, event], ["https://v2.test/v2/system/events", { event_type: "manager.revoked", external_event_id: event.external_event_id, manager_user_id: FRIEND, server_guid: SERVER }]);
    assert.equal(first.signature, `sha256=${createHmac("sha256", KEY).update(first.body).digest("hex")}`);

    await db.exec(`insert into net._http_response values (${first.id}, 503)`);
    await nextMinute(db);
    const [, second] = await posts(db);
    assert.equal(second.body, first.body);
    await db.exec(`insert into net._http_response values (${second.id}, 200)`);
    await nextMinute(db);
    assert.equal((await posts(db)).length, 2);
    await db.close();
});

test("a manager loses access even while V2 cannot be told, and V2 hears of it later", async () => {
    const db = await migratedDatabase();
    await db.query("delete from auth.users where id = $1", [FRIEND]);
    assert.deepEqual([(await db.query("select * from public.manager_permissions")).rows, await posts(db)], [[], []]);
    await db.exec(`insert into vault.decrypted_secrets values ('control_plane_v2_events_url', 'https://v2.test'), ('control_plane_v2_events_key', '${KEY}'); select server_managers.send_revocations()`);
    assert.equal((await posts(db)).length, 1);
    await db.close();
});
