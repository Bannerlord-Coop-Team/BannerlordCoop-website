import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { GatewayError } from "../_shared/nightly/http.ts";
import { sha256 } from "../_shared/nightly/tokens.ts";
import type { AccountDirectory } from "../_shared/nightly-v2/accounts.ts";
import { BoostyAdapter, DiscordRolesAdapter, type EntitlementAdapter, Entitlements, PatreonAdapter } from "../_shared/nightly-v2/entitlements.ts";
import { createNightlyGatewayV2Handler } from "../_shared/nightly-v2/gateway.ts";
import { body, createGatewayDatabase, NOW, PATREON_ROLE, rows, singleConnectionDatabase, WEBSITE_KEY } from "../nightly-gateway/test-harness.ts";

// Nightly access v2 (nightly-gateway/V2_CONTRACT.md) over the real migrations in PGlite, with scripted accounts and funding.

const SUPPORTER = "11111111-1111-4111-8111-111111111111";
const FRIEND = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const V2_TABLES = ["download_sessions", "device_sessions", "sponsorships", "sponsor_codes"];

let database: PGlite;
/** Accounts the scripted funding source qualifies; tests add and remove sponsors to model lapses. */
const funded = new Set<string>();
let fundingFails = false;

/** A funding source answering from `funded`, or failing when `fundingFails` is set. */
const scriptedFunding: EntitlementAdapter = {
    name: "scripted",
    qualifies: async (accountId) => {
        if (fundingFails) throw new Error("source_down");
        return funded.has(accountId);
    },
};

/** Accounts whose bearer token is `Bearer <account id>`; labels are fixed. */
const accounts: AccountDirectory = {
    authenticate: async (authorization) => {
        const accountId = authorization?.match(/^Bearer ([0-9a-f-]{36})$/u)?.[1];
        if (accountId === undefined) throw new GatewayError(401, "unauthorized");
        return accountId;
    },
    labels: async (ids) => new Map(ids.map((id) => [id, id === FRIEND ? "Friend" : null])),
};

/** A v2 handler over the shared database, scripted accounts and funding, at the fixed test clock. */
function handler() {
    return createNightlyGatewayV2Handler({
        websiteKey: WEBSITE_KEY,
        database: singleConnectionDatabase(database),
        accounts,
        entitlements: new Entitlements([scriptedFunding], () => {}),
        clock: () => NOW * 1000,
        log: () => {},
    });
}

/** An installer call as the Worker forwards it. */
function installer(path: string, form = ""): Request {
    return new Request(`https://example.supabase.co/functions/v1/nightly-gateway-v2${path}`, {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form,
    });
}

/** A website call for a signed-in account (or none), with the website key unless told otherwise. */
function website(path: string, payload: unknown, accountId: string | null, key: string | null = WEBSITE_KEY): Request {
    const headers = new Headers({ "content-type": "application/json" });
    if (key !== null) headers.set("x-nightly-website-key", key);
    if (accountId !== null) headers.set("authorization", `Bearer ${accountId}`);
    return new Request(`http://localhost/nightly-gateway-v2${path}`, { method: "POST", headers, body: JSON.stringify(payload) });
}

/** Starts an installer device session and returns its codes. */
async function startDevice(gateway: (request: Request) => Promise<Response>) {
    const started = await gateway(installer("/v2/device/sessions", "client=installer"));
    assert.equal(started.status, 201);
    return await body(started) as { device_code: string; user_code: string };
}

/** Polls the installer's token route once. */
function poll(gateway: (request: Request) => Promise<Response>, deviceCode: string) {
    return gateway(installer("/v2/device/token", `device_code=${deviceCode}`));
}

/** Seeds a sponsor code for a sponsor and returns it. */
async function seedSponsorCode(sponsorId: string, code = "ABCD-EFGH-JKLM"): Promise<string> {
    await database.query("insert into nightly_gateway_v2.sponsor_codes (supporter_account_id, code_hash, updated_at) values ($1, $2, $3)",
        [sponsorId, await sha256(code), NOW - 10]);
    return code;
}

before(async () => { database = await createGatewayDatabase(); });
after(async () => { await database.close(); });
beforeEach(async () => {
    funded.clear();
    fundingFails = false;
    await database.exec(`truncate ${V2_TABLES.map((table) => `nightly_gateway_v2.${table}`).join(", ")} cascade`);
});

test("a funded account's code is approved and trades for exactly one 1-hour download token", async () => {
    funded.add(SUPPORTER);
    const gateway = handler();
    const device = await startDevice(gateway);
    assert.equal((await poll(gateway, device.device_code)).status, 428);

    const approved = await gateway(website("/v2/device/approve", { user_code: device.user_code.toLowerCase() }, SUPPORTER));
    assert.deepEqual(await body(approved), { outcome: "approved" });
    const issued = await poll(gateway, device.device_code);
    const token = await body(issued);
    assert.equal(issued.status, 200);
    assert.equal(token.token_type, "Bearer");
    assert.equal(token.expires_in, 3600);
    const [session] = await rows<{ account_id: string; sponsor_account_id: string; expires_at: number }>(database,
        "select account_id::text, sponsor_account_id::text, expires_at from nightly_gateway_v2.download_sessions where token_hash = $1",
        [await sha256(token.access_token as string)]);
    assert.deepEqual(session, { account_id: SUPPORTER, sponsor_account_id: SUPPORTER, expires_at: NOW + 3600 });
    assert.equal((await poll(gateway, device.device_code)).status, 409);
});

