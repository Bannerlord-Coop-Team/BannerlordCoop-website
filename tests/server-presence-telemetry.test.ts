import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";

const migrationSql = () => readFile("supabase/migrations/20261216040000_server_presence_telemetry.sql", "utf8");
const legacySchema = `
    create role anon;
    create role authenticated;
    create role service_role;
    create table public.server_statistics (
        session_id text primary key,
        mod_version text not null,
        commit_hash text not null,
        started_at timestamptz not null,
        player_count integer not null,
        last_seen_at timestamptz not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
    );
    insert into public.server_statistics (
        session_id, mod_version, commit_hash, started_at, player_count,
        last_seen_at, updated_at
    ) values
        ('old-session', '1.0.0', 'abc', now() - interval '1 day', 50,
         now() - interval '1 day', now() - interval '1 day');
    create index server_statistics_updated_at_idx on public.server_statistics(updated_at);
    create index server_statistics_updated_at_brin_idx on public.server_statistics(updated_at);
    create index server_statistics_updated_at_brin8_idx on public.server_statistics using brin(updated_at);
    create or replace function public.report_server_statistics(
        text, text, text, timestamptz, integer
    ) returns text language sql as $$ select $1 $$;
    create or replace function public.get_network_stats()
    returns table(server_count bigint, player_count bigint)
    language sql as $$ select 0::bigint, 0::bigint $$;
`;

test("presence migration keeps fresh counts and removes heartbeat writes from the wide table", async () => {
    const db = new PGlite();
    try {
        await db.exec(legacySchema);
        const migration = await migrationSql();
        // Simulate a last legacy heartbeat arriving immediately before the RPC is replaced.
        const switchRpc = "create or replace function public.report_server_statistics(";
        await db.exec(migration.replace(switchRpc, `
            insert into public.server_statistics (
                session_id, mod_version, commit_hash, started_at, player_count, last_seen_at, updated_at
            ) values ('active-session', '1.0.0', 'abc', now() - interval '1 minute', 3,
                      now() - interval '1 minute', now() - interval '1 minute');
            ${switchRpc}`));

        assert.deepEqual(
            (await db.query("select * from public.get_network_stats()")).rows,
            [{ server_count: 1, player_count: 3 }],
        );
        assert.deepEqual(
            (await db.query("select count(*)::integer as total from public.server_statistics")).rows,
            [{ total: 2 }],
        );
        assert.deepEqual(
            (await db.query("select to_regclass('public.server_statistics_updated_at_idx') is null as btree, to_regclass('public.server_statistics_updated_at_brin_idx') is null as brin, to_regclass('public.server_statistics_updated_at_brin8_idx') is null as brin8")).rows,
            [{ btree: true, brin: true, brin8: true }],
        );
        assert.deepEqual(
            (await db.query("select count(*)::integer as total from public.server_telemetry_sessions where created_at is not null")).rows,
            [{ total: 1 }],
        );

        // A writer already inside the old RPC may have waited for the cutover lock.
        await db.exec(`
            update public.server_statistics set player_count = 6, updated_at = now()
            where session_id = 'active-session';
        `);
        assert.deepEqual(
            (await db.query("select * from public.get_network_stats()")).rows,
            [{ server_count: 1, player_count: 6 }],
        );

        // The old table freezes at cutover. Replaying the backfill must preserve the live heartbeat.
        await db.exec(`
            select public.report_server_statistics(session_id, mod_version, commit_hash, started_at, 9)
            from public.server_statistics where session_id = 'active-session';
        `);
        const presence = async () => (await db.query(`
            select player_count, last_seen_at::text from public.server_presence
            where server_id = 'legacy:active-session'
        `)).rows;
        const heartbeat = await presence();
        await db.exec(migration);
        assert.deepEqual(await presence(), heartbeat);

        await db.query(
            "select public.report_server_statistics($1, $2, $3, $4::timestamptz, $5)",
            ["legacy-session", "1.1.0", "def", "2026-11-01T00:00:00Z", 4],
        );
        await db.query(
            "select public.report_server_presence($1, $2, $3, $4, $5::timestamptz, $6)",
            ["stable-server", "new-session", "1.1.0", "def", "2026-11-01T00:00:01Z", 7],
        );
        await db.query(
            "select public.report_server_presence($1, $2, $3, $4, $5::timestamptz, $6)",
            ["stable-server", "old-session", "1.0.0", "abc", "2026-10-01T00:00:00Z", 99],
        );
        await db.query(
            "select public.report_server_presence($1, $2, $3, $4, now() + interval '1 day', $5)",
            ["future-server", "future-session", "1.1.0", "def", 8],
        );

        await db.exec(`
            insert into public.server_telemetry_sessions (
                session_id, server_id, mod_version, commit_hash, started_at, created_at
            ) values (
                'expired-session', 'expired-server', '1.0.0', 'abc',
                now() - interval '31 days', now() - interval '31 days'
            );
            insert into public.server_presence (
                server_id, session_id, session_started_at, player_count, last_seen_at
            ) values (
                'expired-server', 'expired-session', now() - interval '31 days', 2,
                now() - interval '8 days'
            );
        `);

        assert.deepEqual(
            (await db.query("select server_id, session_id, player_count from public.server_presence order by server_id")).rows,
            [
                { server_id: "expired-server", session_id: "expired-session", player_count: 2 },
                { server_id: "future-server", session_id: "future-session", player_count: 8 },
                { server_id: "legacy:active-session", session_id: "active-session", player_count: 9 },
                { server_id: "legacy:legacy-session", session_id: "legacy-session", player_count: 4 },
                { server_id: "stable-server", session_id: "new-session", player_count: 7 },
            ],
        );
        assert.deepEqual(
            (await db.query("select count(*)::integer as total from public.server_telemetry_sessions where session_id = 'legacy-session'")).rows,
            [{ total: 0 }],
        );
        assert.deepEqual(
            (await db.query("select session_started_at <= now() as clamped from public.server_presence where server_id = 'future-server'")).rows,
            [{ clamped: true }],
        );
        assert.equal(
            ((await db.query("select public.prune_server_presence() as deleted")).rows[0] as { deleted?: number } | undefined)?.deleted,
            2,
        );
        assert.deepEqual(
            (await db.query("select count(*)::integer as total from public.server_presence where server_id = 'expired-server'")).rows,
            [{ total: 0 }],
        );
        assert.deepEqual(
            (await db.query("select count(*)::integer as total from public.server_telemetry_sessions where session_id = 'expired-session'")).rows,
            [{ total: 0 }],
        );
        assert.deepEqual(
            (await db.query("select * from public.get_network_stats()")).rows,
            [{ server_count: 4, player_count: 28 }],
        );
        assert.deepEqual(
            (await db.query(
                "select indexname from pg_indexes where schemaname = 'public' and tablename = 'server_presence'",
            )).rows,
            [
                { indexname: "server_presence_pkey" },
                { indexname: "server_presence_last_seen_at_idx" },
            ],
        );
    } finally {
        await db.close();
    }
});

