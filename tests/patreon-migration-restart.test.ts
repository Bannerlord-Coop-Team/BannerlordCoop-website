import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const baseline = `
    create role anon;
    create role authenticated;
    create role service_role;
    create schema patreon_roles;
    create table patreon_roles.memberships (
        last_error text check (last_error in ('upstream_unavailable', 'account_unmatched')),
        due_at timestamptz
    );
    create function patreon_roles.patreon_role_sync_serialized_v1(text, text, text, p_input jsonb)
    returns void language sql as $$
        update patreon_roles.memberships set last_error = 'upstream_unavailable',
            due_at = now()
    $$;
    create schema supabase_migrations;
    create table supabase_migrations.schema_migrations (version text primary key);
    create function supabase_migrations.fail_history_write()
    returns trigger language plpgsql as $$
    begin
        raise exception 'injected migration history failure';
    end
    $$;
    create trigger fail_history_write before insert on supabase_migrations.schema_migrations
    for each row execute function supabase_migrations.fail_history_write();
`;

async function migrationState(db: PGlite) {
    const result = await db.query<{ reasons: boolean; rotation: boolean; history: number }>(`
        select position('policy_excluded' in pg_get_functiondef(
                'patreon_roles.patreon_role_sync_serialized_v1(text,text,text,jsonb)'::regprocedure
            )) > 0 as reasons,
            to_regclass('patreon_roles.creator_token') is not null
                and to_regprocedure('public.patreon_creator_token(text,jsonb)') is not null as rotation,
            (select count(*)::int from supabase_migrations.schema_migrations) as history
    `);
    return result.rows[0];
}

for (const [filename, change] of [
    ["20261207002000_patreon_role_failure_reasons.sql", "reasons"],
    ["20261009170000_patreon_creator_token_refresh.sql", "rotation"],
] as const) {
    test(`${filename} rolls back when the history insert fails and can be applied again`, async () => {
        const db = new PGlite();
        try {
            await db.exec(baseline);
            const sql = await readFile(new URL(`../supabase/migrations/${filename}`, import.meta.url), "utf8");
            const version = filename.split("_", 1)[0];
            const apply = () => db.transaction(async (tx) => {
                await tx.exec(sql);
                await tx.query("insert into supabase_migrations.schema_migrations(version) values($1)", [version]);
            });

            await assert.rejects(apply(), /injected migration history failure/u);
            assert.deepEqual(await migrationState(db), { reasons: false, rotation: false, history: 0 });

            await db.exec("drop trigger fail_history_write on supabase_migrations.schema_migrations");
            await apply();
            const applied = { reasons: false, rotation: false, history: 1, [change]: true };
            assert.deepEqual(await migrationState(db), applied);

            await db.transaction((tx) => tx.exec(sql));
            assert.deepEqual(await migrationState(db), applied);
        } finally {
            await db.close();
        }
    });
}