test("an unfunded account redeems a funded sponsor's code, taking a seat that approves later codes without one", async () => {
    funded.add(SUPPORTER);
    const code = await seedSponsorCode(SUPPORTER);
    const gateway = handler();
    const first = await startDevice(gateway);
    const parked = await body(await gateway(website("/v2/device/approve", { user_code: first.user_code }, FRIEND)));
    assert.equal(parked.outcome, "needs-sponsor");
    assert.equal(parked.previous_sponsor_revoked, false);

    const claimed = await gateway(website("/v2/sponsorship/claim", { device_id: parked.device_id, sponsor_code: code.toLowerCase() }, FRIEND));
    assert.deepEqual(await body(claimed), { outcome: "sponsored-approved" });
    assert.equal((await poll(gateway, first.device_code)).status, 200);

    const second = await startDevice(gateway);
    assert.deepEqual(await body(await gateway(website("/v2/device/approve", { user_code: second.user_code }, FRIEND))), { outcome: "sponsored-approved" });
});

test("declining a parked device makes the installer's next poll 403 funding_required", async () => {
    const gateway = handler();
    const device = await startDevice(gateway);
    const parked = await body(await gateway(website("/v2/device/approve", { user_code: device.user_code }, FRIEND)));
    assert.equal((await gateway(website("/v2/device/decline", { device_id: parked.device_id }, STRANGER))).status, 400);

    assert.deepEqual(await body(await gateway(website("/v2/device/decline", { device_id: parked.device_id }, FRIEND))), { outcome: "declined" });
    const refused = await poll(gateway, device.device_code);
    assert.equal(refused.status, 403);
    assert.equal((await body(refused)).error, "funding_required");
});

test("a device parked for one account can't be approved or claimed by another", async () => {
    funded.add(SUPPORTER);
    const code = await seedSponsorCode(SUPPORTER);
    const gateway = handler();
    const device = await startDevice(gateway);
    const parked = await body(await gateway(website("/v2/device/approve", { user_code: device.user_code }, FRIEND)));

    assert.equal((await gateway(website("/v2/device/approve", { user_code: device.user_code }, STRANGER))).status, 400);
    const stolen = await gateway(website("/v2/sponsorship/claim", { device_id: parked.device_id, sponsor_code: code }, STRANGER));
    assert.equal((await body(stolen)).error, "expired");
});

test("a sponsor whose funding ended loses seats, code and downloads, and their friend's code is refused at token time", async () => {
    funded.add(SUPPORTER);
    const code = await seedSponsorCode(SUPPORTER);
    const gateway = handler();
    const device = await startDevice(gateway);
    const parked = await body(await gateway(website("/v2/device/approve", { user_code: device.user_code }, FRIEND)));
    await gateway(website("/v2/sponsorship/claim", { device_id: parked.device_id, sponsor_code: code }, FRIEND));
    funded.delete(SUPPORTER);

    const refused = await poll(gateway, device.device_code);
    assert.equal((await body(refused)).error, "funding_required");
    assert.deepEqual(await rows(database, "select 1 from nightly_gateway_v2.sponsorships"), []);
    assert.deepEqual(await rows(database, "select 1 from nightly_gateway_v2.sponsor_codes"), []);

    const again = await startDevice(gateway);
    const reparked = await body(await gateway(website("/v2/device/approve", { user_code: again.user_code }, FRIEND)));
    assert.equal(reparked.outcome, "needs-sponsor");
});

test("a seat held under another still-funded sponsor is 409 already_sponsored; the eleventh seat is 409 seats_full", async () => {
    funded.add(SUPPORTER).add(STRANGER);
    const code = await seedSponsorCode(SUPPORTER);
    const gateway = handler();
    const device = await startDevice(gateway);
    const parked = await body(await gateway(website("/v2/device/approve", { user_code: device.user_code }, FRIEND)));
    await database.query("insert into nightly_gateway_v2.sponsorships values ($1, $2, $3)", [STRANGER, FRIEND, NOW - 5]);
    const taken = await gateway(website("/v2/sponsorship/claim", { device_id: parked.device_id, sponsor_code: code }, FRIEND));
    assert.equal((await body(taken)).error, "already_sponsored");

    await database.query("delete from nightly_gateway_v2.sponsorships");
    for (let seat = 0; seat < 10; seat++) {
        await database.query("insert into nightly_gateway_v2.sponsorships values ($1, $2, $3)",
            [SUPPORTER, `44444444-4444-4444-8444-${seat.toString().padStart(12, "0")}`, NOW - 5]);
    }
    const full = await gateway(website("/v2/sponsorship/claim", { device_id: parked.device_id, sponsor_code: code }, FRIEND));
    assert.equal((await body(full)).error, "seats_full");
});