// PGlite cannot model two concurrent transactions. Use a private socket-only cluster on Linux.
test("presence replay lets a concurrent legacy heartbeat commit", async (t) => {
    const bin = process.env.PG_BINDIR ?? spawnSync("pg_config", ["--bindir"], { encoding: "utf8" }).stdout?.trim();
    if (process.platform !== "linux" || process.getuid?.() === 0 || !bin || !existsSync(join(bin, "initdb"))) {
        return t.skip("Requires a non-root Linux user and PostgreSQL server tools");
    }
    const dir = await mkdtemp("/tmp/presence-replay-");
    const data = join(dir, "data");
    const control = (...args: string[]) => execFileSync(join(bin, "pg_ctl"), ["-D", data, "-w", ...args]);
    const connect = () => new pg.Client({ host: dir, port: 5432, user: "postgres", database: "postgres", ssl: false });
    const writer = connect(), replay = connect();
    let started = false;
    try {
        execFileSync(join(bin, "initdb"), ["-D", data, "-U", "postgres", "-A", "trust", "--no-sync", "--no-locale"]);
        control("-l", join(dir, "log"), "-o", `-k ${dir} -c listen_addresses='' -c deadlock_timeout=100ms`, "start");
        started = true;
        await writer.connect();
        await replay.connect();
        const migration = await migrationSql();
        await writer.query(legacySchema);
        await writer.query(migration);
        const { rows: [session] } = await replay.query("select pg_backend_pid() as pid");
        await writer.query("begin; lock table public.server_statistics in row exclusive mode");
        const applying = replay.query(migration).then(() => null, (error: Error) => error);
        // Wait for the replay to queue behind this writer before its trigger touches presence.
        const deadline = Date.now() + 4_000;
        while (!(await writer.query("select pg_backend_pid() = any(pg_blocking_pids($1)) as blocked", [session.pid])).rows[0].blocked) {
            assert.ok(Date.now() < deadline, "replay never requested the legacy table lock");
            await delay(5);
        }
        await writer.query(`
            update public.server_statistics set updated_at = now(), player_count = 7 where session_id = 'old-session';
            commit;
        `);
        assert.equal(await applying, null);
        assert.deepEqual((await writer.query("select player_count from public.server_presence")).rows, [{ player_count: 7 }]);
    } finally {
        await Promise.all([writer.end(), replay.end()]);
        if (started) control("-m", "immediate", "stop");
        await rm(dir, { recursive: true, force: true });
    }
});
