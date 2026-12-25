import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { cryptoRandomBytes, randomSponsorCode, sha256 } from "../_shared/nightly/tokens.ts";
import {
    FRIEND as discordFriend, NOW, OTHER_SPONSOR, seedDownloadSession, seedGrant, seedSeat, SPONSOR as discordSponsor,
} from "../nightly-gateway/test-harness.ts";
import { createV2Database, FRIEND, OTHER, SPONSOR, v2Gateway } from "./test-harness.ts";

let db: PGlite;
before(async () => { db = await createV2Database(); });
after(async () => { await db?.close(); });

async function linkedPair() {
    const gateway = await v2Gateway(db);
    const code = await gateway.newCode();
    await db.query("insert into auth.identities values ($1, 'discord', $2), ($3, 'discord', $4)",
        [SPONSOR, discordSponsor, FRIEND, discordFriend]);
    await seedGrant(db, discordSponsor, "LEGACY");
    await seedSeat(db, discordSponsor, discordFriend);
    return { ...gateway, code };
}

test("the single-connection harness admits one of two queued requests for the tenth seat", async () => {
    const { park, claim, newCode, holdings } = await v2Gateway(db);
    const code = await newCode();
    await db.query("insert into auth.identities values ($1, 'discord', $2)", [SPONSOR, discordSponsor]);
    await seedGrant(db, discordSponsor);
    for (let i = 0; i < 9; i++) await seedSeat(db, discordSponsor, "9".repeat(16) + i);
    const first = await park(FRIEND);
    const second = await park(OTHER);
    const results = await Promise.all([claim(FRIEND, first.id, code), claim(OTHER, second.id, code)]);
    assert.deepEqual(results.map((reply) => reply.status).sort(), [200, 409]);
    assert.equal(results.find((reply) => reply.status === 409)?.body.error, "seats_full");
    assert.equal((await holdings())?.seats, 1);
});

test("a historical pair counts twice and linking above ten preserves every seat", async () => {
    const { approve, start, poll, holdings, park, claim, code } = await linkedPair();
    await db.query("insert into nightly_gateway_v2.sponsorships values ($1, $2, 1)", [SPONSOR, FRIEND]);
    await db.query("insert into nightly_gateway_v2.sponsorships select $1, gen_random_uuid(), 1 from generate_series(1, 8)", [SPONSOR]);
    const parked = await park(OTHER);
    assert.equal((await claim(OTHER, parked.id, code)).body.error, "seats_full");
    await db.query("insert into nightly_gateway_v2.sponsorships values ($1, gen_random_uuid(), 1)", [SPONSOR]);
    const device = await start();
    assert.equal((await approve(FRIEND, device)).body.outcome, "sponsored-approved");
    assert.equal((await poll(device)).status, 200);
    assert.equal((await holdings())?.seats, 10);
    assert.equal((await db.query("select 1 from nightly_gateway.sponsorships where revoked_at is null")).rows.length, 1);
});

test("friend unlink and relink transfer use of the Discord identity without copying a seat", async () => {
    const { approve, start, poll, holdings, park } = await linkedPair();
    const old = await start();
    assert.equal((await approve(FRIEND, old)).body.outcome, "sponsored-approved");
    await db.query("delete from auth.identities where user_id = $1", [FRIEND]);
    await park(FRIEND);
    await db.query("insert into auth.identities values ($1, 'discord', $2)", [OTHER, discordFriend]);
    assert.equal((await poll(old)).status, 503);
    const next = await start();
    assert.equal((await approve(OTHER, next)).body.outcome, "sponsored-approved");
    assert.equal((await poll(next)).status, 200);
    assert.equal((await holdings())?.seats, 0);
});

test("sponsor relink invalidates a successful check before a poll may issue", async () => {
    const { approve, start, poll, script } = await linkedPair();
    const device = await start();
    await approve(FRIEND, device);
    script.duringFundingCheck = () => db.query("update auth.identities set user_id = $1 where user_id = $2", [OTHER, SPONSOR]);
    assert.equal((await poll(device)).status, 503);
    assert.equal((await db.query("select 1 from nightly_gateway_v2.download_sessions")).rows.length, 0);
});

test("a failed payment check cannot retire a newly linked sponsor's Discord seat or code", async () => {
    const { script, website } = await linkedPair();
    script.duringFundingCheck = () => db.query("update auth.identities set user_id = $1 where user_id = $2", [OTHER, SPONSOR]);
    assert.equal((await website(OTHER, "/v2/sponsor/portal")).status, 503);
    const result = await db.query(`select 1 from nightly_gateway.supporter_grants g join nightly_gateway.sponsorships s
        using (supporter_discord_user_id) where g.revoked_at is null and g.code_retired_at is null
        and g.sponsor_code_hash is not null and s.revoked_at is null`);
    assert.equal(result.rows.length, 1);
});

