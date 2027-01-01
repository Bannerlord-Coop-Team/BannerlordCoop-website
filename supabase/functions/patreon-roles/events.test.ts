import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { BOOSTY_ADAPTER_STAND_IN } from "../../../tests/boosty-adapter-stand-in.ts";
import { sqlLossBreaker } from "../../../tests/loss-breaker-database.ts";
import { readFile } from "node:fs/promises";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { staticCreatorToken } from "../_shared/patreon-creator-token.ts";
import { createPatreonRoleHandler } from "../_shared/patreon-roles.ts";
import { PatreonAdapter } from "../_shared/nightly-v2/entitlements.ts";
import { singleConnectionDatabase } from "../nightly-gateway/test-harness.ts";

const campaign = "12345", tier = "28995946", patreonUser = "123";
const member = "11111111-1111-4111-8111-111111111111";
const otherMember = "22222222-2222-4222-8222-222222222222";
const user = "33333333-3333-4333-8333-333333333333";
const endpoint = "https://abcdefghijklmnopqrst.supabase.co/functions/v1/patreon-roles";
const syncSecret = "fixture-scheduler-secret", webhookSecret = "fixture-webhook-secret";
type Lease = { token: string; jobs: { memberId: string; generation: number }[]; scanGeneration: number; scanDue: boolean; cursor: string };
let db: PGlite;

