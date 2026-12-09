import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { manualRoleMetadata } from "../../../src/app/lib/auth/manual-role";
import { staticCreatorToken } from "../_shared/patreon-creator-token.ts";
import { createPatreonRoleHandler } from "../_shared/patreon-roles.ts";
import { createHmac } from "node:crypto";
import { BOOSTY_ADAPTER_STAND_IN } from "../../../tests/boosty-adapter-stand-in.ts";

const campaign = "12345", tier = "28995946";
const member = "11111111-1111-4111-8111-111111111111";
const secondMember = "22222222-2222-4222-8222-222222222222";
const user = "33333333-3333-4333-8333-333333333333";
const secondUser = "44444444-4444-4444-8444-444444444444";
const clear = "truncate patreon_roles.audit, patreon_roles.grants, patreon_roles.memberships, patreon_roles.sync_state, auth.users, control_plane.managed_servers, control_plane.hosting_subscription_grace cascade";
type Job = { memberId: string; generation: number };
let db: PGlite;

before(async () => {
    db = new PGlite();
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
        create schema auth;
        create table auth.users (
            id uuid primary key, email text, email_confirmed_at timestamptz,
            deleted_at timestamptz, banned_until timestamptz,
            raw_app_meta_data jsonb default '{}', updated_at timestamptz default now()
        );`);
    await db.exec(await readFile(new URL("../../migrations/20260907212654_create_patreon_links.sql", import.meta.url), "utf8"));
    // Upgrade the deployed linking schema with a pre-existing link and manual role.
    await addUser(user, "Standard Server");
    await link();
    await db.exec(await readFile(new URL("../../migrations/20260907220000_patreon_website_roles.sql", import.meta.url), "utf8"));
    assert.equal((await metadata()).role, "Standard Server");
    assert.equal((await db.query("select * from public.patreon_accounts")).rows.length, 1);
    assert.equal((await db.query("select * from patreon_roles.grants")).rows.length, 0);
    await db.exec(await readFile(new URL("../../migrations/20260907230000_atomic_live_console_assignments.sql", import.meta.url), "utf8"));
    for (const name of ["202609080002_membership_onboarding", "202609080003_membership_role_locking"]) {
        await db.exec(await readFile(new URL(`../../migrations/${name}.sql`, import.meta.url), "utf8"));
    }
    await db.exec(await readFile(new URL("../../migrations/20260908030000_patreon_event_reconciliation.sql", import.meta.url), "utf8"));
    await db.exec(await readFile(new URL("../../migrations/20260919010000_actionable_patreon_retries.sql", import.meta.url), "utf8"));
    await db.exec(await readFile(new URL("../../migrations/202609220001_patreon_allocation_webhooks.sql", import.meta.url), "utf8"));
    await db.exec(await readFile(new URL("../../migrations/202609280006_membership_paid_access_end.sql", import.meta.url), "utf8"));
    await db.exec(await readFile(new URL("../../migrations/202610020001_membership_allocation_usd20.sql", import.meta.url), "utf8"));
    // This suite does not install the Boosty adapter; tests/boosty-membership.test.ts covers the real one.
    await db.exec(BOOSTY_ADAPTER_STAND_IN);
    await db.exec(await readFile(new URL("../../migrations/20261123000000_membership_price_and_loss_breaker.sql", import.meta.url), "utf8"));
    await db.exec(`create schema control_plane;
        create table control_plane.managed_servers (
            server_id text primary key, owner_discord_user_id text not null, soft_deleted_at text
        );
        create table control_plane.hosting_subscription_grace (
            server_id text primary key, owner_id text not null, account_id text not null, provider text not null,
            campaign_id text not null, patreon_user_id text not null, link_generation text not null, due_at text
        );`);
    const graceMigration = await readFile(new URL("../../migrations/20261209150000_patreon_grace_deadline_refresh.sql", import.meta.url), "utf8");
    await db.exec(graceMigration);
    await db.exec(graceMigration);
    assert.equal((await metadata()).role, "Standard Server");
    assert.equal((await db.query("select * from public.patreon_accounts")).rows.length, 1);
});
after(async () => { await db?.close(); });
beforeEach(async () => { await db.exec("reset role"); await db.exec(clear); });

async function rpc(operation: string, input: Record<string, unknown> = {}, campaignId = campaign) {
    const result = await db.query<{ result: Record<string, unknown> | null }>(
        "select public.patreon_role_sync($1,$2,$3,$4::jsonb) as result", [campaignId, tier, operation, JSON.stringify(input)],
    );
    return result.rows[0].result;
}
async function addUser(id = user, role: string | null = "User", verified = true) {
    await db.query("insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values ($1,$2,$3,$4::jsonb)", [
        id, "different-site-email@example.com", verified ? new Date().toISOString() : null,
        JSON.stringify(role === null ? { unrelated: true } : { role, unrelated: true }),
    ]);
}
async function link(id = user, patreonId = "123") {
    await db.query(`insert into public.patreon_accounts(user_id,patreon_user_id) values ($1,$2)
        on conflict(user_id) do update set patreon_user_id=excluded.patreon_user_id, linked_at=now()`, [id, patreonId]);
}
async function metadata(id = user) {
    return (await db.query<{ metadata: Record<string, unknown> }>("select raw_app_meta_data as metadata from auth.users where id=$1", [id])).rows[0].metadata;
}
async function acquire(): Promise<Record<string, unknown> & { jobs: Job[]; token: string }> {
    const lease = await rpc("acquire");
    assert.ok(lease);
    return { ...lease, jobs: lease.jobs as Job[], token: lease.token as string };
}
async function apply(eligible = true, id = member, userId = "123") {
    await rpc("queue", { memberId: id });
    const lease = await acquire();
    const job = lease.jobs.find((job) => job.memberId === id);
    assert.ok(job);
    const result = await rpc("complete", { token: lease.token, ...job, userId, eligible });
    await rpc("release", { token: lease.token });
    return result;
}
async function eligibleUser() { await addUser(); await link(); await apply(); }

test("only the service role can execute sync or write links; OAuth can still invoke the trigger", async () => {
    await addUser();
    for (const role of ["anon", "authenticated"]) {
        await db.exec(`set role ${role}`);
        await assert.rejects(() => rpc("queue", { memberId: member }));
        await assert.rejects(() => link());
        await assert.rejects(() => db.query("select * from patreon_roles.memberships"));
        await db.exec("reset role");
    }
    await db.exec("set role service_role");
    assert.deepEqual(await rpc("queue", { memberId: member }), { queued: true });
    await link();
    await db.exec("reset role");
});

test("verified identity grants independent of email, and repeat grant/revoke is idempotent", async () => {
    await eligibleUser();
    const assigned = await metadata();
    assert.equal(assigned.role, "Standard Server");
    assert.equal(assigned.unrelated, true);
    assert.equal(typeof assigned.patreon_standard_server_grant, "string");
    await apply();
    assert.deepEqual(await metadata(), assigned);
    await apply(false);
    await apply(false);
    assert.deepEqual(await metadata(), { role: "User", unrelated: true });
    assert.deepEqual((await db.query("select action from patreon_roles.audit order by id")).rows,
        [{ action: "granted" }, { action: "revoked" }]);
});

test("matching email or a different linked identity cannot authorize the role", async () => {
    await addUser();
    await apply();
    assert.equal((await metadata()).role, "User");
    await link(user, "999");
    await apply();
    assert.equal((await metadata()).role, "User");
});

test("unconfirmed, banned and deleted website accounts cannot receive grants", async () => {
    await addUser(user, "User", false); await link(); await apply();
    assert.equal((await metadata()).role, "User");
    await db.exec("update auth.users set email_confirmed_at=now(), banned_until=now()+interval '1 day'");
    await apply(); assert.equal((await metadata()).role, "User");
    await db.exec("update auth.users set banned_until=null, deleted_at=now()");
    await apply(); assert.equal((await metadata()).role, "User");
});

test("an unset role is restored without inventing a previous role", async () => {
    await addUser(user, null); await link(); await apply(); await apply(false);
    assert.deepEqual(await metadata(), { unrelated: true });
});

// Calls the retired console assignment RPC, which remains deployed by its applied migration.
async function retiredConsoleAssignment(serverId: string | null = "server-one", id: string | null = user, owner: boolean | null = null, operator: boolean | null = true) {
    await db.query("select public.set_live_console_assignment($1,$2,$3,$4)", [id, serverId, owner, operator]);
}

test("the retired console assignment RPC stays service-role only and fails closed on invalid requests", async () => {
    await addUser();
    for (const role of ["anon", "authenticated"]) {
        await db.exec(`set role ${role}`);
        await assert.rejects(() => retiredConsoleAssignment(), { message: /permission denied/ });
        await db.exec("reset role");
    }
    await db.exec("set role service_role");
    await retiredConsoleAssignment();
    await db.exec("reset role");
    const original = await metadata();
    for (const serverId of ["", "../server", "server\n", "x".repeat(129)]) {
        await assert.rejects(() => retiredConsoleAssignment(serverId), { message: /invalid_console_assignment/ });
    }
    await assert.rejects(() => retiredConsoleAssignment("server-one", user, null, null), { message: /invalid_console_assignment/ });
    await assert.rejects(() => retiredConsoleAssignment("server-one", secondUser), { message: /console_account_not_found/ });
    await assert.rejects(() => retiredConsoleAssignment("server-one", null), { message: /invalid_console_assignment/ });
    await assert.rejects(() => retiredConsoleAssignment(null), { message: /invalid_console_assignment/ });
    assert.deepEqual(await metadata(), original);
});

test("a new link schedules fresh verification instead of granting from cached membership", async () => {
    await apply(); await addUser(); await link();
    assert.equal((await metadata()).role, "User");
    const lease = await acquire();
    assert.equal(lease.jobs[0].memberId, member);
    assert.equal(lease.scanDue, true);
    await rpc("complete", { token: lease.token, ...lease.jobs[0], userId: "123", eligible: true });
    assert.equal((await metadata()).role, "Standard Server");
});

test("all manual roles, including Standard Server and unknown roles, are preserved", async () => {
    for (const role of ["Admin", "Premium Server", "Server Manager", "Developer", "Helper", "Standard Server", "Unknown Role"]) {
        await db.exec(clear); await addUser(user, role); await link(); await apply(); await apply(false);
        assert.deepEqual(await metadata(), { role, unrelated: true });
    }
});

test("an administrator saving Standard Server makes it independent from Patreon", async () => {
    await eligibleUser();
    const manual = manualRoleMetadata(await metadata(), "Standard Server");
    await db.query("update auth.users set raw_app_meta_data=$1::jsonb where id=$2", [JSON.stringify(manual), user]);
    await apply(false);
    assert.equal((await metadata()).role, "Standard Server");
    assert.equal((await db.query("select * from patreon_roles.grants")).rows.length, 0);
});

test("new webhook generations and replaced worker leases reject stale results", async () => {
    await addUser(); await link(); await rpc("queue", { memberId: member });
    const lease = await acquire();
    assert.equal(await rpc("acquire"), null);
    await rpc("queue", { memberId: member });
    const input = { token: lease.token, memberId: member, generation: 1, userId: "123", eligible: true };
    assert.deepEqual(await rpc("complete", input), { stale: true });
    await db.exec("update patreon_roles.sync_state set worker_until=now()-interval '1 second'");
    await acquire();
    assert.deepEqual(await rpc("complete", { ...input, generation: 2 }), { stale: true });
    assert.equal((await metadata()).role, "User");
});

test("the Patreon worker refreshes overdue hosting funding ahead of routine jobs and respects its retry window", async () => {
    await eligibleUser();
    await rpc("queue", { memberId: secondMember });
    const serverId = "55555555-5555-4555-8555-555555555555";
    const iso = (offset: string) => `to_char(now() at time zone 'UTC' + interval '${offset}', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
    await db.query(`update public.membership_heads set evidence = jsonb_build_object(
        'memberId', $2::text, 'campaignId', $3::text, 'verifiedAt', ${iso("-2 hours")}, 'verification', 'nonqualifying') where account_id = $1`, [user, member, campaign]);
    await db.query("insert into control_plane.managed_servers values ($1, $2, null)", [serverId, user]);
    await db.query(`insert into control_plane.hosting_subscription_grace
        select $1, account_id::text, account_id::text, 'patreon', $3, patreon_user_id, link_generation::text, ${iso("1 hour")}
        from public.membership_heads where account_id = $2`, [serverId, user, campaign]);

    const beforeDeadline = await acquire();
    assert.deepEqual(beforeDeadline.jobs.map(job => job.memberId), [secondMember]);
    await rpc("release", { token: beforeDeadline.token });
    await rpc("queue", { memberId: secondMember });
    await db.exec(`update control_plane.hosting_subscription_grace set due_at = ${iso("-1 hour")}`);

    const atDeadline = await acquire();
    assert.deepEqual(atDeadline.jobs.map(job => job.memberId), [member, secondMember]);
    await rpc("failed", { token: atDeadline.token, ...atDeadline.jobs[0] });
    await rpc("release", { token: atDeadline.token });
    const beforeRetry = await acquire();
    assert.deepEqual(beforeRetry.jobs, []);
    await rpc("release", { token: beforeRetry.token });

    await db.query("update patreon_roles.memberships set due_at = now() where member_id = $1", [member]);
    const retry = await acquire();
    assert.deepEqual(retry.jobs.map(job => job.memberId), [member]);
    await rpc("complete", { token: retry.token, ...retry.jobs[0], userId: "123", eligible: false });
    await rpc("release", { token: retry.token });
    await db.query(`update public.membership_heads
        set evidence = evidence || jsonb_build_object('verifiedAt', ${iso("0 seconds")}) where account_id = $1`, [user]);
    assert.deepEqual((await acquire()).jobs, []);
});

test("upstream failure preserves the current grant and leaves a retryable job", async () => {
    await eligibleUser(); const previous = await metadata();
    await rpc("queue", { memberId: member }); const lease = await acquire();
    assert.deepEqual(await rpc("failed", { token: lease.token, ...lease.jobs[0] }), { retry: true });
    assert.deepEqual(await metadata(), previous);
    await rpc("release", { token: lease.token });
    await db.exec("update patreon_roles.memberships set due_at=now()");
    assert.equal((await acquire()).jobs.length, 1);
});

test("upstream failure parks an unlinked member until new authoritative work arrives", async () => {
    await rpc("queue", { memberId: member });
    await db.query("update patreon_roles.memberships set patreon_user_id='999' where member_id=$1", [member]);
    const lease = await acquire();
    assert.deepEqual(await rpc("failed", { token: lease.token, ...lease.jobs[0] }), { deferred: true });
    assert.equal((await db.query<{ parked: boolean }>(
        "select due_at='infinity'::timestamptz as parked from patreon_roles.memberships where member_id=$1",
        [member],
    )).rows[0].parked, true);
    await rpc("release", { token: lease.token });
    await rpc("queue", { memberId: member });
    assert.equal((await db.query<{ due: boolean }>(
        "select due_at<=now() as due from patreon_roles.memberships where member_id=$1",
        [member],
    )).rows[0].due, true);
});

test("upstream failure keeps an unresolved member retryable even when an account is linked", async () => {
    await addUser(); await link(); await rpc("queue", { memberId: member });
    const lease = await acquire();
    assert.deepEqual(await rpc("failed", { token: lease.token, ...lease.jobs[0] }), { retry: true });
    assert.equal((await db.query<{ retryable: boolean }>(
        "select patreon_user_id is null and isfinite(due_at) as retryable from patreon_roles.memberships where member_id=$1",
        [member],
    )).rows[0].retryable, true);
});

test("relinking revokes immediately and fences an in-flight response for the previous identity", async () => {
    await eligibleUser(); await rpc("queue", { memberId: member }); const lease = await acquire();
    await link(user, "456");
    assert.equal((await metadata()).role, "User");
    assert.deepEqual(await rpc("complete", { token: lease.token, ...lease.jobs[0], userId: "123", eligible: true }), { stale: true });
    await rpc("release", { token: lease.token });
    await apply(true, secondMember, "456"); assert.equal((await metadata()).role, "Standard Server");
});

test("deleting a link revokes and cannot transfer a cached entitlement to a new account", async () => {
    await eligibleUser(); await addUser(secondUser);
    await db.query("delete from public.patreon_accounts where user_id=$1", [user]);
    assert.equal((await metadata()).role, "User");
    await link(secondUser); assert.equal((await metadata(secondUser)).role, "User");
    await apply(); assert.equal((await metadata(secondUser)).role, "Standard Server");
});

test("same-identity relinking preserves the grant and direct ownership changes fail", async () => {
    await eligibleUser(); await addUser(secondUser); const previous = await metadata();
    await link(); assert.deepEqual(await metadata(), previous);
    await assert.rejects(() => db.query("update public.patreon_accounts set user_id=$1 where user_id=$2", [secondUser, user]));
    await assert.rejects(() => link(secondUser));
    assert.deepEqual(await metadata(), previous);
});

test("one remaining eligible membership for the linked identity preserves the grant", async () => {
    await eligibleUser(); await apply(true, secondMember); await apply(false);
    assert.equal((await metadata()).role, "Standard Server");
    await apply(false, secondMember); assert.equal((await metadata()).role, "User");
});

test("campaign pins, member identity and discovery bounds fail transactionally", async () => {
    await eligibleUser(); await assert.rejects(() => rpc("queue", { memberId: member }, "999"));
    await rpc("queue", { memberId: member }); const lease = await acquire();
    await assert.rejects(() => rpc("complete", { token: lease.token, ...lease.jobs[0], userId: "999", eligible: false }));
    await assert.rejects(() => rpc("discovered", { token: lease.token, scanGeneration: lease.scanGeneration, memberIds: [secondMember, null], cursor: "" }));
    assert.equal((await db.query("select * from patreon_roles.memberships where member_id=$1", [secondMember])).rows.length, 0);
    assert.equal((await metadata()).role, "Standard Server");
});

test("discovery cursor survives worker replacement without revoking unseen members", async () => {
    await eligibleUser(); const lease = await acquire();
    await rpc("discovered", { token: lease.token, scanGeneration: lease.scanGeneration, memberIds: [secondMember], cursor: "next-page" });
    await rpc("release", { token: lease.token }); const next = await acquire();
    assert.equal(next.cursor, "next-page");
    assert.equal((await metadata()).role, "Standard Server");
    assert.ok(next.jobs.some((job) => job.memberId === secondMember));
});

test("a link during discovery cannot lose its scan request behind a stale last page", async () => {
    const lease = await acquire();
    await addUser(); await link();
    assert.deepEqual(await rpc("discovered", {
        token: lease.token, scanGeneration: lease.scanGeneration, memberIds: [], cursor: "",
    }), { stale: true });
    await rpc("release", { token: lease.token });
    const next = await acquire();
    assert.equal(next.scanDue, true);
    assert.notEqual(next.scanGeneration, lease.scanGeneration);
});

test("signed event through the real worker and SQL RPC grants, retains paid-through access and revokes", async () => {
    await addUser(); await link();
    const webhookSecret = "fixture-webhook-secret", syncSecret = "fixture-scheduler-secret";
    const snapshot = { data: {
        type: "member", id: member,
        attributes: { is_free_trial: false, is_gifted: false, last_charge_status: "Paid", patron_status: "active_patron" },
        relationships: {
            campaign: { data: { type: "campaign", id: campaign } },
            user: { data: { type: "user", id: "123" } },
            currently_entitled_tiers: { data: [{ type: "tier", id: tier }] },
        },
    } };
    const handler = createPatreonRoleHandler({
        campaignId: campaign, tierId: tier, webhookSecret, syncSecret, creatorToken: staticCreatorToken("fixture-creator-token"),
        rpc,
        fetchImplementation: async (input) => new URL(String(input)).pathname.endsWith(`/members/${member}`)
            ? Response.json(snapshot) : Response.json({ data: [], meta: { pagination: { cursors: { next: null } } } }),
    });
    const sync = () => handler(new Request("https://example.test/patreon-roles", {
        method: "POST", headers: { "x-patreon-sync-key": syncSecret },
    }));
    const event = async () => {
        const body = JSON.stringify(snapshot);
        assert.equal((await handler(new Request("https://example.test/patreon-roles", { method: "POST", body, headers: {
            "x-patreon-event": "members:pledge:update",
            "x-patreon-signature": createHmac("md5", webhookSecret).update(body).digest("hex"),
        } }))).status, 202);
    };
    await event(); assert.equal((await metadata()).role, "User");
    assert.equal((await sync()).status, 200); assert.equal((await metadata()).role, "Standard Server");
    snapshot.data.attributes.patron_status = "former_patron";
    await event(); assert.equal((await sync()).status, 200);
    assert.equal((await metadata()).role, "Standard Server");
    snapshot.data.relationships.currently_entitled_tiers.data = [];
    await event(); assert.equal((await sync()).status, 200);
    assert.equal((await metadata()).role, "User");
});


test("USD20 allocation policy pins and funds qualifying evidence while mismatched pairs and drift are refused", async () => {
    await addUser(); await link(); await apply(false);
    await db.query(`insert into public.membership_heads(account_id,discord_user_id,patreon_user_id,link_generation,revision,link_state)
        values ($1,'123456789012345678','123',1,1,'linked') on conflict(account_id) do update
        set discord_user_id=excluded.discord_user_id,patreon_user_id=excluded.patreon_user_id,
            link_generation=1,revision=1,link_state='linked'`, [user]);
    await db.query("update patreon_roles.sync_state set allocation_policy=null where singleton");
    const usd20 = { campaignId: campaign, qualifyingTierIds: [tier], currency: "USD", minimumCents: 2000, policyVersion: "patreon-paid-usd20-v1" };
    for (const invalid of [{ minimumCents: 5000 }, { policyVersion: "patreon-paid-usd50-v1" }, { minimumCents: 1000, policyVersion: "patreon-paid-usd10-v1" }]) {
        await assert.rejects(rpc("acquire", { allocationPolicy: { ...usd20, ...invalid } }), /invalid_allocation_policy/);
    }
    await rpc("queue", { memberId: member });
    const lease = await rpc("acquire", { allocationPolicy: usd20 });
    assert.ok(lease);
    assert.equal(lease.allocationPolicyVersion, "patreon-paid-usd20-v1");
    const job = (lease.jobs as Job[]).find(job => job.memberId === member)!;
    const fence = (job as Job & { allocationFence: unknown }).allocationFence;
    // Qualifying evidence may name any priced tier, even one outside qualifyingTierIds, but needs one.
    const evidence = { verification: "qualifying", campaignId: campaign, memberId: member, tierIds: ["28995999"],
        verifiedAt: lease.allocationVerifiedAt, paidThroughAt: null, policyVersion: usd20.policyVersion, evidenceSha256: "b".repeat(64) };
    await assert.rejects(rpc("complete", { token: lease.token, ...job, userId: "123", eligible: true, allocationEvidence: { ...evidence, tierIds: [] }, allocationFence: fence }), /invalid_allocation_evidence/);
    const applied = await rpc("complete", { token: lease.token, ...job, userId: "123", eligible: true, allocationEvidence: evidence, allocationFence: fence });
    assert.equal(applied?.applied, true);
    await rpc("release", { token: lease.token });
    assert.deepEqual((await db.query<{ evidence: unknown }>("select evidence from public.membership_heads where account_id=$1", [user])).rows[0].evidence, evidence);
    // The pin now refuses the previous USD50 policy until a reviewed migration re-pins it.
    await assert.rejects(rpc("acquire", { allocationPolicy: { ...usd20, minimumCents: 5000, policyVersion: "patreon-paid-usd50-v1" } }), /allocation_policy_mismatch/);
    assert.ok(await rpc("acquire", { allocationPolicy: usd20 }));
});

test("allocation loss migration accepts bounded explicit evidence and rolls malformed completion back", async () => {
    await addUser(); await link(); await apply(false);
    await db.query(`insert into public.membership_heads(account_id,discord_user_id,patreon_user_id,link_generation,revision,link_state)
        values ($1,'123456789012345678','123',1,1,'linked') on conflict(account_id) do update
        set discord_user_id=excluded.discord_user_id,patreon_user_id=excluded.patreon_user_id,
            link_generation=1,revision=1,link_state='linked'`, [user]);
    const policy = { campaignId: campaign, qualifyingTierIds: [tier], currency: "USD", minimumCents: 5000, policyVersion: "patreon-paid-usd50-v1" };
    await rpc("queue", { memberId: member });
    const lease = await rpc("acquire", { allocationPolicy: policy });
    assert.ok(lease);
    const job = (lease.jobs as Job[]).find(job => job.memberId === member)!;
    const fence = (job as Job & { allocationFence: unknown }).allocationFence;
    assert.deepEqual(fence, { accountId: user, generation: "1", revision: "1" });
    const verifiedAt = lease.allocationVerifiedAt;
    // Loss may keep a remaining paid tier below the policy minimum.
    const evidence = { verification: "nonqualifying", campaignId: campaign, memberId: member, tierIds: ["28995943"],
        verifiedAt, paidThroughAt: null, policyVersion: policy.policyVersion, evidenceSha256: "a".repeat(64), paidAccessEndedAt: verifiedAt };
    for (const invalid of [{ paidAccessEndedAt: "2030-01-01T00:00:00.000Z" }, { paidAccessEndedAt: null },
        { verification: "review_required" }, { verification: "qualifying", tierIds: [tier] }, { extra: true }]) {
        await assert.rejects(rpc("complete", { token: lease.token, ...job, userId: "123", eligible: false,
            allocationEvidence: { ...evidence, ...invalid }, allocationFence: fence }));
    }
    const applied = await rpc("complete", { token: lease.token, ...job, userId: "123", eligible: false,
        allocationEvidence: evidence, allocationFence: fence });
    assert.equal(applied?.applied, true);
    const head = (await db.query<{ evidence: unknown; revision: number }>(
        "select evidence,revision from public.membership_heads where account_id=$1", [user])).rows[0];
    assert.deepEqual(head.evidence, evidence);
    assert.equal(Number(head.revision), 2);
    // The next lease tells the mass-loss breaker this member's loss is already recorded.
    await rpc("release", { token: lease.token });
    await rpc("queue", { memberId: member });
    const next = await rpc("acquire", { allocationPolicy: policy });
    assert.equal((next?.jobs as (Job & { allocationLost: unknown })[]).find(job => job.memberId === member)?.allocationLost, true);
});
