import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("the waitlist lookup resolves linked Discord identities by either stored principal", async () => {
    const db = new PGlite();
    const linked = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const deleted = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const unrelated = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const noMetadata = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const emailOnly = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const websiteEmail = "website-only@example.test";
    const discord = "111111111111111111";
    const deletedDiscord = "222222222222222222";
    const discordWithoutName = "444444444444444444";
    const query = "select * from public.admin_region_request_discord($1::text[]) order by principal";
    try {
        await db.exec(`
            create role anon;
            create role authenticated;
            create role service_role;
            create schema auth;
            create table auth.users (id uuid primary key, deleted_at timestamptz, email text);
            create table auth.identities (user_id uuid, provider text, provider_id text, identity_data jsonb);
        `);
        await db.query("insert into auth.users values ($1, null, $6), ($2, now(), $6), ($3, null, null), ($4, null, null), ($5, null, $6)", [
            linked, deleted, unrelated, noMetadata, emailOnly, websiteEmail,
        ]);
        await db.query(`
            insert into auth.identities values
                ($1, 'discord', $2, '{"full_name":"linked_user","custom_claims":{"global_name":"Linked User"}}'),
                ($3, 'discord', $4, '{"full_name":"deleted_user"}'),
                ($5, 'discord', '333333333333333333', '{"full_name":"unrelated_user"}'),
                ($6, 'discord', $7, '{"global_name":"Legacy display"}')
        `, [linked, discord, deleted, deletedDiscord, unrelated, noMetadata, discordWithoutName]);
        await db.exec(await readFile("supabase/migrations/20261204200000_admin_region_request_discord.sql", "utf8"));
        for (const role of ["anon", "authenticated"]) {
            await db.exec(`set role ${role}`);
            await assert.rejects(db.query(query, [[linked]]), { code: "42501" });
        }
        await db.exec("set role service_role");
        const profile = { discord_user_id: discord, username: "linked_user", display_name: "Linked User" };
        assert.deepEqual((await db.query(query, [[linked, discord, linked, deleted, deletedDiscord, noMetadata, emailOnly, "invalid"]])).rows, [
            { principal: discord, ...profile, website_email: null },
            { principal: linked, ...profile, website_email: websiteEmail },
            { principal: noMetadata, discord_user_id: discordWithoutName, username: null, display_name: "Legacy display", website_email: null },
            { principal: emailOnly, discord_user_id: null, username: null, display_name: null, website_email: websiteEmail },
        ]);
        assert.deepEqual((await db.query(query, [[]])).rows, []);
    } finally {
        await db.close();
    }
});