async function installRoleSchema() {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
        create schema auth;
        create table auth.users(id uuid primary key,email_confirmed_at timestamptz,
            deleted_at timestamptz,banned_until timestamptz,raw_app_meta_data jsonb default '{}',updated_at timestamptz default now());
        create schema vault;
        create table vault.decrypted_secrets(name text,decrypted_secret text);
        create schema net;
        create table net.requests(id bigint generated always as identity primary key,url text,headers jsonb,body jsonb,timeout_ms integer);
        create function net.http_post(url text,body jsonb default '{}',params jsonb default '{}',headers jsonb default '{}',timeout_milliseconds integer default 2000)
        returns bigint language sql as $$
            insert into net.requests(url,headers,body,timeout_ms) values(url,headers,body,timeout_milliseconds) returning id;
        $$;`);
    for (const name of ["20260907212654_create_patreon_links", "20260907220000_patreon_website_roles", "202609080002_membership_onboarding", "202609080003_membership_role_locking", "20260908030000_patreon_event_reconciliation", "20260910200000_membership_receipt_claims", "20260919010000_actionable_patreon_retries", "202609220001_patreon_allocation_webhooks", "202609280006_membership_paid_access_end", "202610020001_membership_allocation_usd20"]) {
        await db.exec(await readFile(new URL(`../../migrations/${name}.sql`, import.meta.url), "utf8"));
    }
    // This suite does not install the Boosty adapter; tests/boosty-membership.test.ts covers the real one.
    await db.exec(BOOSTY_ADAPTER_STAND_IN);
    for (const name of ["20261123000000_membership_price_and_loss_breaker", "20261207002000_patreon_role_failure_reasons"]) {
        await db.exec(await readFile(new URL(`../../migrations/${name}.sql`, import.meta.url), "utf8"));
    }
    await db.exec(`create schema control_plane;
        create table control_plane.managed_servers (
            server_id text primary key, owner_discord_user_id text not null, soft_deleted_at text
        );
        create table control_plane.hosting_subscription_grace (
            server_id text primary key, owner_id text not null, account_id text not null, provider text not null,
            campaign_id text not null, patreon_user_id text not null, link_generation text not null, due_at text
        );
        create index hosting_subscription_grace_due on control_plane.hosting_subscription_grace(due_at, server_id);`);
    const graceMigration = await readFile(new URL("../../migrations/20261209150000_patreon_grace_deadline_refresh.sql", import.meta.url), "utf8");
    await db.exec(graceMigration);
    await db.exec(graceMigration);
}

async function applyFencedCheckMigration() {
    const sql = await readFile(new URL("../../migrations/20261209170000_patreon_grace_fenced_check_start.sql", import.meta.url), "utf8");
    await db.exec(sql);
}

async function installBeforeKnownChecks() {
    await installRoleSchema();
    await applyFencedCheckMigration();
    await applyFencedCheckMigration();
    const diagnostics = await readFile(new URL("../../migrations/20261228030000_patreon_check_reasons.sql", import.meta.url), "utf8");
    await db.exec(diagnostics);
    await db.exec(diagnostics);
    const schedule = await readFile(new URL("../../migrations/20261228060000_patreon_recheck_schedule.sql", import.meta.url), "utf8");
    await db.exec(schedule);
    await db.exec(schedule);
}

before(async () => {
    db = new PGlite();
    await installBeforeKnownChecks();
    const knownChecks = await readFile(new URL("../../migrations/20261228130000_patreon_known_checks.sql", import.meta.url), "utf8");
    await db.exec(knownChecks);
    await db.exec(knownChecks);
});
after(async () => { await db?.close(); });
beforeEach(resetRoleFixtures);

async function resetRoleFixtures() {
    await db.exec("reset role; truncate public.membership_heads,public.membership_outbox,public.membership_loss_observations,patreon_roles.audit,patreon_roles.grants,patreon_roles.memberships,patreon_roles.sync_state,auth.users,control_plane.hosting_subscription_grace,control_plane.managed_servers,net.requests,vault.decrypted_secrets cascade");
    await db.query("insert into vault.decrypted_secrets values ('patreon_roles_function_url',$1),('patreon_roles_sync_secret',$2)", [endpoint, syncSecret]);
    await db.query("insert into patreon_roles.sync_state(campaign_id,tier_id,scan_due) values($1,$2,now()+interval '6 hours')", [campaign, tier]);
    await db.query("insert into auth.users(id,email_confirmed_at,raw_app_meta_data) values($1,now(),'{\"role\":\"User\"}')", [user]);
}

async function rpc(operation: string, input: Record<string, unknown> = {}) {
    return (await db.query<{ result: unknown }>("select public.patreon_role_sync($1,$2,$3,$4::jsonb) as result",
        [campaign, tier, operation, JSON.stringify(input)])).rows[0].result;
}
async function enable() { await db.exec("update patreon_roles.sync_state set dispatch_enabled=true"); }
async function dispatch() { return (await db.query<{ id: number | null }>("select patreon_roles.dispatch() as id")).rows[0].id; }
async function requests() { return (await db.query<{ url: string; body: object; headers: Record<string, string>; timeout_ms: number }>("select url,body,headers,timeout_ms from net.requests order by id")).rows; }
async function link(identity = patreonUser) {
    await db.query("insert into public.patreon_accounts(user_id,patreon_user_id) values($1,$2) on conflict(user_id) do update set patreon_user_id=excluded.patreon_user_id", [user, identity]);
}
async function known(id = member, identity = patreonUser) {
    await db.query("insert into patreon_roles.memberships(member_id,patreon_user_id,due_at) values($1,$2,'infinity')", [id, identity]);
}
async function role() { return (await db.query<{ role: string }>("select raw_app_meta_data->>'role' as role from auth.users where id=$1", [user])).rows[0].role; }
function snapshot(id = member, identity = patreonUser, eligible = true) {
    return { data: { type: "member", id,
        attributes: { is_free_trial: false, is_gifted: false, last_charge_status: "Paid" },
        relationships: { campaign: { data: { type: "campaign", id: campaign } }, user: { data: { type: "user", id: identity } },
            currently_entitled_tiers: { data: eligible ? [{ type: "tier", id: tier }] : [] } },
    } };
}
function handler(fetchImplementation: typeof fetch = async () => Response.json(snapshot())) {
    return createPatreonRoleHandler({ campaignId: campaign, tierId: tier, creatorToken: staticCreatorToken("fixture-creator-token"), syncSecret, webhookSecret, rpc, fetchImplementation });
}
async function runWorker(worker = handler()) {
    return worker(new Request(endpoint, { method: "POST", headers: { "x-patreon-sync-key": syncSecret } }));
}

test("check reason validation runs in a later migration after the exclusive lock is released", async () => {
    const validated = async () => (await db.query<{ convalidated: boolean }>(`select convalidated from pg_constraint
        where conrelid='patreon_roles.memberships'::regclass and conname='memberships_last_error_check'`)).rows[0].convalidated;
    assert.equal(await validated(), false);
    await assert.rejects(db.query("insert into patreon_roles.memberships(member_id,last_error) values ($1,'unknown_detail')", [member]),
        /memberships_last_error_check/u);
    const validate = await readFile(new URL("../../migrations/20261228030100_validate_patreon_check_reasons.sql", import.meta.url), "utf8");
    await db.exec(validate);
    await db.exec(validate);
    assert.equal(await validated(), true);
});

test("link commit wakes the authenticated worker and grants without a cron tick", async () => {
    await known(); await enable();
    await db.exec("set role service_role"); await link(); await db.exec("reset role");
    assert.equal(await role(), "User");
    assert.deepEqual(await requests(), [{ url: endpoint, body: {}, headers: { "Content-Type": "application/json", "X-Patreon-Sync-Key": syncSecret }, timeout_ms: 60000 }]);
    assert.equal((await runWorker()).status, 200);
    assert.equal(await role(), "Standard Server");
    assert.equal((await requests()).length, 1);
    assert.equal(await dispatch(), null);
    assert.equal((await db.query<{ six_hours: boolean }>("select due_at between now()+interval '359 minutes' and now()+interval '361 minutes' as six_hours from patreon_roles.memberships")).rows[0].six_hours, true);
});

const graceTime = (offset: string) => `to_char(now() at time zone 'UTC' + interval '${offset}', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
async function scheduleGrace(fenced = true) {
    const serverId = "55555555-5555-4555-8555-555555555555";
    await db.query(`insert into public.membership_heads(account_id,patreon_user_id,link_generation,revision,link_state,evidence)
        values ($1,$2,1,1,'linked',jsonb_build_object(
            'memberId', $3::text, 'campaignId', $4::text, 'verifiedAt', ${graceTime("-2 hours")}, 'verification', 'nonqualifying'))`,
        [user, patreonUser, member, campaign]);
    await db.query(`update patreon_roles.memberships set observed_at=now()-interval '2 hours',
        due_at=now()+interval '4 hours' where member_id=$1`, [member]);
    if (fenced) await db.query("update patreon_roles.memberships set last_check_started_at=observed_at where member_id=$1", [member]);
    await db.query("insert into control_plane.managed_servers values ($1, $2, null)", [serverId, user]);
    await db.query(`insert into control_plane.hosting_subscription_grace
        select $1, account_id::text, account_id::text, 'patreon', $3, patreon_user_id, link_generation::text, ${graceTime("1 hour")}
        from public.membership_heads where account_id = $2`, [serverId, user, campaign]);
}

test("a due hosting grace wakes the idle Patreon dispatcher without routine work", async () => {
    await known(); await link(); await runWorker();
    await scheduleGrace();
    await db.exec("update patreon_roles.sync_state set scan_due = now() + interval '6 hours'");
    await enable();
    assert.equal(await dispatch(), null);
    await db.exec(`update control_plane.hosting_subscription_grace set due_at = ${graceTime("-1 second")}`);
    assert.ok(await dispatch());
    assert.equal(await dispatch(), null);
    assert.deepEqual(await requests(), [{ url: endpoint, body: {}, headers: { "Content-Type": "application/json", "X-Patreon-Sync-Key": syncSecret }, timeout_ms: 60000 }]);
    assert.deepEqual((await rpc("acquire") as Lease).jobs.map(job => job.memberId), [member]);
});

const backlogMember = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}`;
async function seedGraceBacklog(total: number, deleted = 0, banned = 0) {
    await db.query(`with fixtures as (
        select n, ('aaaaaaaa-aaaa-4aaa-8aaa-' || lpad(n::text, 12, '0'))::uuid as member_id,
            ('bbbbbbbb-bbbb-4bbb-8bbb-' || lpad(n::text, 12, '0'))::uuid as account_id
        from generate_series(1, $1::integer) n
    ), accounts as (
        insert into auth.users(id,email_confirmed_at,banned_until)
        select account_id,now(),case when n<=$3::integer then now()+interval '1 day' end from fixtures
    ), heads as (
        insert into public.membership_heads(account_id,patreon_user_id,link_generation,revision,link_state,evidence)
        select account_id,n::text,1,1,'linked',
            jsonb_build_object('memberId',member_id,'campaignId','${campaign}','verifiedAt',${graceTime("-3 hours")})
        from fixtures
    ), members as (
        insert into patreon_roles.memberships(member_id,patreon_user_id,observed_at,due_at)
        select member_id,n::text,now()-interval '2 hours'-n*interval '1 minute',
            now()+interval '4 hours'-n*interval '1 minute' from fixtures
    ), servers as (
        insert into control_plane.managed_servers
        select account_id::text,account_id::text,case when n<=$2::integer then ${graceTime("-1 hour")} end from fixtures
    )
    insert into control_plane.hosting_subscription_grace
    select account_id::text,account_id::text,account_id::text,'patreon','${campaign}',n::text,'1',
        to_char(now() at time zone 'UTC' - interval '2 hours' + n*interval '1 minute', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    from fixtures`, [total, deleted, banned]);
}

test("the oldest grace gets into a full batch even after pages of ineligible rows", async () => {
    await seedGraceBacklog(65, 42);
    const lease = await rpc("acquire") as Lease;
    const expected = Array.from({ length: 20 }, (_, index) => backlogMember(43 + index));
    assert.deepEqual(lease.jobs.map(job => job.memberId), expected);
});

test("the Patreon worker refreshes overdue hosting funding ahead of routine jobs and respects its retry window", async () => {
    await known(); await link(); await runWorker();
    await rpc("queue", { memberId: otherMember });
    await scheduleGrace();

    const beforeDeadline = await rpc("acquire") as Lease;
    assert.deepEqual(beforeDeadline.jobs.map(job => job.memberId), [otherMember]);
    await rpc("release", { token: beforeDeadline.token });
    await rpc("queue", { memberId: otherMember });
    await db.exec(`update control_plane.hosting_subscription_grace set due_at = ${graceTime("-1 hour")}`);

    const atDeadline = await rpc("acquire") as Lease;
    assert.deepEqual(atDeadline.jobs.map(job => job.memberId), [member, otherMember]);
    await rpc("failed", { token: atDeadline.token, ...atDeadline.jobs[0] });
    await rpc("release", { token: atDeadline.token });
    const beforeRetry = await rpc("acquire") as Lease;
    assert.deepEqual(beforeRetry.jobs, []);
    await rpc("release", { token: beforeRetry.token });

    await db.query("update patreon_roles.memberships set due_at = now() where member_id = $1", [member]);
    const retry = await rpc("acquire") as Lease;
    assert.deepEqual(retry.jobs.map(job => job.memberId), [member]);
    await rpc("complete", { token: retry.token, ...retry.jobs[0], userId: "123", eligible: false });
    await rpc("release", { token: retry.token });
    await db.query(`update public.membership_heads
        set evidence = evidence || jsonb_build_object('verifiedAt', ${graceTime("0 seconds")}) where account_id = $1`, [user]);
    assert.deepEqual((await rpc("acquire") as Lease).jobs, []);
});

test("signed membership changes wake reconciliation and revoke using current API evidence", async () => {
    await known(); await enable(); await link(); await runWorker();
    const body = JSON.stringify(snapshot(member, patreonUser, false));
    const worker = handler(async () => Response.json(snapshot(member, patreonUser, false)));
    const event = () => worker(new Request(endpoint, { method: "POST", body, headers: {
        "x-patreon-event": "members:pledge:delete", "x-patreon-signature": createHmac("md5", webhookSecret).update(body).digest("hex"),
    } }));
    await event(); await event();
    assert.equal((await requests()).length, 2);
    assert.equal(await role(), "Standard Server");
    await runWorker(worker);
    assert.equal(await role(), "User");
});

test("transaction rollback removes the link, durable work and HTTP enqueue together", async () => {
    await known(); await enable();
    await db.exec("begin"); await link(); assert.equal((await requests()).length, 1); await db.exec("rollback");
    assert.equal((await requests()).length, 0);
    assert.equal((await db.query("select * from public.patreon_accounts")).rows.length, 0);
    assert.equal(await dispatch(), null);
});

test("idle recovery and disabled dispatch issue no external requests", async () => {
    await known(); await rpc("queue", { memberId: member });
    assert.equal((await requests()).length, 0);
    await db.exec("update patreon_roles.memberships set due_at='infinity'"); await enable();
    for (let i = 0; i < 4; i++) assert.equal(await dispatch(), null);
    assert.equal((await requests()).length, 0);
});

test("duplicate events coalesce and a lost HTTP wakeup becomes recoverable", async () => {
    await known(); await enable();
    await rpc("queue", { memberId: member }); await rpc("queue", { memberId: member });
    assert.equal((await requests()).length, 1);
    assert.equal(await dispatch(), null);
    await db.exec("update patreon_roles.sync_state set dispatch_until=now()-interval '1 second'");
    assert.ok(await dispatch()); assert.equal((await requests()).length, 2);
});

test("an event during a worker lease is not lost and release wakes the next worker", async () => {
    await known(); await enable(); await rpc("queue", { memberId: member });
    const lease = await rpc("acquire") as Lease;
    await rpc("queue", { memberId: member });
    assert.equal((await requests()).length, 1);
    assert.deepEqual(await rpc("complete", { token: lease.token, ...lease.jobs[0], userId: patreonUser, eligible: true }), { stale: true });
    await rpc("release", { token: lease.token });
    assert.equal((await requests()).length, 2);
});

test("expired worker lease and deferred failed jobs can recover without an event", async () => {
    await known(); await enable(); await rpc("queue", { memberId: member });
    const lease = await rpc("acquire") as Lease;
    await rpc("failed", { token: lease.token, ...lease.jobs[0] });
    await rpc("release", { token: lease.token });
    assert.equal((await requests()).length, 1);
    await db.exec("update patreon_roles.sync_state set dispatch_enabled=false");
    await db.exec("update patreon_roles.memberships set due_at=now()-interval '1 second'");
    await enable(); assert.ok(await dispatch());
    const next = await rpc("acquire") as Lease;
    assert.ok(next.token);
    await db.exec("update patreon_roles.sync_state set worker_until=now()-interval '1 second'");
    await db.exec("update patreon_roles.memberships set due_at=now()");
    assert.equal((await requests()).length, 3);
});

test("a fresh linked account is first even with more than a batch of older work", async () => {
    for (let i = 0; i < 25; i++) {
        await db.query("insert into patreon_roles.memberships(member_id,due_at) values($1,now()-interval '1 hour')", [`aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, "0")}`]);
    }
    await known(); await enable(); await link();
    const lease = await rpc("acquire") as Lease;
    assert.equal(lease.jobs.length, 20); assert.equal(lease.jobs[0].memberId, member);
});

test("three worker starts per rolling minute bound chained reads and leave work durable", async () => {
    await known(); await enable();
    for (let i = 0; i < 3; i++) {
        await rpc("queue", { memberId: member });
        const lease = await rpc("acquire") as Lease; assert.ok(lease);
        await rpc("release", { token: lease.token });
    }
    await rpc("queue", { memberId: member });
    assert.equal(await rpc("acquire"), null); assert.equal(await dispatch(), null);
    assert.equal((await requests()).length, 3);
    await db.exec("update patreon_roles.sync_state set recent_runs=array[now()-interval '61 seconds',now()-interval '30 seconds',now()-interval '10 seconds']");
    assert.ok(await dispatch()); assert.ok(await rpc("acquire"));
    assert.equal(await rpc("acquire"), null);
});

test("missing or unsafe Vault configuration never rolls back a successful account link", async () => {
    for (const value of ["https://attacker.example/collect", "http://abcdefghijklmnopqrst.supabase.co/functions/v1/patreon-roles", endpoint + "?redirect=evil", null]) {
        await db.query("update vault.decrypted_secrets set decrypted_secret=$1 where name='patreon_roles_function_url'", [value]);
        await known(); await enable(); await link();
        assert.equal((await requests()).length, 0);
        assert.equal((await db.query<{ dispatch_error: string }>("select dispatch_error from patreon_roles.sync_state")).rows[0].dispatch_error, "dispatch_unavailable");
        await db.exec("delete from public.patreon_accounts; delete from patreon_roles.memberships");
    }
    await db.query("update vault.decrypted_secrets set decrypted_secret=$1 where name='patreon_roles_function_url'", [endpoint]);
    await known(); await link();
    assert.equal((await requests()).length, 1);
});

test("browser roles cannot dispatch, read credentials or enable event delivery", async () => {
    for (const name of ["anon", "authenticated", "service_role"]) {
        await db.exec(`set role ${name}`);
        await assert.rejects(() => dispatch());
        await assert.rejects(() => db.exec("update patreon_roles.sync_state set dispatch_enabled=true"));
        await assert.rejects(() => db.exec("select * from vault.decrypted_secrets"));
        await db.exec("reset role");
    }
});

test("unknown links restart a fenced scan, map identities and check only linked members", async () => {
    await db.exec("update patreon_roles.sync_state set cursor='old-page',scan_pages=2");
    await enable(); await link();
    let lease = await rpc("acquire") as Lease;
    assert.equal(lease.cursor, ""); assert.equal(lease.scanDue, true);
    const members = [{ memberId: member, userId: patreonUser }, { memberId: otherMember, userId: "999" }];
    await rpc("discovered", { token: lease.token, scanGeneration: lease.scanGeneration, memberIds: members.map(m => m.memberId), members, cursor: "" });
    await rpc("release", { token: lease.token });
    assert.equal((await requests()).length, 2);
    lease = await rpc("acquire") as Lease;
    assert.deepEqual(lease.jobs.map(m => m.memberId), [member]);
    await rpc("complete", { token: lease.token, ...lease.jobs[0], userId: patreonUser, eligible: true });
    await rpc("release", { token: lease.token });
    assert.equal(await role(), "Standard Server");
});

test("discovery mappings cannot overwrite identity, accept duplicates or discard queued events", async () => {
    await known(); await rpc("queue", { memberId: member });
    const lease = await rpc("acquire") as Lease;
    const input = { token: lease.token, scanGeneration: lease.scanGeneration, memberIds: [member], members: [{ memberId: member, userId: "999" }], cursor: "" };
    await assert.rejects(() => rpc("discovered", input));
    await assert.rejects(() => rpc("discovered", { ...input, members: [] }));
    await assert.rejects(() => rpc("discovered", { ...input, memberIds: [member, member], members: [input.members[0], input.members[0]] }));
    await rpc("queue", { memberId: member });
    await rpc("discovered", { ...input, members: [{ memberId: member, userId: patreonUser }] });
    await rpc("release", { token: lease.token });
    assert.deepEqual((await rpc("acquire") as Lease).jobs.map(m => m.memberId), [member]);
});

test("unlinked members stop periodic reads while linked ineligible members retain recovery checks", async () => {
    await known(); await rpc("queue", { memberId: member }); await runWorker();
    assert.equal((await db.query<{ infinite: boolean }>("select due_at='infinity'::timestamptz as infinite from patreon_roles.memberships")).rows[0].infinite, true);
    await link(); await runWorker(handler(async () => Response.json(snapshot(member, patreonUser, false))));
    assert.equal((await db.query<{ finite: boolean }>("select isfinite(due_at) as finite from patreon_roles.memberships")).rows[0].finite, true);
    assert.equal(await role(), "User");
});

test("upgrade preserves live grants, pending work and successful periodic deadlines", async () => {
    const upgrade = new PGlite();
    try {
        await upgrade.exec(`create role anon; create role authenticated; create role service_role bypassrls;
            create schema auth; create table auth.users(id uuid primary key,email_confirmed_at timestamptz,
                deleted_at timestamptz,banned_until timestamptz,raw_app_meta_data jsonb default '{}',updated_at timestamptz default now());`);
        for (const name of ["20260907212654_create_patreon_links", "20260907220000_patreon_website_roles"]) {
            await upgrade.exec(await readFile(new URL(`../../migrations/${name}.sql`, import.meta.url), "utf8"));
        }
        await upgrade.query("insert into auth.users(id,email_confirmed_at,raw_app_meta_data) values($1,now(),'{\"role\":\"User\"}')", [user]);
        await upgrade.query("insert into public.patreon_accounts(user_id,patreon_user_id) values($1,$2)", [user, patreonUser]);
        const call = async (operation: string, input: object = {}) => (await upgrade.query<{ result: unknown }>(
            "select public.patreon_role_sync($1,$2,$3,$4::jsonb) as result", [campaign, tier, operation, JSON.stringify(input)],
        )).rows[0].result;
        await call("queue", { memberId: member });
        const lease = await call("acquire") as Lease;
        await call("complete", { token: lease.token, ...lease.jobs[0], userId: patreonUser, eligible: true });
        await call("release", { token: lease.token });
        await call("queue", { memberId: otherMember });
        const before = await upgrade.query("select raw_app_meta_data from auth.users");
        const deadlines = await upgrade.query("select member_id,due_at::text from patreon_roles.memberships order by member_id");
        for (const migration of ["202609080002_membership_onboarding", "202609080003_membership_role_locking", "20260908030000_patreon_event_reconciliation"]) {
                await upgrade.exec(await readFile(new URL(`../../migrations/${migration}.sql`, import.meta.url), "utf8"));
            }
        assert.deepEqual((await upgrade.query("select raw_app_meta_data from auth.users")).rows, before.rows);
        assert.equal((await upgrade.query("select * from patreon_roles.grants")).rows.length, 1);
        assert.equal((await upgrade.query("select * from patreon_roles.audit where action='granted'")).rows.length, 1);
        assert.equal((await upgrade.query<{ due: boolean }>("select due_at<=now() as due from patreon_roles.memberships where member_id=$1", [otherMember])).rows[0].due, true);
        assert.deepEqual((await upgrade.query("select member_id,due_at::text from patreon_roles.memberships order by member_id")).rows, deadlines.rows);
    } finally { await upgrade.close(); }
});

for (const scenario of ["linked event", "unlinked event", "active claim", "abandoned claim", "new link"] as const) {
    test(`upgrade preserves an aged observation's ${scenario} until reconciliation succeeds`, async () => {
        const upgrade = new PGlite();
        try {
            await upgrade.exec(`create role anon; create role authenticated; create role service_role bypassrls;
                create schema auth; create table auth.users(id uuid primary key,email_confirmed_at timestamptz,
                    deleted_at timestamptz,banned_until timestamptz,raw_app_meta_data jsonb default '{}',updated_at timestamptz default now());`);
            for (const name of ["20260907212654_create_patreon_links", "20260907220000_patreon_website_roles"]) {
                await upgrade.exec(await readFile(new URL(`../../migrations/${name}.sql`, import.meta.url), "utf8"));
            }
            const call = async (operation: string, input: object = {}) => (await upgrade.query<{ result: unknown }>(
                "select public.patreon_role_sync($1,$2,$3,$4::jsonb) as result", [campaign, tier, operation, JSON.stringify(input)],
            )).rows[0].result;
            const addLink = () => upgrade.query("insert into public.patreon_accounts(user_id,patreon_user_id) values($1,$2)", [user, patreonUser]);
            await upgrade.query("insert into auth.users(id,email_confirmed_at,raw_app_meta_data) values($1,now(),'{\"role\":\"User\"}')", [user]);
            if (scenario !== "unlinked event" && scenario !== "new link") await addLink();
            await call("queue", { memberId: member });
            const original = await call("acquire") as Lease;
            await call("complete", { token: original.token, ...original.jobs[0], userId: patreonUser, eligible: true });
            await call("release", { token: original.token });
            // Model twelve minutes elapsing after the successful observation
            // without sleeping, retaining its fifteen-minute periodic deadline.
            await upgrade.exec("update patreon_roles.memberships set observed_at=now()-interval '12 minutes',due_at=now()+interval '3 minutes'");
            if (scenario === "new link") await addLink();
            else await call("queue", { memberId: member });
            let pending: Lease | undefined;
            if (scenario === "active claim" || scenario === "abandoned claim") {
                pending = await call("acquire") as Lease;
                assert.equal(pending.jobs[0].memberId, member);
                if (scenario === "abandoned claim") {
                    // Simulate six more minutes passing after the worker claims
                    // the event and disappears, beyond both lease and retry time.
                    await upgrade.exec(`update patreon_roles.memberships set observed_at=observed_at-interval '6 minutes',due_at=now()-interval '1 minute';
                        update patreon_roles.sync_state set worker_until=now()-interval '4 minutes';`);
                }
            }
            const membershipState = () => upgrade.query(`select member_id,generation,due_at::text,observed_at::text,
                patreon_user_id,website_user_id,eligible,last_error from patreon_roles.memberships`);
            const workerState = () => upgrade.query("select worker_token,worker_until::text,scan_due::text,scan_generation from patreon_roles.sync_state");
            const beforeMember = await membershipState(), beforeWorker = await workerState();
            // Every case matches the removed heuristic, including a previously
            // observed unlinked member and a link created before deployment.
            assert.equal((await upgrade.query<{ aged: boolean }>(
                "select observed_at is not null and due_at>observed_at+interval '10 minutes' as aged from patreon_roles.memberships",
            )).rows[0].aged, true);
            for (const migration of ["202609080002_membership_onboarding", "202609080003_membership_role_locking", "20260908030000_patreon_event_reconciliation"]) {
                await upgrade.exec(await readFile(new URL(`../../migrations/${migration}.sql`, import.meta.url), "utf8"));
            }
            assert.deepEqual((await membershipState()).rows, beforeMember.rows);
            assert.deepEqual((await workerState()).rows, beforeWorker.rows);
            let next: Lease;
            if (scenario === "active claim") {
                assert.equal(await call("acquire"), null);
                next = pending!;
            } else {
                next = await call("acquire") as Lease;
                if (pending) assert.notEqual(next.token, pending.token);
            }
            assert.equal(next.jobs[0].memberId, member);
            assert.deepEqual(await call("complete", {
                token: next.token, ...next.jobs[0], userId: patreonUser, eligible: scenario === "new link",
            }), { applied: true });
            await call("release", { token: next.token });
            const scheduled = (await upgrade.query<{ six_hours: boolean; infinite: boolean }>(`select
                due_at between now()+interval '359 minutes' and now()+interval '361 minutes' as six_hours,
                due_at='infinity'::timestamptz as infinite from patreon_roles.memberships`)).rows[0];
            assert.deepEqual(scheduled, { six_hours: scenario !== "unlinked event", infinite: scenario === "unlinked event" });
            assert.equal((await upgrade.query<{ role: string }>("select raw_app_meta_data->>'role' as role from auth.users")).rows[0].role,
                scenario === "new link" ? "Standard Server" : "User");
        } finally { await upgrade.close(); }
    });
}