test("removal during funding cannot approve a stale reservation", async () => {
    const { approve, start, script } = await linkedPair();
    script.duringFundingCheck = async () => {
        // The friend's payment and Discord checks precede the sponsor's payment check.
        script.duringFundingCheck = async () => {
            script.duringFundingCheck = () => db.query("update nightly_gateway.sponsorships set revoked_at = $1", [NOW]);
        };
    };
    assert.equal((await approve(FRIEND, await start())).status, 403);
    assert.equal((await db.query("select 1 from nightly_gateway_v2.device_proofs")).rows.length, 0);
});

test("existing codes still redeem and devices poll while only retirement waits for drain", async () => {
    const { script, approve, start, poll, website, park, claim } = await v2Gateway(db, false);
    await db.query("insert into nightly_gateway_v2.sponsorships values ($1, $2, 1)", [SPONSOR, FRIEND]);
    const old = await start();
    assert.equal((await approve(FRIEND, old)).status, 200);
    assert.equal((await website(SPONSOR, "/v2/sponsor/remove", { account_id: FRIEND })).status, 503);
    assert.equal((await website(SPONSOR, "/v2/sponsor/code")).status, 503);
    const code = randomSponsorCode(cryptoRandomBytes);
    await db.query("insert into nightly_gateway_v2.sponsor_codes values ($1, $2, 1)", [SPONSOR, await sha256(code)]);
    const waiting = await park(OTHER);
    assert.equal((await claim(OTHER, waiting.id, code)).status, 200);
    assert.equal((await poll(waiting)).status, 200);
    script.funded.clear();
    assert.equal((await poll(old)).status, 403);
    script.funded.add(SPONSOR);
    assert.equal((await poll(old)).status, 200);
});

test("website removal after a relink expires only the selected Discord seat's downloads", async () => {
    const { website, approve, poll, start } = await linkedPair();
    const secondFriend = "8".repeat(18);
    await seedSeat(db, discordSponsor, secondFriend, NOW - 30);
    const first = await start();
    await approve(FRIEND, first);
    assert.equal((await poll(first)).status, 200);
    const waiting = await start();
    await approve(FRIEND, waiting);
    const portal = await website(SPONSOR, "/v2/sponsor/portal");
    const ids = (portal.body.seats as { account_id: string }[]).map((row) => row.account_id);
    assert.deepEqual(ids, [discordFriend, secondFriend]);
    await db.query("update auth.identities set provider_id = $1 where user_id = $2", [secondFriend, FRIEND]);
    await db.query("insert into auth.identities values ($1, 'discord', $2)", [OTHER, discordFriend]);
    const second = await start();
    await approve(FRIEND, second);
    assert.equal((await poll(second)).status, 200);
    assert.equal((await website(SPONSOR, "/v2/sponsor/remove", { account_id: discordFriend })).status, 200);
    assert.equal((await approve(OTHER, await start())).body.outcome, "needs-sponsor");
    assert.equal((await approve(FRIEND, await start())).body.outcome, "sponsored-approved");
    assert.equal((await poll(waiting)).status, 503);
    const live = await db.query(`select p.friend from nightly_gateway_v2.download_sessions d join nightly_gateway_v2.device_proofs p
        using (token_hash) where d.expires_at >= $1`, [NOW]);
    assert.deepEqual(live.rows, [{ friend: secondFriend }]);
});

test("website removal of a Discord seat preserves another sponsor's original downloads", async () => {
    const { website } = await linkedPair();
    await seedGrant(db, OTHER_SPONSOR);
    await seedDownloadSession(db, discordFriend, discordSponsor);
    await seedDownloadSession(db, discordFriend, OTHER_SPONSOR, "x".repeat(43));
    const remove = (account_id: string) => website(SPONSOR, "/v2/sponsor/remove", { account_id });
    assert.equal((await remove("nope")).body.error, "invalid_request");
    assert.equal((await remove(discordFriend)).status, 200);
    assert.equal((await remove(discordFriend)).body.error, "reservation_changed");
    const live = await db.query("select supporter_discord_user_id from nightly_gateway.download_sessions where expires_at >= $1", [NOW]);
    assert.deepEqual(live.rows, [{ supporter_discord_user_id: OTHER_SPONSOR }]);
});

test("two historical seats for one friend stay independent in the same portal", async () => {
    const { website, start, approve, poll } = await linkedPair();
    await db.query("insert into nightly_gateway_v2.sponsorships values ($1, $2, 1)", [SPONSOR, FRIEND]);
    const portal = await website(SPONSOR, "/v2/sponsor/portal");
    const seats = portal.body.seats as { account_id: string }[];
    assert.equal(seats.length, 2);
    assert.notEqual(seats[0]!.account_id, seats[1]!.account_id);
    assert.equal((await website(SPONSOR, "/v2/sponsor/remove", seats[0])).status, 200);
    assert.equal((await website(SPONSOR, "/v2/sponsor/remove", seats[0])).body.error, "reservation_changed");
    const next = await start();
    assert.equal((await approve(FRIEND, next)).body.outcome, "sponsored-approved");
    assert.equal((await poll(next)).status, 200);
});
