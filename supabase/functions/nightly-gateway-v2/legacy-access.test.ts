import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { cryptoRandomBytes, randomSponsorCode, sha256 } from "../_shared/nightly/tokens.ts";
import { FRIEND as discordFriend, seedGrant, seedSeat, SPONSOR as discordSponsor } from "../nightly-gateway/test-harness.ts";
import { createV2Database, FRIEND, OTHER, SPONSOR, v2Gateway } from "./test-harness.ts";

let db: PGlite;
before(async () => { db = await createV2Database(); });
after(async () => { await db?.close(); });

async function link(account: string, discord: string) {
    await db.query("insert into auth.identities values ($1, 'discord', $2)", [account, discord]);
}

async function legacyGrant() {
    const gateway = await v2Gateway(db);
    gateway.script.funded.add(discordSponsor);
    const legacy = randomSponsorCode(cryptoRandomBytes);
    await seedGrant(db, discordSponsor, legacy);
    return { ...gateway, legacy };
}

test("a friend proves their Discord seat without the sponsor ever creating a website account", async () => {
    const { start, approve, script, poll } = await legacyGrant();
    await seedSeat(db, discordSponsor, discordFriend);
    const waiting = await start();
    assert.equal((await approve(FRIEND, waiting)).body.outcome, "needs-sponsor");
    await link(FRIEND, discordFriend);
    script.unreadable.add(discordSponsor);
    assert.equal((await approve(FRIEND, waiting)).status, 503);
    script.unreadable.clear();
    assert.equal((await approve(FRIEND, waiting)).body.outcome, "sponsored-approved");
    script.unreadable.add(discordSponsor);
    assert.equal((await poll(waiting)).status, 503);
    script.unreadable.clear();
    assert.equal((await poll(waiting)).status, 200);
    assert.equal((await db.query("select 1 from auth.users")).rows.length, 0);
    assert.equal((await db.query("select 1 from nightly_gateway_v2.discord_sponsors")).rows.length, 1);
    assert.equal((await db.query("select 1 from nightly_gateway_v2.sponsorships")).rows.length, 1);

    await db.query("update auth.identities set user_id = $1 where provider_id = $2", [OTHER, discordFriend]);
    assert.equal((await approve(OTHER, await start())).body.outcome, "needs-sponsor", "a changed login cannot copy the same seat");
});

test("redeeming an old code on the website spends a v2 seat and rechecks funding at issue", async () => {
    const { park, claim, poll, script, legacy } = await legacyGrant();
    const waiting = await park(FRIEND);
    script.unreadable.add(discordSponsor);
    assert.equal((await claim(FRIEND, waiting.id, legacy)).status, 503);
    script.unreadable.clear();
    assert.equal((await claim(FRIEND, waiting.id, ` ${legacy.toLowerCase()} `)).body.outcome, "sponsored-approved");
    assert.equal((await claim(FRIEND, waiting.id, legacy)).status, 200);
    assert.equal((await db.query("select 1 from nightly_gateway.sponsorships")).rows.length, 0);
    assert.equal((await db.query("select 1 from nightly_gateway_v2.sponsorships")).rows.length, 1);
    script.funded.delete(discordSponsor);
    assert.equal((await poll(waiting)).status, 403);
    assert.equal((await db.query("select 1 from nightly_gateway_v2.download_sessions")).rows.length, 0);
    assert.equal((await db.query("select 1 from nightly_gateway.supporter_grants where code_retired_at is not null")).rows.length, 1);
});

test("later linking combines reservations and rotation retires both old codes without displacing anyone", async () => {
    const { park, claim, newCode, start, approve, poll, legacy } = await legacyGrant();
    const previous = await newCode();
    const device = await park(FRIEND);
    assert.equal((await claim(FRIEND, device.id, legacy)).status, 200);
    await link(SPONSOR, discordSponsor);
    const other = await park(OTHER);
    const replacement = await newCode();
    for (const code of [legacy, previous]) assert.equal((await claim(OTHER, other.id, code)).body.error, "invalid_sponsor_code");
    assert.equal((await claim(OTHER, other.id, replacement)).body.outcome, "sponsored-approved");
    assert.equal((await poll(device)).status, 200);
    assert.equal((await approve(FRIEND, await start())).body.outcome, "sponsored-approved");
    const grants = await db.query("select 1 from nightly_gateway.supporter_grants where sponsor_code_hash = $1 and code_retired_at is not null",
        [await sha256(legacy)]);
    assert.equal(grants.rows.length, 1);
});

test("rotation during a legacy claim rolls back device approval and seat together", async () => {
    const { script, park, claim, newCode, holdings, legacy } = await legacyGrant();
    await link(SPONSOR, discordSponsor);
    const waiting = await park(FRIEND);
    script.duringFundingCheck = () => newCode();
    assert.equal((await claim(FRIEND, waiting.id, legacy)).body.error, "invalid_sponsor_code");
    assert.equal((await holdings())?.seats, 0);
    assert.equal((await claim(FRIEND, waiting.id, await newCode())).body.outcome, "sponsored-approved");
});

test("ambiguous hashes and self-sponsorship do not authorize an installer", async () => {
    const { park, claim, holdings, legacy } = await legacyGrant();
    const waiting = await park(FRIEND);
    await db.query("insert into nightly_gateway_v2.sponsor_codes values ($1, $2, 1)", [SPONSOR, await sha256(legacy)]);
    assert.equal((await claim(FRIEND, waiting.id, legacy)).body.error, "invalid_sponsor_code");
    await db.query("update nightly_gateway_v2.sponsor_codes set revoked_at = 2");
    await link(FRIEND, discordSponsor);
    assert.equal((await claim(FRIEND, waiting.id, legacy)).body.error, "invalid_sponsor_code");
    assert.equal((await holdings())?.seats, 0);
});

test("a link changing during an unsuccessful funding check leaves the original grant and seat intact", async () => {
    const { script, start, approve } = await legacyGrant();
    await link(FRIEND, discordFriend);
    await seedSeat(db, discordSponsor, discordFriend);
    script.funded.delete(discordSponsor);
    script.duringFundingCheck = async () => {
        script.duringFundingCheck = () => link(SPONSOR, discordSponsor);
    };
    const device = await start();
    assert.equal((await approve(FRIEND, device)).status, 503);
    assert.equal((await approve(FRIEND, device)).body.outcome, "sponsored-approved");
    assert.equal((await db.query("select 1 from nightly_gateway.supporter_grants where revoked_at is null")).rows.length, 1);
});

test("linking during funding cannot transfer a legacy code claim between sponsors", async () => {
    const { script, park, claim, legacy } = await legacyGrant();
    const waiting = await park(FRIEND);
    script.duringFundingCheck = () => link(SPONSOR, discordSponsor);
    assert.equal((await claim(FRIEND, waiting.id, legacy)).body.error, "invalid_sponsor_code");
    assert.equal((await db.query("select 1 from nightly_gateway_v2.sponsorships")).rows.length, 0);
    assert.equal((await claim(FRIEND, waiting.id, legacy)).body.outcome, "sponsored-approved");
});