const allocationPolicy = { campaignId: campaign, qualifyingTierIds: [tier], currency: "USD" as const, minimumCents: 5000 as const, policyVersion: "patreon-paid-usd50-v1" as const };
function allocationSnapshot(amount = 5000, id = member, identity = patreonUser) {
    const data = snapshot(id, identity);
    return { data: { ...data.data, attributes: { ...data.data.attributes,
        patron_status: "active_patron", currently_entitled_amount_cents: amount, last_charge_date: "2026-09-01T00:00:00Z" } },
        included: [
            { type: "campaign", id: campaign, attributes: { currency: "USD" } },
            { type: "tier", id: tier, attributes: { amount_cents: 5000 }, relationships: { campaign: { data: { type: "campaign", id: campaign } } } },
        ],
    };
}
function allocationHandler(fetchImplementation: typeof fetch = async () => Response.json(allocationSnapshot()), roleRpc = rpc) {
    return createPatreonRoleHandler({ campaignId: campaign, tierId: tier, allocationPolicy,
        creatorToken: staticCreatorToken("fixture-creator-token"), syncSecret, webhookSecret, rpc: roleRpc, fetchImplementation, lossBreaker: sqlLossBreaker(db, "patreon") });
}
async function allocationLink() {
    await known(); await link();
    await db.query("insert into public.membership_heads(account_id,discord_user_id,patreon_user_id,link_state,link_generation,revision) values($1,'123456789012345678',$2,'linked',1,1)", [user, patreonUser]);
}
async function roleReadFailure() {
    return (await db.query<{ last_error: string | null }>("select last_error from patreon_roles.memberships where member_id=$1", [member])).rows[0].last_error;
}
async function allocationHead() {
    return (await db.query<{ revision: number; evidence: { verification: string; policyVersion: string; tierIds?: string[]; paidAccessEndedAt?: string }; link_state: string }>("select revision,evidence,link_state from public.membership_heads where account_id=$1", [user])).rows[0];
}
async function allocationEvent(worker = allocationHandler()) {
    const body = JSON.stringify(snapshot());
    assert.equal((await worker(new Request(endpoint, { method: "POST", body, headers: {
        "x-patreon-event": "members:update", "x-patreon-signature": createHmac("md5", webhookSecret).update(body).digest("hex"),
    } }))).status, 202);
}

