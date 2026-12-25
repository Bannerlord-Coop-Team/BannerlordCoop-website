import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import {
    discordScript, FRIEND as discordFriend, gatewayHandler, installerRequest, NOW, PATREON_ROLE, seedDevice,
    seedGrant, seedSeat, seedSponsorSession, SPONSOR as discordSponsor, websiteRequest,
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

test("linked duplicates spend one place and neither protocol can grant an eleventh", async () => {
    const { approve, start, park, claim, code } = await linkedPair();
    assert.equal((await approve(FRIEND, await start())).body.outcome, "sponsored-approved");
    for (let i = 0; i < 8; i++) await seedSeat(db, discordSponsor, "9".repeat(16) + i);
    const tenth = await park(OTHER);
    assert.equal((await claim(OTHER, tenth.id, code)).status, 200);

    const legacy = gatewayHandler(db, discordScript({ bot: { [discordSponsor]: { roles: [PATREON_ROLE] } } }));
    const waiting = await seedDevice(db, { status: "awaiting-sponsor", discordUserId: "8".repeat(18) });
    const result = await legacy.handler(websiteRequest("/sponsorship/claim", { device_id: waiting.id, sponsor_code: "legacy" }));
    assert.equal(result.status, 409);
    assert.deepEqual(await result.json(), { error: "seats_full" });
    await db.query("update nightly_gateway_v2.sponsorships set revoked_at = $1 where sponsored_account_id = $2", [NOW, OTHER]);
    const eleventh = await park(OTHER);
    await seedSeat(db, discordSponsor, "7".repeat(18));
    assert.deepEqual(await claim(OTHER, eleventh.id, code), { status: 409, body: { error: "seats_full" } });
});

test("a full website pool retains its pre-existing Discord seats on linking", async () => {
    const { approve, start, poll, holdings, park, claim, newCode } = await linkedPair();
    await db.query("insert into nightly_gateway_v2.sponsorships select $1, gen_random_uuid(), 1 from generate_series(1, 10)", [SPONSOR]);
    const device = await start();
    assert.equal((await approve(FRIEND, device)).body.outcome, "sponsored-approved");
    assert.equal((await poll(device)).status, 200);
    assert.equal((await holdings())?.seats, 11);
    assert.equal((await claim(OTHER, (await park(OTHER)).id, await newCode())).body.error, "seats_full");
});

test("removing either copy prevents both pending polls, re-import and reuse of an issued credential", async () => {
    for (const viaWebsite of [true, false]) {
        const { approve, start, poll, website } = await linkedPair();
        const issued = await start();
        await approve(FRIEND, issued);
        const token = await poll(issued);
        assert.equal(token.status, 200);
        const waiting = await start();
        await approve(FRIEND, waiting);
        const device = await seedDevice(db, { status: "approved", discordUserId: discordFriend, sponsorId: discordSponsor });
        const legacy = gatewayHandler(db, discordScript({ bot: { [discordSponsor]: { roles: [PATREON_ROLE] } } }));
        if (viaWebsite) {
            assert.equal((await website(SPONSOR, "/v2/sponsor/remove", { account_id: FRIEND })).status, 200);
        } else {
            const session = await seedSponsorSession(db, discordSponsor);
            assert.equal((await legacy.handler(websiteRequest("/sponsor/remove", { session, discord_user_id: discordFriend }))).status, 204);
        }
        assert.equal((await poll(waiting)).status, 403);
        assert.equal((await legacy.handler(installerRequest("/v1/device/token", `device_code=${device.secret}`))).status, 403);
        assert.equal((await approve(FRIEND, await start())).body.outcome, "needs-sponsor");
        const active = await db.query(`select 1 from nightly_gateway_v2.download_sessions
            where token_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex') and expires_at >= $2`, [token.body.access_token, NOW]);
        assert.equal(active.rows.length, 0);
    }
});

test("removal during funding cannot copy a stale reservation back", async () => {
    const { approve, start, script } = await linkedPair();
    script.duringFundingCheck = async () => {
        script.duringFundingCheck = () => db.query("update nightly_gateway.sponsorships set revoked_at = $1", [NOW]);
    };
    assert.equal((await approve(FRIEND, await start())).body.outcome, "needs-sponsor");
});

test("one portal shows both kinds of seats once and only their owner can release a reservation", async () => {
    const { website, approve, start, script } = await linkedPair();
    const unlinked = "6".repeat(18);
    await seedSeat(db, discordSponsor, unlinked, NOW - 100);
    await approve(FRIEND, await start());
    const portal = await website(SPONSOR, "/v2/sponsor/portal");
    const seats = portal.body.seats as { account_id: string; created_at: number }[];
    assert.equal(portal.body.discord_linked, true);
    assert.equal(seats.length, 2);
    assert.equal(seats[1]!.account_id, FRIEND);
    assert.equal(seats[1]!.created_at, NOW - 50);
    assert.equal(JSON.stringify(portal.body).includes(unlinked), false);
    const removal = { account_id: seats[0]!.account_id };
    assert.match(removal.account_id, /^reserved-[0-9a-f]{64}$/u);
    script.funded.add(OTHER);
    const remove = (id: string) => website(id, "/v2/sponsor/remove", removal);
    assert.equal((await remove(OTHER)).body.error, "reservation_changed");
    assert.equal((await remove(SPONSOR)).status, 200);
    assert.equal((await remove(SPONSOR)).body.error, "reservation_changed");
    assert.equal((await db.query("select 1 from nightly_gateway.sponsorships where revoked_at is null")).rows.length, 1);
    assert.equal((await approve(FRIEND, await start())).body.outcome, "sponsored-approved");
});

test("an old reservation handle cannot remove a friend who linked since the portal loaded", async () => {
    const { website } = await linkedPair();
    const unlinked = "5".repeat(18);
    await seedSeat(db, discordSponsor, unlinked, NOW - 100);
    const portal = await website(SPONSOR, "/v2/sponsor/portal");
    const [reservation] = portal.body.seats as { account_id: string }[];
    await db.query("insert into auth.identities values ($1, 'discord', $2)", [OTHER, unlinked]);
    const result = await website(SPONSOR, "/v2/sponsor/remove", { account_id: reservation!.account_id });
    assert.equal(result.body.error, "reservation_changed");
    const updated = await website(SPONSOR, "/v2/sponsor/portal");
    assert.equal((updated.body.seats as { account_id: string }[])[0]!.account_id, OTHER);
});
