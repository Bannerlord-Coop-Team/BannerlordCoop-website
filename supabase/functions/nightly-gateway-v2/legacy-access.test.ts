import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { cryptoRandomBytes, randomSponsorCode, sha256 } from "../_shared/nightly/tokens.ts";
import {
    discordScript, FRIEND as discordFriend, gatewayHandler, installerRequest, PATREON_ROLE, seedDevice, seedGrant,
    seedSeat, seedSponsorSession, SPONSOR as discordSponsor, websiteRequest,
} from "../nightly-gateway/test-harness.ts";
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
    assert.equal((await db.query("select 1 from nightly_gateway_v2.sponsorships")).rows.length, 0);
    await db.query("update auth.identities set user_id = $1 where provider_id = $2", [OTHER, discordFriend]);
    assert.equal((await approve(OTHER, await start())).body.outcome, "sponsored-approved");
    assert.equal((await approve(FRIEND, await start())).body.outcome, "needs-sponsor");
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

test("a code replaced during a claim leaves the device waiting and no seat or download until a successful retry", async () => {
    const { script, park, claim, newCode, poll, legacy } = await legacyGrant();
    await link(SPONSOR, discordSponsor);
    const waiting = await park(FRIEND);
    let replacement: unknown;
    script.duringFundingCheck = async () => { replacement = await newCode(); };
    assert.equal((await claim(FRIEND, waiting.id, legacy)).body.error, "invalid_sponsor_code");
    const state = await db.query("select status from nightly_gateway_v2.device_sessions where id = $1", [waiting.id]);
    assert.deepEqual(state.rows, [{ status: "awaiting-sponsor" }]);
    for (const table of ["sponsorships", "download_sessions", "device_proofs"]) {
        assert.equal((await db.query(`select 1 from nightly_gateway_v2.${table}`)).rows.length, 0);
    }
    assert.equal((await claim(FRIEND, waiting.id, replacement)).body.outcome, "sponsored-approved");
    assert.equal((await poll(waiting)).status, 200);
    assert.equal((await db.query("select 1 from nightly_gateway_v2.sponsorships")).rows.length, 1);
    assert.equal((await db.query("select 1 from nightly_gateway_v2.download_sessions")).rows.length, 1);
});

test("an old script can redeem the old Discord code and a new website replacement", async () => {
    const { legacy, newCode } = await legacyGrant();
    await link(SPONSOR, discordSponsor);
    const { handler } = gatewayHandler(db, discordScript({
        bot: { [discordSponsor]: { roles: [PATREON_ROLE] } },
        websiteFunding: async (id) => id === SPONSOR ? "funded" : "unfunded",
    }));
    for (const friend of [discordFriend, "8".repeat(18)]) {
        const device = await seedDevice(db, { status: "awaiting-sponsor", discordUserId: friend, suffix: friend === discordFriend ? "A" : "B" });
        const claim = (code: unknown) => handler(websiteRequest("/sponsorship/claim", { device_id: device.id, sponsor_code: code }));
        const current = friend === discordFriend ? legacy : await newCode();
        if (current !== legacy) assert.equal((await claim(legacy)).status, 403);
        assert.equal((await claim(current)).status, 200);
        assert.equal((await handler(installerRequest("/v1/device/token", `device_code=${device.secret}`))).status, 200);
    }
    assert.equal((await db.query("select 1 from nightly_gateway_v2.download_sessions")).rows.length, 2);
});

test("sponsor unlink after redemption keeps a Discord code's seat with the original Discord sponsor", async () => {
    const { legacy, park, claim, script, poll } = await legacyGrant();
    await link(SPONSOR, discordSponsor);
    const device = await park(FRIEND);
    assert.equal((await claim(FRIEND, device.id, legacy)).status, 200);
    await db.query("delete from auth.identities where user_id = $1", [SPONSOR]);
    script.funded.delete(SPONSOR);
    assert.equal((await poll(device)).status, 200);
});

test("linked website funding preserves an unlinked sponsor's original seat after Discord role loss", async () => {
    const { legacy, park, claim, script, poll } = await legacyGrant();
    const device = await park(FRIEND);
    assert.equal((await claim(FRIEND, device.id, legacy)).status, 200);
    await link(SPONSOR, discordSponsor);
    script.funded.delete(discordSponsor);
    assert.equal((await poll(device)).status, 200);
    const session = await seedDevice(db, { status: "approved", discordUserId: discordSponsor, sponsorId: discordSponsor });
    const { handler } = gatewayHandler(db, discordScript({ websiteFunding: async () => "funded" }));
    assert.equal((await handler(installerRequest("/v1/device/token", `device_code=${session.secret}`))).status, 200);
    assert.equal((await db.query("select 1 from nightly_gateway_v2.sponsorships where revoked_at is null")).rows.length, 1);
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
        script.duringFundingCheck = async () => {
            script.duringFundingCheck = () => link(SPONSOR, discordSponsor);
        };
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
    assert.equal((await claim(FRIEND, waiting.id, legacy)).status, 503);
    assert.equal((await db.query("select 1 from nightly_gateway_v2.sponsorships")).rows.length, 0);
    assert.equal((await claim(FRIEND, waiting.id, legacy)).body.outcome, "sponsored-approved");
});

test("a website friend sponsored by an unlinked Discord member is visible and removable through either portal after linking", async () => {
    for (const fromWebsite of [true, false]) {
        const { legacy, park, claim, poll, website } = await legacyGrant();
        const device = await park(FRIEND);
        assert.equal((await claim(FRIEND, device.id, legacy)).status, 200);
        const session = await seedSponsorSession(db, discordSponsor);
        const { handler } = gatewayHandler(db, discordScript({
            bot: { [discordSponsor]: { roles: [PATREON_ROLE] } },
            websiteFunding: async () => "funded",
        }));
        const old = await handler(websiteRequest("/sponsor/portal", { session }));
        const listed = await old.json() as { seats: { discord_user_id: string }[] };
        const friendId = listed.seats[0]!.discord_user_id;
        assert.equal(friendId, FRIEND);
        await link(SPONSOR, discordSponsor);
        const modern = await website(SPONSOR, "/v2/sponsor/portal");
        assert.equal((modern.body.seats as { account_id: string }[])[0]!.account_id, friendId);
        if (fromWebsite) {
            assert.equal((await website(SPONSOR, "/v2/sponsor/remove", { account_id: friendId })).status, 200);
        } else {
            assert.equal((await handler(websiteRequest("/sponsor/remove", { session, discord_user_id: friendId }))).status, 204);
        }
        assert.equal((await poll(device)).status, 403);
        assert.equal((await db.query("select 1 from nightly_gateway_v2.sponsorships where revoked_at is null")).rows.length, 0);
    }
});

test("a delayed unfunded result cannot withdraw recovered funding or a replacement code and seat", async () => {
    for (const replace of [false, true]) {
        const { script, newCode, park, claim, holdings } = await legacyGrant();
        const old = await newCode();
        const first = await park(FRIEND);
        const next = await park(OTHER);
        script.funded.delete(SPONSOR);
        script.duringFundingCheck = async () => {
            script.funded.add(SPONSOR);
            if (replace) {
                assert.equal((await claim(OTHER, next.id, await newCode())).status, 200);
                script.funded.delete(SPONSOR); // Isolate the row-version guard from the final funding check.
            }
        };
        assert.equal((await claim(FRIEND, first.id, old)).status, 503);
        assert.deepEqual(await holdings(), { seats: replace ? 1 : 0, codes: 1, downloads: 0 });
    }
});