async function acknowledgeAllocation(revision: number) {
    const claim = randomUUID();
    const { events } = (await db.query<{ result: { events: { eventId: string; accountId: string }[] } }>(
        "select public.membership_claim($1,10) as result", [claim])).rows[0].result;
    assert.equal(events.length, 1);
    const [{ eventId, accountId }] = events;
    assert.equal(accountId, user);
    const rows = (await db.query<{ revision: number }>("select revision from public.membership_outbox where event_id=$1", [eventId])).rows;
    assert.equal(Number(rows[0].revision), revision);
    const result = await db.query<{ ack: { acknowledged: boolean } }>(
        "select public.membership_ack_claim($1,$2,$3) as ack", [eventId, randomUUID(), claim]);
    assert.equal(result.rows[0].ack.acknowledged, true);
    assert.equal((await db.query("select event_id from public.membership_outbox where acknowledged_at is null")).rows.length, 0);
}

async function recordDeadlineCrossing(outcome: "complete" | "failed", fenced: boolean) {
    await known(); await link(); await runWorker(); await scheduleGrace(fenced);
    await db.query("update patreon_roles.memberships set due_at=now() where member_id=$1", [member]);
    const lease = await rpc("acquire", { allocationPolicy }) as Lease & {
        allocationVerifiedAt: string; jobs: (Lease["jobs"][number] & { allocationFence: unknown })[];
    };
    assert.equal(lease.jobs[0].memberId, member);
    await db.query(`update control_plane.hosting_subscription_grace set due_at = to_char(
        $1::timestamptz at time zone 'UTC' + interval '1 millisecond', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
    [lease.allocationVerifiedAt]);
    await db.exec("select pg_sleep(0.01)");
    if (outcome === "complete") {
        const result = await rpc("complete", { token: lease.token, ...lease.jobs[0], userId: patreonUser, eligible: true,
            allocationEvidence: { verification: "nonqualifying", campaignId: campaign, memberId: member, tierIds: [],
                verifiedAt: lease.allocationVerifiedAt, paidThroughAt: null, policyVersion: allocationPolicy.policyVersion,
                evidenceSha256: "a".repeat(64) },
        });
        assert.deepEqual(result, { applied: true });
        assert.deepEqual((await db.query(`select evidence->>'verifiedAt' as verified from public.membership_heads
            where account_id=$1`, [user])).rows, [{ verified: lease.allocationVerifiedAt }]);
    } else {
        assert.deepEqual(await rpc("failed", { token: lease.token, ...lease.jobs[0] }), { retry: true });
        await db.query("update patreon_roles.memberships set due_at=now() where member_id=$1", [member]);
    }
    await rpc("release", { token: lease.token });
}

for (const outcome of ["complete", "failed"] as const) {
    test(`a routine check that starts before the deadline and records ${outcome} afterward keeps deadline priority`, async () => {
        await recordDeadlineCrossing(outcome, true);
        await rpc("queue", { memberId: otherMember });
        const next = await rpc("acquire", { allocationPolicy }) as Lease;
        assert.deepEqual(next.jobs.map(job => job.memberId), [member, otherMember]);
    });

    test(`an upgraded deadline-crossing ${outcome} gets one priority check when its start is unknown`, async () => {
        const migrated = db;
        db = new PGlite();
        try {
            await installRoleSchema();
            await resetRoleFixtures();
            await recordDeadlineCrossing(outcome, false);
            await applyFencedCheckMigration();
            const legacyRow = await db.query(`select last_check_started_at as started,
                greatest(observed_at,last_failed_at) >= g.due_at::timestamptz as recorded_after_deadline
                from patreon_roles.memberships cross join control_plane.hosting_subscription_grace g
                where member_id=$1`, [member]);
            assert.deepEqual(legacyRow.rows, [{ started: null, recorded_after_deadline: true }]);

            await rpc("queue", { memberId: otherMember });
            const next = await rpc("acquire", { allocationPolicy }) as Lease;
            assert.deepEqual(next.jobs.map(job => job.memberId), [member, otherMember]);
            if (outcome === "complete") {
                const result = await rpc("complete", { token: next.token, ...next.jobs[0], userId: patreonUser, eligible: true });
                assert.deepEqual(result, { applied: true });
            } else {
                assert.deepEqual(await rpc("failed", { token: next.token, ...next.jobs[0] }), { retry: true });
                await db.query("update patreon_roles.memberships set due_at=now() where member_id=$1", [member]);
            }
            await rpc("release", { token: next.token });

            await rpc("queue", { memberId: otherMember });
            const after = await rpc("acquire", { allocationPolicy }) as Lease;
            assert.deepEqual(after.jobs.map(job => job.memberId), outcome === "complete" ? [otherMember] : [otherMember, member]);
        } finally {
            const legacy = db;
            db = migrated;
            await legacy.close();
        }
    });
}

for (const earlierResult of ["banned accounts", "recorded failures"] as const) {
    test(`a later paid patron gets refreshed after a full batch of ${earlierResult}`, async () => {
        await seedGraceBacklog(21, 0, earlierResult === "banned accounts" ? 20 : 0);
        await db.exec(`insert into public.patreon_accounts(user_id,patreon_user_id)
            select account_id,patreon_user_id from public.membership_heads;
            update patreon_roles.memberships set observed_at=now()-interval '3 hours',due_at=now()+interval '3 hours';`);
        const checked: string[] = [];
        const paidMember = backlogMember(21);
        const worker = allocationHandler(async input => {
            const url = new URL(String(input));
            const id = url.pathname.split("/").at(-1)!;
            assert.equal(url.origin + url.pathname, `https://www.patreon.com/api/oauth2/v2/members/${id}`);
            checked.push(id);
            if (earlierResult === "recorded failures" && id !== paidMember) return new Response(null, { status: 404 });
            return Response.json(allocationSnapshot(5000, id, String(Number(id.slice(-12)))));
        });
        const first = await runWorker(worker);
        assert.equal(first.status, 200);
        assert.deepEqual(checked.splice(0), Array.from({ length: 20 }, (_, index) => backlogMember(index + 1)));
        assert.equal((await db.query("select 1 from public.membership_heads where revision <> 1")).rows.length, 0);

        if (earlierResult === "recorded failures") {
            // Advance the durable retry time to simulate the next recovery tick after the cooldown.
            await db.exec("update patreon_roles.memberships set due_at = now() where last_error = 'member_not_found'");
        }
        await runWorker(worker);
        assert.equal(checked[0], paidMember);
        const result = await db.query<{ verification: string; notified: boolean }>(`select evidence->>'verification' as verification,
            exists (select 1 from public.membership_outbox o where o.account_id = h.account_id and o.revision = h.revision) as notified
            from public.membership_heads h where patreon_user_id = '21'`);
        assert.deepEqual(result.rows, [{ verification: "qualifying", notified: true }]);
    });
}

