import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";
import type { BoostySubscriber } from "../_shared/boosty-api.ts";
import { decideBoostyEvidence } from "../_shared/boosty-evidence.ts";
import type { BoostyPolicy } from "../_shared/boosty-policy.ts";
import { createBotGuildMemberLookup } from "../_shared/nightly/discord.ts";
import { GatewayError } from "../_shared/nightly/http.ts";
import {
    BoostyAdapter,
    DiscordRolesAdapter,
    type EntitlementAdapter,
    Entitlements,
    type FundingAnswer,
    PatreonAdapter,
} from "../_shared/nightly-v2/entitlements.ts";
import { BOT_TOKEN, discordFetch, discordScript, PATREON_ROLE, singleConnectionDatabase } from "../nightly-gateway/test-harness.ts";
import { FRIEND, STRANGER, SUPPORTER } from "./test-harness.ts";

// The funding sources of nightly access v2: each adapter over the real Patreon and funding-provider migrations in
// PGlite (only `auth` is stubbed), and how their answers combine.

/** Every migration the Patreon role sync and the Boosty heads need, in order, as tests/boosty-membership.test.ts applies them. */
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
const POLICY: BoostyPolicy = {
    blog: "coop-team", qualifyingLevelIds: ["555"], minimumPrice: 500, priceField: "RUB", maximumDropFraction: 0.25, policyVersion: "boosty-paid-v1",
};
const POLLED_AT = "2026-12-20T12:00:00.000Z";
const ACTIVE: BoostySubscriber = {
    id: "4242", emailSha256: "e".repeat(64), subscribed: true, status: "active", offTime: null, blacklisted: false, levelId: "555", price: 500,
};
const HOUR_MS = 3_600_000;

let database: PGlite;

/** Creates a website account and returns its id. */
async function account(): Promise<string> {
    const id = crypto.randomUUID();
    await database.query("insert into auth.users(id) values ($1)", [id]);
    return id;
}

/** Creates an account whose Boosty head holds the given evidence, linked unless told otherwise. */
async function boostyAccount(evidence: unknown, linkState = "linked"): Promise<string> {
    const id = await account();
    await database.query("insert into public.membership_heads(account_id) values ($1)", [id]);
    await database.query("insert into public.membership_provider_heads(account_id, provider, link_state, evidence) values ($1, 'boosty', $2, $3)",
        [id, linkState, JSON.stringify(evidence)]);
    return id;
}

/** The evidence the real Boosty sync stores for a listed subscriber, or for one missing from a complete list. */
async function syncedEvidence(subscriber?: BoostySubscriber) {
    const head = { accountId: SUPPORTER, providerUserId: ACTIVE.id, linkGeneration: "1", absentSince: null, lost: false };
    return (await decideBoostyEvidence(POLICY, head, subscriber, POLLED_AT)).evidence;
}

/** The Boosty adapter so many hours after the evidence was read. */
function boostyAfter(hours: number): BoostyAdapter {
    return new BoostyAdapter(singleConnectionDatabase(database), () => Date.parse(POLLED_AT) + hours * HOUR_MS);
}

before(async () => {
    database = new PGlite();
    await database.exec(AUTH_STUB);
    for (const name of MEMBERSHIP_MIGRATIONS) {
        await database.exec(await readFile(new URL(`../../migrations/${name}.sql`, import.meta.url), "utf8"));
    }
});
after(async () => { await database.close(); });

test("Patreon qualifies an account with an eligible linked membership only", async () => {
    const [eligible, ineligible, none] = [await account(), await account(), await account()];
    await database.query("insert into patreon_roles.memberships(member_id, website_user_id, eligible) values (gen_random_uuid(), $1, true), (gen_random_uuid(), $2, false)",
        [eligible, ineligible]);
    const patreon = new PatreonAdapter(singleConnectionDatabase(database));
    assert.deepEqual([await patreon.check(eligible), await patreon.check(ineligible), await patreon.check(none)], ["funded", "unfunded", "unfunded"]);
});