test("the sponsor portal lists labelled seats, issues replacing codes, removes seats, and refuses unfunded accounts", async () => {
    funded.add(SUPPORTER);
    await database.query("insert into nightly_gateway_v2.sponsorships values ($1, $2, $3)", [SUPPORTER, FRIEND, NOW - 5]);
    const gateway = handler();

    const portal = await body(await gateway(website("/v2/sponsor/portal", {}, SUPPORTER)));
    assert.deepEqual(portal, { seats: [{ account_id: FRIEND, label: "Friend", created_at: NOW - 5 }], seat_limit: 10 });
    const first = (await body(await gateway(website("/v2/sponsor/code", {}, SUPPORTER)))).sponsor_code as string;
    const second = (await body(await gateway(website("/v2/sponsor/code", {}, SUPPORTER)))).sponsor_code as string;
    assert.match(second, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/u);
    assert.deepEqual(await rows(database, "select code_hash from nightly_gateway_v2.sponsor_codes"), [{ code_hash: await sha256(second) }]);
    assert.notEqual(first, second);

    assert.deepEqual(await body(await gateway(website("/v2/sponsor/remove", { account_id: FRIEND }, SUPPORTER))), { removed: true });
    assert.deepEqual(await rows(database, "select 1 from nightly_gateway_v2.sponsorships"), []);
    assert.equal((await body(await gateway(website("/v2/sponsor/portal", {}, FRIEND)))).error, "funding_required");
});

test("website routes need both the website key and a signed-in account", async () => {
    const gateway = handler();
    assert.equal((await gateway(website("/v2/sponsor/portal", {}, SUPPORTER, null))).status, 401);
    assert.equal((await gateway(website("/v2/sponsor/portal", {}, SUPPORTER, "x".repeat(48)))).status, 401);
    assert.equal((await gateway(website("/v2/sponsor/portal", {}, null))).status, 401);
    assert.equal((await gateway(website("/v2/nope", {}, SUPPORTER))).status, 404);
});

test("an unreadable funding source is 503 entitlement_unavailable, never a denial", async () => {
    fundingFails = true;
    const gateway = handler();
    const device = await startDevice(gateway);
    const refused = await gateway(website("/v2/device/approve", { user_code: device.user_code }, FRIEND));
    assert.equal(refused.status, 503);
    assert.equal((await body(refused)).error, "entitlement_unavailable");
    assert.deepEqual(await rows(database, "select status from nightly_gateway_v2.device_sessions"), [{ status: "pending" }]);

    const failing: EntitlementAdapter = { name: "down", qualifies: () => Promise.reject(new Error("down")) };
    const yes: EntitlementAdapter = { name: "yes", qualifies: async () => true };
    assert.equal(await new Entitlements([failing, yes], () => {}).qualifies(FRIEND), true);
});

test("adapters read Patreon eligibility, an active paid Boosty level, and the linked Discord account's roles", async () => {
    await database.exec(`
        create schema if not exists patreon_roles; create schema if not exists auth;
        create table if not exists patreon_roles.memberships (website_user_id uuid, eligible boolean);
        create table if not exists public.membership_provider_heads (account_id uuid, provider text, link_state text, evidence jsonb);
        create table if not exists auth.identities (user_id uuid, provider text, provider_id text);
        truncate patreon_roles.memberships, public.membership_provider_heads, auth.identities;`);
    await database.query("insert into patreon_roles.memberships values ($1, true), ($2, false)", [SUPPORTER, FRIEND]);
    await database.query(`insert into public.membership_provider_heads values
        ($1, 'boosty', 'linked', '{"verification":"nonqualifying","tierIds":["7"]}'),
        ($2, 'boosty', 'linked', '{"verification":"nonqualifying","tierIds":[]}')`, [SUPPORTER, FRIEND]);
    await database.query("insert into auth.identities values ($1, 'discord', '987654321098765432'), ($2, 'discord', '876543210987654321')",
        [SUPPORTER, FRIEND]);
    const db = singleConnectionDatabase(database);
    const roles: Record<string, string[]> = { "987654321098765432": [PATREON_ROLE], "876543210987654321": [] };

    assert.deepEqual(await Promise.all([SUPPORTER, FRIEND, STRANGER].map((id) => new PatreonAdapter(db).qualifies(id))), [true, false, false]);
    assert.deepEqual(await Promise.all([SUPPORTER, FRIEND, STRANGER].map((id) => new BoostyAdapter(db).qualifies(id))), [true, false, false]);
    const discord = new DiscordRolesAdapter(db, async (discordUserId) => ({ roles: roles[discordUserId] }));
    assert.deepEqual(await Promise.all([SUPPORTER, FRIEND, STRANGER].map((id) => discord.qualifies(id))), [true, false, false]);
});