test("a blocked link qualifies at its next retry without another OAuth or webhook event", async () => {
    await allocationLink();
    const fixture = allocationSnapshot();
    fixture.data.attributes.last_charge_status = "Pending";
    const worker = allocationHandler(async () => Response.json(fixture));
    assert.equal((await runWorker(worker)).status, 503);
    assert.equal(await roleReadFailure(), "charge_pending");
    // Advance the retry in the fixture and supply the newly requested campaign history.
    await db.exec("update patreon_roles.memberships set due_at=now()");
    Object.assign(fixture.data.attributes, { campaign_lifetime_support_cents: 0, pledge_relationship_start: new Date(Date.now() - 60_000).toISOString() });
    assert.equal((await runWorker(worker)).status, 200);
    assert.equal(await roleReadFailure(), null);
    const head = await allocationHead();
    assert.equal(head.evidence.verification, "qualifying");
    await acknowledgeAllocation(Number(head.revision));
});

async function pendingFirstCharge() {
    await allocationLink();
    const fixture = allocationSnapshot();
    Object.assign(fixture.data.attributes, { campaign_lifetime_support_cents: 0, last_charge_status: "Pending", last_charge_date: null,
        pledge_relationship_start: new Date(Date.now() - 60_000).toISOString() });
    const worker = allocationHandler(async input => {
        const fields = new URL(String(input)).searchParams.get("fields[member]")?.split(",");
        assert.ok(fields?.includes("campaign_lifetime_support_cents"));
        assert.ok(fields?.includes("pledge_relationship_start"));
        return Response.json(fixture);
    });
    assert.equal((await runWorker(worker)).status, 200);
    const pending = await allocationHead();
    assert.equal(pending.evidence.verification, "qualifying");
    assert.equal(await role(), "User");
    await acknowledgeAllocation(Number(pending.revision));
    return { worker, fixture };
}

for (const outcome of ["Paid", "Declined", "Refunded", "Fraud", "Deleted"]) {
    test(`the scheduled first Pending charge funds hosting, then ${outcome} updates the same link`, async () => {
        const { worker, fixture } = await pendingFirstCharge();
        Object.assign(fixture.data.attributes, { last_charge_status: outcome, campaign_lifetime_support_cents: outcome === "Paid" ? 5000 : 0 });
        await allocationEvent(worker);
        assert.equal((await runWorker(worker)).status, 200);
        const next = await allocationHead();
        assert.equal(next.evidence.verification, outcome === "Paid" ? "qualifying" : "nonqualifying");
        assert.equal(typeof next.evidence.paidAccessEndedAt === "string", outcome !== "Paid");
        if (outcome !== "Paid") assert.deepEqual(next.evidence.tierIds, []);
        assert.equal(await new PatreonAdapter(singleConnectionDatabase(db)).check(user), outcome === "Paid" ? "funded" : "unfunded");
        assert.equal(await role(), outcome === "Paid" ? "Standard Server" : "User");
        await acknowledgeAllocation(Number(next.revision));
    });
}

for (const start of [60_000, 31 * 86_400_000]) {
    test(`a previously funded account keeps its acknowledged allowance on a null charge with zero history at ${start} ms`, async () => {
        await allocationLink();
        assert.equal((await runWorker(allocationHandler())).status, 200);
        const before = await allocationHead();
        assert.equal(before.evidence.verification, "qualifying");
        await acknowledgeAllocation(Number(before.revision));
        const fixture = allocationSnapshot();
        Object.assign(fixture.data.attributes, { last_charge_status: null, last_charge_date: null,
            campaign_lifetime_support_cents: 0, pledge_relationship_start: new Date(Date.now() - start).toISOString() });
        const worker = allocationHandler(async () => Response.json(fixture));
        await allocationEvent(worker);
        assert.equal((await runWorker(worker)).status, 200);
        assert.equal(await roleReadFailure(), "charge_not_reported");
        assert.deepEqual(await allocationHead(), before);
        assert.equal(await role(), "Standard Server");
        assert.equal((await db.query("select 1 from public.membership_loss_observations")).rows.length, 0);
        assert.equal((await db.query("select 1 from public.membership_outbox where acknowledged_at is null")).rows.length, 0);
    });
}

for (const timing of ["before", "during"]) {
    test(`OAuth refresh ${timing} the creator read cannot hide a declined first charge`, async () => {
        const { worker, fixture } = await pendingFirstCharge();
        fixture.data.attributes.last_charge_status = "Declined";
        await allocationEvent();
        const refresh = () => db.query("select public.membership_begin($1,'123456789012345678',$2,$3,'/servers')", [user, randomUUID(), "b".repeat(64)]);
        if (timing === "before") await refresh();
        else await runWorker(allocationHandler(async () => { await refresh(); return Response.json(fixture); }));
        const refreshed = await allocationHead();
        assert.equal(refreshed.evidence.verification, "unknown");
        await acknowledgeAllocation(Number(refreshed.revision));
        assert.equal((await runWorker(worker)).status, 200);
        const loss = await allocationHead();
        assert.equal(loss.evidence.verification, "nonqualifying");
        assert.equal(typeof loss.evidence.paidAccessEndedAt, "string");
        assert.deepEqual(loss.evidence.tierIds, []);
        await acknowledgeAllocation(Number(loss.revision));
    });
}

test("a pending renewal preserves the acknowledged allowance and role on retry", async () => {
    await allocationLink();
    assert.equal((await runWorker(allocationHandler())).status, 200);
    const before = await allocationHead();
    await acknowledgeAllocation(Number(before.revision));
    const fixture = allocationSnapshot();
    Object.assign(fixture.data.attributes, { last_charge_status: "Pending", campaign_lifetime_support_cents: 5000 });
    await allocationEvent();
    assert.equal((await runWorker(allocationHandler(async () => Response.json(fixture)))).status, 503);
    assert.equal(await roleReadFailure(), "charge_pending");
    assert.deepEqual(await allocationHead(), before);
    assert.equal(await role(), "Standard Server");
});

for (const [status, expected] of [["Pending", "charge_pending"], [null, "charge_missing"], ["untrusted-provider-text", "charge_other"]] as const) {
    test(`an unsettled entitled role records only ${expected} and retries without changing funding`, async () => {
        await allocationLink();
        const before = await allocationHead();
        const fixture = allocationSnapshot();
        Object.assign(fixture.data.attributes, { last_charge_status: status });
        const worker = allocationHandler(async () => Response.json(fixture));
        assert.equal((await runWorker(worker)).status, 503);
        assert.equal(await roleReadFailure(), expected);
        assert.deepEqual(await allocationHead(), before);
        assert.equal(await role(), "User");
        await allocationEvent();
        assert.equal((await runWorker(allocationHandler())).status, 200);
        assert.equal(await roleReadFailure(), null);
        assert.equal((await allocationHead()).evidence.verification, "qualifying");
    });
}

// Columns are null, valid, future and malformed dates. Both tiers qualify by price.
// Role checks can require a retry before allocation review, but the diagnostic should agree.
const chargeDates = [null, "2026-09-01T00:00:00Z", "2099-01-01T00:00:00Z", "malformed"] as const;
const paid = ["qualifying", "qualifying", "review_required", "retry"] as const;
const unpaid = ["nonqualifying", "nonqualifying", "nonqualifying", "nonqualifying"] as const;
const unsettled = ["retry", "review_required", "review_required", "retry"] as const;
const retry = ["retry", "retry", "retry", "retry"] as const;
const noError = [null, null, null, null] as const;
const otherCharge = ["charge_other", "charge_other", "future_charge", "charge_date_invalid"] as const;
for (const [status, reasons, roleResults, otherResults] of [
    [null, ["charge_not_reported", "charge_missing", "future_charge", "charge_date_invalid"], retry, unsettled],
    ["Pending", ["charge_pending", "charge_pending", "future_charge", "charge_date_invalid"], retry, unsettled],
    ["Paid", [null, null, "future_charge", "charge_date_invalid"], paid, paid],
    ["Declined", noError, unpaid, unpaid],
    ["Refunded", noError, unpaid, unpaid],
    ["Refunded by Patreon", noError, unpaid, unpaid],
    ["Fraud", noError, unpaid, unpaid],
    ["Deleted", otherCharge, unsettled, unsettled],
    ["Partially Refunded", otherCharge, retry, unsettled],
    ["Refund Pending", otherCharge, retry, unsettled],
    ["Other", otherCharge, retry, unsettled],
    ["unrecognized-status", otherCharge, retry, unsettled],
] as const) {
    for (const roleTier of [true, false]) {
        for (const [index, date] of chargeDates.entries()) {
            test(`charge matrix: ${status}, ${date}, ${roleTier ? "role" : "other"} tier`, async () => {
                await allocationLink();
                const before = await allocationHead();
                const fixture = allocationSnapshot();
                if (!roleTier) {
                    fixture.data.relationships.currently_entitled_tiers.data[0].id = "555";
                    fixture.included[1].id = "555";
                }
                Object.assign(fixture.data.attributes, { last_charge_status: status, last_charge_date: date });
                const result = (roleTier ? roleResults : otherResults)[index];
                const response = await runWorker(allocationHandler(async () => Response.json(fixture)));
                assert.equal(response.status, result === "retry" && reasons[index] !== "charge_not_reported" ? 503 : 200);
                const after = await allocationHead();
                if (result === "retry") assert.deepEqual(after, before);
                else assert.equal(after.evidence.verification, result);
                assert.equal(await roleReadFailure(), reasons[index]);
            });
        }
    }
}

test("a changed linked identity records a specific failure and keeps the old head", async () => {
    await allocationLink();
    const before = await allocationHead();
    const changed = allocationHandler(async () => Response.json(allocationSnapshot(5000, member, "456")));
    assert.equal((await runWorker(changed)).status, 503);
    assert.equal(await roleReadFailure(), "patreon_identity_changed");
    assert.deepEqual(await allocationHead(), before);
});