test("a new Patreon link the role sync has not read yet is unavailable, for at most 10 minutes", async () => {
    const patreon = new PatreonAdapter(singleConnectionDatabase(database));
    // Links a Patreon account so many minutes ago, over a membership the previous link's sync read 11 minutes ago.
    const linkedAccount = async (patreonUserId: string, minutesAgo: number): Promise<string> => {
        const id = await account();
        await database.query("insert into patreon_roles.memberships(member_id, patreon_user_id, eligible, observed_at) values (gen_random_uuid(), $1, true, now() - interval '11 minutes')", [patreonUserId]);
        await database.query("insert into public.patreon_accounts(user_id, patreon_user_id, linked_at) values ($1, $2, now() - make_interval(mins => $3))", [id, patreonUserId, minutesAgo]);
        return id;
    };
    const relinked = await linkedAccount("7001", 9);
    assert.equal(await patreon.check(relinked), "unavailable", "relinked, read only before");
    const newPatron = await account();
    await database.query("insert into public.patreon_accounts(user_id, patreon_user_id) values ($1, '7002')", [newPatron]);
    assert.equal(await patreon.check(newPatron), "unavailable", "just linked, no membership row");

    await database.query("update patreon_roles.memberships set observed_at = now(), eligible = false where patreon_user_id = '7001'");
    assert.equal(await patreon.check(relinked), "unfunded", "read since, not eligible");
    await database.query("update patreon_roles.memberships set website_user_id = $1, eligible = true where patreon_user_id = '7001'", [relinked]);
    assert.equal(await patreon.check(relinked), "funded", "read since, eligible");
    assert.equal(await patreon.check(await linkedAccount("7003", 11)), "unfunded", "never read within the window");
});

test("Boosty funds any active paid level, and denies a loss confirmed however long ago, an unlinked head and an account without one", async () => {
    const boosty = boostyAfter(0);
    assert.equal(await boosty.check(await boostyAccount(await syncedEvidence(ACTIVE))), "funded", "a qualifying level");
    assert.equal(await boosty.check(await boostyAccount(await syncedEvidence({ ...ACTIVE, price: 100 }))), "funded", "a level below the hosting price");
    const lost = [
        { ...ACTIVE, subscribed: false, status: "inactive", offTime: "2026-12-19T12:00:00.000Z" },
        { ...ACTIVE, status: "paused" },
        { ...ACTIVE, blacklisted: true },
        { ...ACTIVE, price: 0 },
    ];
    for (const subscriber of lost) {
        const id = await boostyAccount(await syncedEvidence(subscriber));
        assert.deepEqual([await boosty.check(id), await boostyAfter(1000).check(id)], ["unfunded", "unfunded"], JSON.stringify(subscriber));
    }
    assert.equal(await boosty.check(await boostyAccount(await syncedEvidence(ACTIVE), "unlinked")), "unfunded", "an unlinked head");
    assert.equal(await boosty.check(await account()), "unfunded", "no head");
});

test("a Boosty level last verified over 48 hours ago, or at no readable time, is unavailable rather than funded for ever", async () => {
    const evidence = await syncedEvidence(ACTIVE);
    const id = await boostyAccount(evidence);
    assert.equal(await boostyAfter(48).check(id), "funded", "48 hours old");
    assert.equal(await boostyAfter(48.01).check(id), "unavailable", "older than 48 hours");
    for (const verifiedAt of [undefined, "yesterday"]) {
        assert.equal(await boostyAfter(0).check(await boostyAccount({ ...evidence, verifiedAt })), "unavailable", String(verifiedAt));
    }
});

test("Boosty evidence that is merely uncertain is unavailable, never a denial", async () => {
    const [{ stale }] = (await database.query<{ stale: object }>(
        `select public.membership_provider_empty_evidence('boosty') || '{"verification":"unknown","programId":"coop-team"}'::jsonb as stale`)).rows;
    const uncertain = { "a first absence": await syncedEvidence(), "an unreadable price": await syncedEvidence({ ...ACTIVE, price: null }), "a stale poll": stale };
    for (const [kind, evidence] of Object.entries(uncertain)) {
        assert.equal(await boostyAfter(0).check(await boostyAccount(evidence)), "unavailable", kind);
    }
});

