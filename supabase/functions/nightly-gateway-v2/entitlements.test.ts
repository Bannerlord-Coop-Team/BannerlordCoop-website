import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { BoostySubscriber } from "../_shared/boosty-api.ts";
import { decideBoostyEvidence } from "../_shared/boosty-evidence.ts";
import type { BoostyPolicy } from "../_shared/boosty-policy.ts";
import {
    BoostyAdapter, DiscordRolesAdapter, type EntitlementAdapter, Entitlements, type FundingAnswer, PatreonAdapter,
} from "../_shared/nightly-v2/entitlements.ts";
import { BOT_TOKEN, discordFetch, discordScript, noLog, PATREON_ROLE, singleConnectionDatabase } from "../nightly-gateway/test-harness.ts";

// How each funding source reads its evidence, over the real Patreon and Boosty migrations (only `auth` is stubbed).

const MEMBERSHIP_MIGRATIONS = [
    "20260907212654_create_patreon_links", "20260907220000_patreon_website_roles", "20260907230000_atomic_live_console_assignments",
    "202609080002_membership_onboarding", "202609080003_membership_role_locking", "20260908030000_patreon_event_reconciliation",
    "20260910200000_membership_receipt_claims", "202609110001_edge_owned_link_commit", "20260919010000_actionable_patreon_retries",
    "202609220001_patreon_allocation_webhooks", "202609280003_account_owned_membership", "202609280006_membership_paid_access_end",
    "202610020001_membership_allocation_usd20", "20261009170000_patreon_creator_token_refresh", "20261112090000_membership_funding_providers",
    "20261112090100_boosty_membership_adapter", "20261123000000_membership_price_and_loss_breaker",
];
const AUTH_STUB = `create role anon; create role authenticated; create role service_role; create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, deleted_at timestamptz,
        banned_until timestamptz, raw_app_meta_data jsonb default '{}', updated_at timestamptz default now());
    create table auth.identities(user_id uuid references auth.users(id), provider text, provider_id text);`;

let database: PGlite;

/** Creates a website account and returns its id. */
async function account(): Promise<string> {
    const id = crypto.randomUUID();
    await database.query("insert into auth.users(id) values ($1)", [id]);
    return id;
}

/** Checks a table of cases: each builds an account, which the adapter must answer as stated. */
async function assertAnswers(adapter: EntitlementAdapter, cases: [name: string, build: () => Promise<string>, answer: FundingAnswer][]) {
    // Through Entitlements, which turns a failed read into "unavailable".
    for (const [name, build, answer] of cases) assert.equal(await new Entitlements([adapter], noLog).check(await build()), answer, name);
}

before(async () => {
    database = new PGlite();
    await database.exec(AUTH_STUB);
    for (const name of MEMBERSHIP_MIGRATIONS) {
        await database.exec(await readFile(new URL(`../../migrations/${name}.sql`, import.meta.url), "utf8"));
    }
});
after(async () => { await database?.close(); });

test("Patreon funds any paid tier, keeps a patron whose loss the sync distrusts, and can't tell about a patron it hasn't read", async () => {
    let lastPatreonId = 7000;
    // An account that linked Patreon, and whose membership the sync read, so many minutes ago (null: never), with its evidence.
    const linked = (linkedAgo: number | null, readAgo: number | null, eligible = false, verification?: string, tierIds: string[] = []) => async () => {
        const paidAccessEndedAt = verification === "nonqualifying" ? "2026-12-01T00:00:00.000Z" : null;
        const [id, patreonId] = [await account(), String(lastPatreonId += 1)];
        if (linkedAgo !== null) {
            await database.query("insert into public.patreon_accounts(user_id, patreon_user_id, linked_at) values ($1, $2, now() - make_interval(mins => $3))",
                [id, patreonId, linkedAgo]);
        }
        if (verification !== undefined) {
            await database.query(`insert into public.membership_heads(account_id, patreon_user_id, link_generation, revision, link_state, evidence)
                values ($1, $2, 1, 1, 'linked', public.membership_empty_evidence() || $3::jsonb)`, [id, patreonId, JSON.stringify({ verification, tierIds, paidAccessEndedAt })]);
        }
        if (linkedAgo === null || readAgo === null) return id;
        // A read from before the link doesn't name this account yet.
        await database.query(`insert into patreon_roles.memberships(member_id, patreon_user_id, website_user_id, eligible, observed_at)
            values (gen_random_uuid(), $1, $2, $3, now() - make_interval(mins => $4))`, [patreonId, readAgo > linkedAgo ? null : id, eligible, readAgo]);
        return id;
    };
    await database.query("insert into patreon_roles.sync_state(campaign_id, tier_id, allocation_policy) values ('1', '20', $1)",
        [JSON.stringify({ qualifyingTierIds: ["20", "50"] })]);
    await assertAnswers(new PatreonAdapter(singleConnectionDatabase(database)), [
        ["no link", linked(null, null), "unfunded"],
        ["eligible", linked(60, 5, true), "funded"],
        ["not eligible", linked(60, 5), "unfunded"],
        ["just linked, never read", linked(9, null), "unavailable"],
        ["just linked, read only before", linked(9, 20, true), "unavailable"],
        ["just linked and read, not eligible", linked(9, 5), "unfunded"],
        ["linked 11 minutes ago, never a patron", linked(11, null, false, "review_required"), "unfunded"],
        ["linked 11 minutes ago, a patron last read before", linked(11, 20), "unavailable"],
        ["a loss the sync withheld, or a higher tier", linked(60, 5, false, "qualifying", ["50"]), "funded"],
        ["a paid tier below $20", linked(60, 5, false, "nonqualifying", ["5"]), "funded"],
        ["the free tier", linked(60, 5, false, "review_required", ["1"]), "unfunded"],
        ["a refunded or declined $20 tier", linked(60, 5, false, "nonqualifying", ["20"]), "unfunded"],
        ["a patron whose missing tier needs review", linked(60, 5, false, "review_required"), "unavailable"],
        ["a confirmed loss", linked(60, 5, false, "nonqualifying"), "unfunded"],
    ]);
});