test("only a current job can store allowlisted detail, with a coarse fallback for older workers", async () => {
    await allocationLink();
    const lease = await rpc("acquire") as Lease;
    const job = { token: lease.token, ...lease.jobs[0], reason: "evidence_unavailable" };
    await rpc("failed", { ...job, detail: "untrusted-provider-text" });
    assert.equal(await roleReadFailure(), "evidence_unavailable");
    await rpc("queue", { memberId: member });
    assert.deepEqual(await rpc("failed", { ...job, detail: "charge_pending" }), { stale: true });
    assert.equal(await roleReadFailure(), "evidence_unavailable");
    await rpc("release", { token: lease.token });
});

for (const [expected, response] of [
    ["rate_limited", () => new Response(null, { status: 429 })],
    ["upstream_unavailable", () => { throw new Error("untrusted-provider-text"); }],
    ["incomplete_page", () => Response.json({ ...allocationSnapshot(), links: { next: "untrusted" } })],
    ["member_mismatch", () => Response.json(allocationSnapshot(5000, otherMember))],
    ["invalid_tiers", () => {
        const fixture = allocationSnapshot();
        Reflect.deleteProperty(fixture.data.relationships, "currently_entitled_tiers");
        return Response.json(fixture);
    }],
] as const) {
    test(`a failed read records ${expected} and leaves the head unchanged`, async () => {
        await allocationLink();
        const before = await allocationHead();
        assert.equal((await runWorker(allocationHandler(async () => response()))).status, 503);
        assert.equal(await roleReadFailure(), expected);
        assert.deepEqual(await allocationHead(), before);
    });
}

test("a paid active Patreon read replaces acknowledged review-required evidence", async () => {
    await allocationLink();
    const former = allocationSnapshot();
    former.data.attributes.patron_status = "former_patron";
    const reviewWorker = allocationHandler(async () => Response.json(former));
    assert.equal((await runWorker(reviewWorker)).status, 200);
    const review = await allocationHead();
    assert.equal(review.evidence.verification, "review_required");
    assert.equal(await roleReadFailure(), "patron_former");
    await acknowledgeAllocation(Number(review.revision));

    const paid = allocationSnapshot();
    const billing: Record<string, unknown> = paid.data.attributes;
    billing.is_free_trial = null;
    delete billing.last_charge_date;
    delete billing.currently_entitled_amount_cents;
    const worker = allocationHandler(async () => Response.json(paid));
    await allocationEvent(worker);
    assert.equal((await runWorker(worker)).status, 200);
    const recovered = await allocationHead();
    assert.equal(recovered.evidence.verification, "qualifying");
    assert.equal(await roleReadFailure(), null);
    assert.equal(Number(recovered.revision), Number(review.revision) + 1);
    await acknowledgeAllocation(Number(recovered.revision));
});

test("an incomplete creator read preserves the acknowledged qualifying revision and outbox", async () => {
    await allocationLink();
    assert.equal((await runWorker(allocationHandler())).status, 200);
    const current = await allocationHead();
    assert.equal(current.evidence.verification, "qualifying");
    await acknowledgeAllocation(Number(current.revision));

    const incomplete = allocationSnapshot();
    delete (incomplete.data.attributes as { patron_status?: string }).patron_status;
    const retrying = allocationHandler(async () => Response.json(incomplete));
    await allocationEvent(retrying);
    assert.equal((await runWorker(retrying)).status, 503);
    assert.deepEqual(await allocationHead(), current);
    assert.equal(await roleReadFailure(), "patron_invalid");
    assert.equal((await db.query("select event_id from public.membership_outbox where acknowledged_at is null")).rows.length, 0);
});

for (const existing of ["review_required", "qualifying"]) {
    test(`a free-trial Patreon membership records policy exclusion and preserves an existing ${existing} revision`, async () => {
        await allocationLink();
        const initial = allocationSnapshot();
        if (existing === "review_required") initial.data.attributes.patron_status = "former_patron";
        assert.equal((await runWorker(allocationHandler(async () => Response.json(initial)))).status, 200);
        const before = await allocationHead();
        assert.equal(before.evidence.verification, existing);
        await acknowledgeAllocation(Number(before.revision));

        const fixture = allocationSnapshot();
        const trial = { ...fixture, data: { ...fixture.data, attributes: { ...fixture.data.attributes,
            is_free_trial: true, last_charge_status: null, last_charge_date: null } } };
        const worker = allocationHandler(async () => Response.json(trial));
        await allocationEvent(worker);
        assert.equal((await runWorker(worker)).status, 503);
        assert.equal(await roleReadFailure(), "free_trial");
        assert.deepEqual(await allocationHead(), before);
        assert.equal((await db.query("select event_id from public.membership_outbox where acknowledged_at is null")).rows.length, 0);
    });
}

test("a gifted Patreon membership funds an allocation through the creator worker", async () => {
    await allocationLink();
    const gifted = allocationSnapshot();
    Object.assign(gifted.data.attributes, { is_gifted: true, last_charge_status: null, last_charge_date: null });
    const active = allocationHandler(async () => Response.json(gifted));
    await allocationEvent(active);
    assert.equal((await runWorker(active)).status, 200);
    const { verification, tierIds } = (await allocationHead()).evidence;
    assert.deepEqual([verification, tierIds], ["qualifying", [tier]]);
});

test("a malformed successful Patreon response records an evidence failure", async () => {
    await allocationLink();
    const before = await allocationHead();
    const worker = allocationHandler(async () => new Response("{", { status: 200 }));
    assert.equal((await runWorker(worker)).status, 503);
    assert.equal(await roleReadFailure(), "invalid_json");
    assert.deepEqual(await allocationHead(), before);
});

test("a rejected reconciliation write is reported separately from a Patreon request failure", async () => {
    await allocationLink();
    const before = await allocationHead();
    const worker = allocationHandler(undefined, async (operation, input) => {
        if (operation === "complete") throw new Error("fixture database failure");
        return rpc(operation, input);
    });
    assert.equal((await runWorker(worker)).status, 503);
    assert.equal(await roleReadFailure(), "reconciliation_failed");
    assert.deepEqual(await allocationHead(), before);
});

for (const charge of ["Refunded", "Declined"]) {
    test(`an explicit ${charge} charge withdraws the allowance even without secondary billing fields`, async () => {
        await allocationLink();
        assert.equal((await runWorker(allocationHandler())).status, 200);
        const current = await allocationHead();
        assert.equal(current.evidence.verification, "qualifying");

        const settled = allocationSnapshot();
        const payment = { ...settled, data: { ...settled.data, attributes: { last_charge_status: charge } } };
        const worker = allocationHandler(async () => Response.json(payment));
        await allocationEvent(worker);
        assert.equal((await runWorker(worker)).status, 200);
        const revoked = await allocationHead();
        assert.equal(revoked.evidence.verification, "nonqualifying");
        assert.equal(Number(revoked.revision), Number(current.revision) + 1);
        assert.equal(await role(), "User");
    });
}

test("signed events grant one allocation evidence source and remove it after a downgrade without changing manual roles", async () => {
    await allocationLink();
    await db.query("update auth.users set raw_app_meta_data='{\"role\":\"Premium Server\"}' where id=$1", [user]);
    await allocationEvent(); await allocationEvent();
    assert.equal((await runWorker(allocationHandler())).status, 200);
    assert.equal((await allocationHead()).evidence.verification, "qualifying");
    assert.equal((await allocationHead()).evidence.policyVersion, "patreon-paid-usd50-v1");
    assert.equal(Number((await allocationHead()).revision), 2);
    assert.equal((await db.query("select * from public.membership_outbox")).rows.length, 1);
    // A downgrade lowers the entitled tier's list price; a lower entitled amount alone is a discount.
    const cheaper = allocationSnapshot(4999);
    cheaper.included[1].attributes.amount_cents = 4999;
    const downgraded = allocationHandler(async () => Response.json(cheaper));
    await allocationEvent(downgraded); await runWorker(downgraded);
    const { verification, tierIds, paidAccessEndedAt } = (await allocationHead()).evidence;
    assert.deepEqual([verification, tierIds, typeof paidAccessEndedAt], ["nonqualifying", [tier], "string"]);
    assert.equal(await role(), "Premium Server");
});

test("cancelled or expired members lose allocation evidence; transport failures retain the last finite evidence", async () => {
    await allocationLink(); await runWorker(allocationHandler());
    const before = await allocationHead();
    const unavailable = allocationHandler(async () => new Response("", { status: 503 }));
    await allocationEvent(unavailable); await runWorker(unavailable);
    assert.deepEqual(await allocationHead(), before);
    assert.equal(await roleReadFailure(), "http_error");
    const cancelled = allocationSnapshot();
    cancelled.data.attributes.patron_status = "former_patron";
    cancelled.data.relationships.currently_entitled_tiers.data = [];
    const worker = allocationHandler(async () => Response.json(cancelled));
    await allocationEvent(worker); await runWorker(worker);
    const { verification, tierIds, paidAccessEndedAt } = (await allocationHead()).evidence;
    assert.deepEqual([verification, tierIds, typeof paidAccessEndedAt], ["nonqualifying", [], "string"]);
});

test("an in-flight member response cannot restore an unlinked account or replace newer OAuth evidence", async () => {
    await allocationLink();
    let unlinked = false;
    const worker = allocationHandler(async () => {
        if (!unlinked) {
            unlinked = true;
            await db.query("select public.membership_unlink($1,'123456789012345678')", [user]);
        }
        return Response.json(allocationSnapshot());
    });
    await runWorker(worker);
    assert.equal((await allocationHead()).link_state, "unlinked");
    assert.equal((await allocationHead()).evidence.verification, "unverified");
});