test("Discord roles qualify an account with exactly one linked Discord identity holding a nightly role", async () => {
    const [supporterDiscord, friendDiscord] = ["987654321098765432", "876543210987654321"];
    const [supporter, friend, twoIdentities, none] = [await account(), await account(), await account(), await account()];
    await database.query("insert into auth.identities values ($1, 'discord', $4), ($2, 'discord', $5), ($3, 'discord', $4), ($3, 'discord', $5)",
        [supporter, friend, twoIdentities, supporterDiscord, friendDiscord]);
    const script = discordScript({ bot: { [supporterDiscord]: { roles: [PATREON_ROLE] }, [friendDiscord]: { roles: [] } } });
    const discord = new DiscordRolesAdapter(singleConnectionDatabase(database), createBotGuildMemberLookup(BOT_TOKEN, discordFetch(script)));

    const answers = [];
    for (const id of [supporter, friend, twoIdentities, none]) answers.push(await discord.check(id));
    assert.deepEqual(answers, ["funded", "unfunded", "unfunded", "unfunded"]);
    assert.equal(script.calls[0]!.headers.get("authorization"), `Bot ${BOT_TOKEN}`);
});

test("only Discord's Unknown Member or Unknown User means not in the guild; any other 404, like a removed bot's Unknown Guild, is a failed read", async () => {
    const script = discordScript();
    const lookup = createBotGuildMemberLookup(BOT_TOKEN, discordFetch(script));
    assert.equal(await lookup("987654321098765432"), null, "Unknown Member");
    script.botFailure = () => Response.json({ message: "Unknown User", code: 10013 }, { status: 404 });
    assert.equal(await lookup("987654321098765432"), null, "Unknown User");
    const others: [reply: () => Response, code?: number][] = [
        [() => Response.json({ message: "Unknown Guild", code: 10004 }, { status: 404 }), 10004],
        [() => new Response("not found", { status: 404 })],
    ];
    for (const [reply, code] of others) {
        script.botFailure = reply;
        await assert.rejects(lookup("987654321098765432"), (error) => error instanceof GatewayError
            && error.upstream?.upstream_status === 404 && error.upstream.upstream_code === code, String(code));
    }
});

test("a successful Discord reply holding JSON null is a failed read, never an account outside the guild", async () => {
    const lookup = createBotGuildMemberLookup(BOT_TOKEN, discordFetch(discordScript({ botFailure: () => Response.json(null) })));
    await assert.rejects(lookup("987654321098765432"), (error) => error instanceof GatewayError && error.code === "discord_response_invalid");
});

/** An adapter with a fixed answer, or one that fails with the given error. */
function source(name: string, answer: FundingAnswer | Error): EntitlementAdapter {
    return { name, check: async () => { if (answer instanceof Error) throw answer; return answer; } };
}

test("every source that failed or could not tell is logged, whether another source qualified or the answer is 503", async () => {
    const undecided = [
        source("discord-roles", new GatewayError(502, "discord_membership_required", { upstream_status: 403, upstream_code: 50001 })),
        source("boosty", "unavailable"),
        source("patreon", new TypeError("password authentication failed for user x")),
    ];
    const expected = [
        { event: "nightly_v2_entitlement_source_failed", adapter: "discord-roles", error: "discord_membership_required", upstream_status: 403, upstream_code: 50001 },
        { event: "nightly_v2_entitlement_unconfirmed", adapter: "boosty" },
        { event: "nightly_v2_entitlement_source_failed", adapter: "patreon", cause: "TypeError" },
    ];
    const logs: Record<string, unknown>[] = [];
    assert.equal(await new Entitlements([...undecided, source("yes", "funded")], (event) => logs.push(event)).qualifies(FRIEND), true);
    assert.deepEqual(logs.splice(0), expected);

    const denied = new Entitlements([...undecided, source("no", "unfunded")], (event) => logs.push(event)).qualifies(STRANGER);
    await assert.rejects(denied, (error) => error instanceof GatewayError && error.status === 503 && error.code === "entitlement_unavailable");
    assert.deepEqual(logs, expected);
});

test("a yes answers while another source is still pending, whose later failure is still logged", { timeout: 5_000 }, async () => {
    let fail!: (error: Error) => void;
    const slow: EntitlementAdapter = { name: "discord-roles", check: () => new Promise((_, reject) => { fail = reject; }) };
    const logs: Record<string, unknown>[] = [];
    assert.equal(await new Entitlements([slow, source("patreon", "funded")], (event) => logs.push(event)).qualifies(FRIEND), true);

    fail(new Error("discord_unreachable"));
    await nextTurn();
    assert.deepEqual(logs, [{ event: "nightly_v2_entitlement_source_failed", adapter: "discord-roles", cause: "Error", message: "discord_unreachable" }]);
});