test("Boosty funds an active paid level for 48 hours, denies only a confirmed end, and otherwise can't tell", async () => {
    const policy: BoostyPolicy = {
        blog: "coop-team", qualifyingLevelIds: ["555"], minimumPrice: 500, priceField: "RUB", maximumDropFraction: 0.25, policyVersion: "boosty-paid-v1",
    };
    const active: BoostySubscriber = {
        id: "4242", emailSha256: "e".repeat(64), subscribed: true, status: "active", offTime: null, blacklisted: false, levelId: "555", price: 500,
    };
    // An account holding the evidence the real sync stored so many hours ago for this subscriber (undefined: not listed).
    const synced = (subscriber: BoostySubscriber | undefined, hoursAgo = 1, linkState = "linked") => async () => {
        const id = await account();
        const head = { accountId: id, providerUserId: active.id, linkGeneration: "1", absentSince: null, lost: false };
        const { evidence } = await decideBoostyEvidence(policy, head, subscriber, new Date(Date.now() - hoursAgo * 3_600_000).toISOString());
        await database.query("insert into public.membership_heads(account_id) values ($1)", [id]);
        await database.query("insert into public.membership_provider_heads(account_id, provider, link_state, evidence) values ($1, 'boosty', $2, $3)",
            [id, linkState, JSON.stringify(evidence)]);
        return id;
    };
    await assertAnswers(new BoostyAdapter(singleConnectionDatabase(database)), [
        ["no head", account, "unfunded"],
        ["active", synced(active), "funded"],
        ["active below the hosting price", synced({ ...active, price: 100 }), "funded"],
        ["active, verified 47 hours ago", synced(active, 47), "funded"],
        ["active, verified 49 hours ago", synced(active, 49), "unavailable"],
        ["unlinked", synced(active, 1, "unlinked"), "unfunded"],
        ["paused", synced({ ...active, status: "paused" }), "unfunded"],
        ["paused long ago", synced({ ...active, status: "paused" }, 1000), "unfunded"],
        ["a free level", synced({ ...active, price: 0 }), "unfunded"],
        ["missing from the list once", synced(undefined), "unavailable"],
        ["an unreadable price", synced({ ...active, price: null }), "unavailable"],
    ]);
});

test("Discord funds one linked identity with a nightly role, and only Discord's own not-a-member replies deny", async () => {
    const [supporter, stranger] = ["987654321098765432", "876543210987654321"];
    const script = discordScript({ bot: { [supporter]: { roles: [PATREON_ROLE] } } });
    const linked = (...discordIds: string[]) => async () => {
        const id = await account();
        for (const discordId of discordIds) await database.query("insert into auth.identities values ($1, 'discord', $2)", [id, discordId]);
        return id;
    };
    // The supporter's account, while Discord answers every lookup with this reply.
    const answering = (status: number, reply: unknown) => async () => {
        script.botFailure = () => Response.json(reply, { status });
        return linked(supporter)();
    };
    await assertAnswers(new DiscordRolesAdapter(singleConnectionDatabase(database), BOT_TOKEN, discordFetch(script)), [
        ["no identity", linked(), "unfunded"],
        ["a supporter role", linked(supporter), "funded"],
        ["two identities", linked(supporter, stranger), "unfunded"],
        ["Unknown Member", linked(stranger), "unfunded"],
        ["Unknown User", answering(404, { code: 10013 }), "unfunded"],
        ["no nightly role", answering(200, { roles: [] }), "unfunded"],
        ["Unknown Guild, as when the bot was removed", answering(404, { code: 10004 }), "unavailable"],
        ["an empty reply", answering(200, null), "unavailable"],
        ["an outage", answering(503, {}), "unavailable"],
    ]);
});