test("unknown member identity requires a fresh read after discovery and stale account revisions retry", async () => {
    await allocationLink();
    await db.exec("update patreon_roles.memberships set patreon_user_id=null");
    await runWorker(allocationHandler());
    assert.equal((await allocationHead()).evidence.verification, "unverified");
    await runWorker(allocationHandler());
    assert.equal((await allocationHead()).evidence.verification, "qualifying");
    await allocationEvent();
    const before = Number((await allocationHead()).revision);
    const worker = allocationHandler(async () => {
        await db.query("update public.membership_heads set revision=revision+1,evidence=public.membership_empty_evidence() where account_id=$1", [user]);
        return Response.json(allocationSnapshot());
    });
    await runWorker(worker);
    assert.equal(Number((await allocationHead()).revision), before+1);
    assert.equal((await allocationHead()).evidence.verification, "unverified");
    await runWorker(allocationHandler());
    assert.equal((await allocationHead()).evidence.verification, "qualifying");
});

test("allocation migration preserves role-only workers and keeps its previous seam private", async () => {
    await allocationLink(); await runWorker();
    assert.equal(await role(), "Standard Server");
    assert.equal((await allocationHead()).evidence.verification, "unverified");
    for (const dbRole of ["anon", "authenticated", "service_role"]) {
        assert.equal((await db.query<{ allowed: boolean }>("select has_function_privilege($1,'patreon_roles.role_sync_without_allocations(text,text,text,jsonb)','execute') allowed", [dbRole])).rows[0].allowed, false);
    }
});

test("allocation evidence validation rolls back role effects and $50 OAuth completion retains exact replay", async () => {
    await allocationLink();
    const lease = await rpc("acquire", { allocationPolicy }) as Lease & { jobs: ({ memberId: string; generation: number; allocationFence: object })[] };
    const job = lease.jobs[0];
    await assert.rejects(rpc("complete", { token: lease.token, ...job, userId: patreonUser, eligible: true,
        allocationEvidence: { verification: "qualifying" } }), /invalid_allocation_evidence/);
    assert.equal(await role(), "User");
    assert.equal((await allocationHead()).evidence.verification, "unverified");
    await rpc("release", { token: lease.token });
    const hash = "a".repeat(64);
    await db.query("select public.membership_begin($1,'123456789012345678',$2,$3,'/servers')", [user, crypto.randomUUID(), hash]);
    await db.query("update public.patreon_oauth_states set kind='complete',patreon_user_id=$2,evidence=public.membership_empty_evidence() || '{\"policyVersion\":\"patreon-paid-usd50-v1\"}'::jsonb where token_hash=$1", [hash, patreonUser]);
    const complete = () => db.query("select public.membership_complete($1,'123456789012345678',$2) result", [user, hash]);
    assert.deepEqual((await complete()).rows, (await complete()).rows);
    assert.equal((await allocationHead()).evidence.policyVersion, "patreon-paid-usd50-v1");
    for (const dbRole of ["anon", "authenticated"]) {
        assert.equal((await db.query<{ allowed: boolean }>("select has_function_privilege($1,'public.patreon_role_sync(text,text,text,jsonb)','execute') allowed", [dbRole])).rows[0].allowed, false);
    }
});

async function minutesUntilCheck() {
    return (await db.query<{ minutes: number }>(`select round(extract(epoch from (due_at - now()))/60)::int as minutes
        from patreon_roles.memberships where member_id=$1`, [member])).rows[0].minutes;
}
const noCharge = () => {
    const value = allocationSnapshot();
    Object.assign(value.data.attributes, { last_charge_status: null, last_charge_date: null });
    return Response.json(value);
};

async function recheckAccount(scenario: string, age: number) {
    await allocationLink();
    const principal = "999999999999999999";
    if (scenario === "funded relink" || scenario === "lapsed") {
        // A subsequent head can replace this qualification before hosting consumes it.
        assert.equal((await runWorker(allocationHandler())).status, 200);
        assert.equal((await allocationHead()).evidence.verification, "qualifying");
    }
    if (scenario === "deleted grace" || scenario === "funded relink" || scenario === "live server") {
        await db.query("insert into control_plane.managed_servers values ('server',$1,$2)",
            [principal, scenario === "deleted grace" ? new Date().toISOString() : null]);
    }
    if (scenario === "deleted grace") {
        await db.query(`insert into control_plane.hosting_subscription_grace
            values ('server',$1,$2,'patreon',$3,$4,'1',${graceTime("1 hour")})`, [principal, user, campaign, patreonUser]);
    }
    if (scenario === "lapsed") await db.exec(`update public.membership_heads set evidence='{"verification":"nonqualifying"}'`);
    if (scenario === "funded relink") {
        await db.exec(`update public.patreon_accounts set linked_at=now()-interval '3 days';
            update public.membership_heads set evidence='{"verification":"review_required"}'`);
    }
    await db.query("update public.patreon_accounts set linked_at=now()-$1::int*interval '1 minute'", [age]);
}

for (const scenario of ["new", "deleted grace", "funded relink", "lapsed", "live server"]) {
    for (const [age, completed] of [[119, 5], [120, 30], [180, 30], [1439, 30], [1440, 360], [4320, 360]]) {
        for (const result of ["qualifying", "nonqualifying", "review_required", "charge_not_reported",
            "charge_missing", "member_not_found", "charge_pending", "upstream"]) {
            test(`recheck ${scenario}, ${result} after ${age} minutes linked`, async () => {
                await recheckAccount(scenario, age);
                const before = await allocationHead();
                const response = await runWorker(allocationHandler(async () => {
                    if (result === "member_not_found") return new Response(null, { status: 404 });
                    if (result === "upstream") return new Response(null, { status: 429 });
                    if (result === "charge_not_reported") return noCharge();
                    const data = allocationSnapshot();
                    if (result === "nonqualifying") data.data.attributes.last_charge_status = "Declined";
                    if (result === "review_required") data.data.attributes.patron_status = "former_patron";
                    if (result === "charge_pending") data.data.attributes.last_charge_status = "Pending";
                    if (result === "charge_missing") Object.assign(data.data.attributes, { last_charge_status: null });
                    return Response.json(data);
                }));
                const success = ["qualifying", "nonqualifying", "review_required"].includes(result);
                const checked = result === "member_not_found" || result === "charge_not_reported";
                assert.equal(response.status, success || checked ? 200 : 503);
                if (success) assert.equal((await allocationHead()).evidence.verification, result);
                else assert.deepEqual(await allocationHead(), before);
                const original = success ? "observed_at + interval '6 hours'" : "last_check_started_at + interval '5 minutes'";
                assert.equal((await db.query<{ on_time: boolean }>(`select due_at <= ${original} as on_time
                    from patreon_roles.memberships where member_id=$1`, [member])).rows[0].on_time, true);
                assert.equal(await minutesUntilCheck(), result === "qualifying" ? 360 : success ? completed : 5);
            });
        }
    }
}

test("recheck after a relink starts immediately and an obsolete failure cannot postpone it", async () => {
    await allocationLink();
    await db.exec("update public.patreon_accounts set linked_at=now()-interval '2 days'");
    await runWorker(allocationHandler(async () => noCharge()));
    assert.equal(await minutesUntilCheck(), 5);
    await rpc("queue", { memberId: member });
    const lease = await rpc("acquire") as Lease;
    await db.exec("update public.patreon_accounts set linked_at=clock_timestamp()");
    assert.deepEqual(await rpc("failed", { ...lease.jobs[0], token: lease.token, reason: "evidence_unavailable",
        detail: "charge_not_reported" }), { stale: true });
    await rpc("release", { token: lease.token });
    assert.equal(await minutesUntilCheck(), 0);
    await runWorker(allocationHandler(async () => noCharge()));
    assert.equal(await minutesUntilCheck(), 5);
});

test("recheck puts twenty missing members behind the next due member without raising the run cap", async () => {
    await seedGraceBacklog(21);
    await db.exec(`truncate control_plane.hosting_subscription_grace;
        insert into public.patreon_accounts(user_id,patreon_user_id,linked_at)
          select account_id,patreon_user_id,now()-interval '3 hours' from public.membership_heads;
        update patreon_roles.memberships set due_at=now(),priority=0;`);
    await enable();
    const worker = allocationHandler(async () => new Response(null, { status: 404 }));
    assert.equal((await runWorker(worker)).status, 200);
    assert.deepEqual((await db.query(`select count(*)::int as delayed from patreon_roles.memberships
        where priority=0 and due_at between now()+interval '4 minutes' and now()+interval '5 minutes'`)).rows, [{ delayed: 20 }]);
    const next = await rpc("acquire") as Lease;
    assert.deepEqual(next.jobs.map(job => job.memberId), [backlogMember(21)]);
    await rpc("release", { token: next.token });
    const third = await rpc("acquire") as Lease;
    await rpc("release", { token: third.token });
    assert.equal(await rpc("acquire"), null);
});

for (const [detail, answer, verification] of [
    ["charge_not_reported", noCharge, "review_required"],
    ["member_not_found", () => new Response(null, { status: 404 }), "nonqualifying"],
] as const) {
    test(`known check: repeated ${detail} slows only an old link and an event wakes it`, async () => {
        await allocationLink();
        await db.exec(`update public.patreon_accounts set linked_at=now()-interval '2 days';
            update public.membership_heads set evidence=jsonb_build_object('verification','${verification}')`);
        const before = await allocationHead();
        const worker = allocationHandler(async () => answer());
        for (const minutes of [5, 30]) {
            await db.exec("update patreon_roles.memberships set due_at=now()");
            const response = await runWorker(worker);
            assert.equal(response.status, 200);
            assert.deepEqual(await response.json(), { code: "synced" });
            assert.equal(await roleReadFailure(), detail);
            assert.equal(await minutesUntilCheck(), minutes);
            assert.deepEqual(await allocationHead(), before);
            assert.equal(await role(), "User");
            assert.deepEqual((await db.query(`select last_check_started_at is not null as checked, observed_at is null as untouched,
                last_failed_at is null as healthy from patreon_roles.memberships`)).rows, [{ checked: true, untouched: true, healthy: true }]);
        }
        await allocationEvent();
        assert.equal(await minutesUntilCheck(), 0);
        assert.equal((await runWorker(allocationHandler())).status, 200);
        assert.equal((await allocationHead()).evidence.verification, "qualifying");
        assert.equal(await roleReadFailure(), null);
    });
}

test("known check: the 30-minute deadline alone can recover a newly paid member", async () => {
    await allocationLink();
    await db.exec(`update public.patreon_accounts set linked_at=now()-interval '2 days';
        update public.membership_heads set evidence='{"verification":"review_required"}';
        update patreon_roles.memberships set last_error='charge_not_reported'`);
    let reads = 0;
    const worker = allocationHandler(async () => ++reads === 1 ? noCharge() : Response.json(allocationSnapshot()));
    assert.equal((await runWorker(worker)).status, 200);
    assert.equal(await minutesUntilCheck(), 30);
    assert.equal((await runWorker(worker)).status, 200);
    assert.equal(reads, 1);
    // Advance just the scheduled deadline in the fixture, without sending a webhook or relinking.
    await db.exec("update patreon_roles.memberships set due_at=due_at-interval '30 minutes'");
    assert.equal((await runWorker(worker)).status, 200);
    assert.equal(reads, 2);
    assert.equal((await allocationHead()).evidence.verification, "qualifying");
    assert.equal(await roleReadFailure(), null);
});

test("known check: no charge and a member 404 leave discovery running", async () => {
    await allocationLink();
    await known(otherMember);
    await rpc("queue", { memberId: otherMember });
    await db.exec("update patreon_roles.sync_state set scan_due=now()");
    const response = await runWorker(allocationHandler(async input => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith("/members")) return Response.json({ data: [], links: { next: null } });
        return path.endsWith(member) ? noCharge() : new Response(null, { status: 404 });
    }));
    assert.equal(response.status, 200);
    assert.equal((await db.query("select 1 from patreon_roles.sync_state where scan_due>now()")).rows.length, 1);
});

test("known check: real failures in the same run still report 503", async () => {
    await allocationLink();
    await known(otherMember);
    await rpc("queue", { memberId: otherMember });
    const response = await runWorker(allocationHandler(async input =>
        new URL(String(input)).pathname.endsWith(member) ? noCharge() : new Response(null, { status: 429 })));
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { code: "sync_incomplete" });
    assert.equal(await roleReadFailure(), "charge_not_reported");
    assert.equal(await minutesUntilCheck(), 5);
});

test("known check: a database failure recording a member 404 is still an outage", async () => {
    await allocationLink();
    const response = await runWorker(allocationHandler(async () => new Response(null, { status: 404 }), async (operation, input) => {
        if (operation === "failed") throw new Error("database unavailable");
        return rpc(operation, input);
    }));
    assert.equal(response.status, 503);
    assert.equal(await roleReadFailure(), null);
    assert.equal(await minutesUntilCheck(), 5);
});

test("known check: repeated answers stay fast on fresh links, qualifying accounts and active grace", async () => {
    await allocationLink();
    const check = allocationHandler(async () => noCharge());
    await db.exec("update public.membership_heads set evidence='{\"verification\":\"review_required\"}'");
    for (const state of ["fresh", "qualifying", "grace"]) {
        if (state === "qualifying") {
            await db.exec("update public.patreon_accounts set linked_at=now()-interval '2 days'");
            await runWorker(allocationHandler());
            assert.equal(await role(), "Standard Server");
        }
        if (state === "grace") {
            await db.exec("truncate public.membership_heads cascade");
            await scheduleGrace();
            await db.exec("update patreon_roles.memberships set eligible=false,website_user_id=null");
        }
        const before = await allocationHead();
        for (let attempt = 0; attempt < 2; attempt++) {
            await db.exec("update patreon_roles.memberships set due_at=now()");
            assert.equal((await runWorker(check)).status, 200);
            assert.equal(await minutesUntilCheck(), 5);
            assert.deepEqual(await allocationHead(), before);
            if (state === "qualifying") assert.equal(await role(), "Standard Server");
        }
    }
});

test("known check: grace opened during the longer retry can preempt it", async () => {
    await known(); await link(); await scheduleGrace();
    await db.exec(`update public.patreon_accounts set linked_at=now()-interval '2 days';
        update patreon_roles.memberships set last_error='member_not_found';
        delete from control_plane.hosting_subscription_grace`);
    const worker = allocationHandler(async () => new Response(null, { status: 404 }));
    assert.equal((await runWorker(worker)).status, 200);
    assert.equal(await minutesUntilCheck(), 30);
    await db.exec(`insert into control_plane.hosting_subscription_grace
        select server_id, owner_discord_user_id, owner_discord_user_id, 'patreon', '${campaign}', '${patreonUser}', '1',
            ${graceTime("-2 minutes")} from control_plane.managed_servers;
        update patreon_roles.memberships set last_check_started_at=now()-interval '3 minutes', due_at=now()+interval '27 minutes'`);
    assert.deepEqual((await rpc("acquire") as Lease).jobs.map(job => job.memberId), [member]);
});

for (const field of ["included", "campaign", "tiers", "amount", "patron", "pagination"] as const) {
    test(`known check: partial null-charge response missing ${field} stays on a five-minute retry`, async () => {
        await allocationLink();
        await db.exec(`update public.patreon_accounts set linked_at=now()-interval '2 days';
            update public.membership_heads set evidence='{"verification":"review_required"}';
            update patreon_roles.memberships set last_error='charge_not_reported'`);
        const before = await allocationHead();
        const fixture = await noCharge().json();
        if (field === "included") delete fixture.included;
        if (field === "campaign") fixture.included.shift();
        if (field === "tiers") fixture.included.pop();
        if (field === "amount") delete fixture.data.attributes.currently_entitled_amount_cents;
        if (field === "patron") delete fixture.data.attributes.patron_status;
        if (field === "pagination") fixture.links = { next: "untrusted" };
        const response = await runWorker(allocationHandler(async () => Response.json(fixture)));
        assert.equal(response.status, 503);
        assert.equal(await minutesUntilCheck(), 5);
        assert.notEqual(await roleReadFailure(), "charge_not_reported");
        assert.deepEqual(await allocationHead(), before);
    });
}

test("known check: an unlinked member's 429 cannot hide behind a saved check or a deferred job", async () => {
    await allocationLink();
    await known(otherMember, "456");
    await rpc("queue", { memberId: otherMember });
    const response = await runWorker(allocationHandler(async input =>
        new URL(String(input)).pathname.endsWith(member) ? noCharge() : new Response(null, { status: 429 })));
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { code: "sync_incomplete" });
    assert.equal(await roleReadFailure(), "charge_not_reported");
    assert.equal(await minutesUntilCheck(), 5);
    assert.equal((await db.query(`select 1 from patreon_roles.memberships
        where last_error='rate_limited' and due_at='infinity'`)).rows.length, 1);
});

test("known check: website first keeps the five-minute retry until the migration", async () => {
    const migrated = db;
    db = new PGlite();
    try {
        await installBeforeKnownChecks();
        await resetRoleFixtures();
        await allocationLink();
        await db.exec(`update public.patreon_accounts set linked_at=now()-interval '2 days';
            update public.membership_heads set evidence='{"verification":"review_required"}'`);
        const partial = await noCharge().json();
        delete partial.included;
        for (const answer of [noCharge(), Response.json(partial), new Response(null, { status: 404 })]) {
            await db.exec("update patreon_roles.memberships set due_at=now(),last_error='charge_not_reported'");
            assert.equal((await runWorker(allocationHandler(async () => answer))).status, 503);
            assert.equal(await minutesUntilCheck(), 5);
        }
    } finally {
        await db.close();
        db = migrated;
    }
});

test("known check: an older worker cannot slow an unvalidated diagnostic", async () => {
    await allocationLink();
    await db.exec(`update public.patreon_accounts set linked_at=now()-interval '2 days';
        update public.membership_heads set evidence='{"verification":"review_required"}';
        update patreon_roles.memberships set last_error='charge_not_reported'`);
    const lease = await rpc("acquire") as Lease;
    const result = await rpc("failed", { token: lease.token, ...lease.jobs[0], reason: "evidence_unavailable",
        detail: "charge_not_reported" });
    assert.deepEqual(result, { retry: true });
    assert.equal(await minutesUntilCheck(), 5);
});

for (const [problem, extra, status] of [
    ["billing errors", { errors: [{ code: "billing_failed", detail: "untrusted" }] }, 200],
    ["malformed errors", { errors: {} }, 200],
    ["null errors", { errors: null }, 200],
    ["singular error", { error: "untrusted" }, 200],
    ["partial content", {}, 206],
] as const) {
    test(`Patreon document: ${problem} cannot back off a repeated null charge or apply paid data`, async () => {
        await allocationLink();
        await db.exec(`update public.patreon_accounts set linked_at=now()-interval '2 days';
            update public.membership_heads set evidence='{"verification":"review_required"}'`);
        const before = await allocationHead();
        for (const fixture of [await noCharge().json(), allocationSnapshot()]) {
            await db.exec("update patreon_roles.memberships set due_at=now(),last_error='charge_not_reported'");
            const response = await runWorker(allocationHandler(async () => Response.json({ ...fixture, ...extra }, { status })));
            assert.equal(response.status, 503);
            assert.deepEqual(await response.json(), { code: "sync_incomplete" });
            assert.equal(await minutesUntilCheck(), 5);
            assert.notEqual(await roleReadFailure(), "charge_not_reported");
            assert.deepEqual(await allocationHead(), before);
            assert.equal(await role(), "User");
        }
    });
}

test("Patreon document: only a member HTTP 404 can confirm a missing member despite an error body", async () => {
    await allocationLink();
    const failure = { errors: [{ status: "404" }] };
    assert.equal((await runWorker(allocationHandler(async () => Response.json(failure, { status: 404 })))).status, 200);
    assert.equal(await roleReadFailure(), "member_not_found");
    await db.exec("update patreon_roles.sync_state set scan_due=now()");
    const page = { ...failure, data: [], links: { next: null } };
    assert.equal((await runWorker(allocationHandler(async () => Response.json(page)))).status, 503);
    assert.equal((await db.query("select 1 from patreon_roles.sync_state where scan_due<=now()")).rows.length, 1);
});
