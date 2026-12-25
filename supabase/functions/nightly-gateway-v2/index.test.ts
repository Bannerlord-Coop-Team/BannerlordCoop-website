import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { seedGrant, seedSeat, WEBSITE_KEY } from "../nightly-gateway/test-harness.ts";
import { createV2Database, FRIEND, OTHER, type Reply, SPONSOR, v2Gateway } from "./test-harness.ts";

// Who gets a download token, through the real routes over the real schema.

const PENDING = { status: 428, body: { error: "authorization_pending" } };
const FUNDING_REQUIRED = { status: 403, body: { error: "funding_required" } };
const ALREADY_USED = { status: 409, body: { error: "already_used" } };
const EXPIRED = { status: 400, body: { error: "expired" } };
const INVALID_SPONSOR_CODE = { status: 400, body: { error: "invalid_sponsor_code" } };
const TRY_LATER = { status: 503, body: { error: "entitlement_unavailable" } };
const APPROVED = { status: 200, body: { outcome: "approved" } };
const SPONSORED = { status: 200, body: { outcome: "sponsored-approved" } };
const NOTHING = { seats: 0, codes: 0, downloads: 0 };

let database: PGlite;
before(async () => { database = await createV2Database(); });
after(async () => { await database?.close(); });

/** A gateway where FRIEND holds a seat under SPONSOR and has downloaded once. */
async function sponsoredFriend() {
    const gateway = await v2Gateway(database);
    const code = await gateway.newCode();
    const device = await gateway.park(FRIEND);
    assert.deepEqual(await gateway.claim(FRIEND, device.id, code), SPONSORED);
    assert.equal((await gateway.poll(device)).status, 200);
    return { ...gateway, code };
}

test("a funded account's installer gets exactly one download token, also when approvals repeat and polls race", async () => {
    const { script, start, approve, poll } = await v2Gateway(database);
    const device = await start();
    assert.deepEqual(await poll(device), PENDING);
    assert.deepEqual([await approve(SPONSOR, device), await approve(SPONSOR, device)], [APPROVED, APPROVED]);

    let faster: Reply | undefined;
    script.duringFundingCheck = async () => { faster = await poll(device); };
    assert.deepEqual(await poll(device), ALREADY_USED);
    assert.equal(faster?.status, 200);
    assert.match(faster.body.access_token as string, /^[A-Za-z0-9_-]{43}$/u);
    assert.deepEqual(await poll(device), ALREADY_USED);
});

test("an expired installer code can't be approved, claimed or polled", async () => {
    const { script, newCode, park, start, approve, claim, poll } = await v2Gateway(database);
    const code = await newCode();
    const [pending, approved, parked] = [await start(), await start(), await park(FRIEND)];
    await approve(SPONSOR, approved);
    script.now += 601;
    assert.deepEqual(await approve(SPONSOR, pending), EXPIRED);
    assert.deepEqual(await claim(FRIEND, parked.id, code), EXPIRED);
    assert.deepEqual(await poll(approved), { status: 400, body: { error: "expired_token" } });
});

test("an unfunded friend redeems a sponsor code for one seat, may repeat the claim, and needs no code next time", async () => {
    const { newCode, park, claim, poll, start, approve, holdings } = await v2Gateway(database);
    const code = await newCode();
    const device = await park(FRIEND);
    assert.deepEqual(await poll(device), PENDING);
    assert.deepEqual([await claim(FRIEND, device.id, code), await claim(FRIEND, device.id, code)], [SPONSORED, SPONSORED]);
    assert.equal((await poll(device)).status, 200);

    const next = await start();
    assert.deepEqual(await approve(FRIEND, next), SPONSORED);
    assert.equal((await poll(next)).status, 200);
    assert.deepEqual(await holdings(), { seats: 1, codes: 1, downloads: 2 });
});

test("a payment provider outage returns 503 and costs a sponsor no seat, code or download", async () => {
    const { script, start, approve, website, poll, park, claim, code, holdings } = await sponsoredFriend();
    const waiting = await start();
    await approve(FRIEND, waiting);
    const parked = await park(OTHER);
    script.unreadable.add(SPONSOR);

    assert.deepEqual(await poll(waiting), TRY_LATER);
    assert.deepEqual(await approve(SPONSOR, await start()), TRY_LATER);
    assert.deepEqual(await approve(FRIEND, await start()), TRY_LATER);
    assert.deepEqual(await claim(OTHER, parked.id, code), TRY_LATER);
    assert.deepEqual(await website(SPONSOR, "/v2/sponsor/portal"), TRY_LATER);
    assert.deepEqual(await holdings(), { seats: 1, codes: 1, downloads: 1 });

    script.unreadable.clear();
    assert.equal((await poll(waiting)).status, 200, "the same device works once funding can be read");
});

test("a friend whose own funding can't be read still gets in under a funded sponsor", async () => {
    const { script, start, approve, poll } = await sponsoredFriend();
    script.unreadable.add(FRIEND);
    const device = await start();
    assert.deepEqual(await approve(FRIEND, device), SPONSORED);
    assert.equal((await poll(device)).status, 200);
});

test("a sponsor whose funding ended loses seats, code and downloads, their friend gets no token, and other sponsors keep theirs", async () => {
    const { script, start, approve, poll, newCode, park, claim, code, holdings } = await sponsoredFriend();
    script.funded.add(OTHER);
    await newCode(OTHER);
    const waiting = await start();
    await approve(FRIEND, waiting);
    script.funded.delete(SPONSOR);

    assert.deepEqual(await poll(waiting), FUNDING_REQUIRED);
    assert.deepEqual([await holdings(), await holdings(OTHER)], [NOTHING, { ...NOTHING, codes: 1 }]);
    assert.deepEqual(await claim(FRIEND, (await park(FRIEND)).id, code), INVALID_SPONSOR_CODE);
});

test("a friend removed by their sponsor gets no token, before a poll or during one, and loses their downloads", async () => {
    for (const moment of ["before", "during"]) {
        const { script, start, approve, poll, website, holdings } = await sponsoredFriend();
        const device = await start();
        await approve(FRIEND, device);
        const portal = (await website(SPONSOR, "/v2/sponsor/portal")).body;
        const handle = (portal.seats as { account_id: string }[])[0]!.account_id;
        const remove = () => website(SPONSOR, "/v2/sponsor/remove", { account_id: handle });
        if (moment === "before") await remove();
        else script.duringFundingCheck = remove;
        assert.deepEqual(await poll(device), FUNDING_REQUIRED, moment);
        assert.deepEqual(await holdings(), { seats: 0, codes: 1, downloads: 0 }, moment);
    }
});

test("a friend's Discord seat works without copying it into the website table", async () => {
    const { script, start, approve, website, park, holdings } = await v2Gateway(database);
    const [sponsorDiscord, friendDiscord] = ["987654321098765432", "123456789012345678"];
    await database.query("insert into auth.identities values ($1, 'discord', $2), ($3, 'discord', $4)", [SPONSOR, sponsorDiscord, FRIEND, friendDiscord]);
    await seedGrant(database, sponsorDiscord);
    await seedSeat(database, sponsorDiscord, friendDiscord);

    script.unreadable.add(SPONSOR);
    assert.deepEqual(await approve(FRIEND, await start()), TRY_LATER);
    script.unreadable.clear();
    assert.deepEqual(await approve(FRIEND, await start()), SPONSORED);
    assert.equal((await holdings())?.seats, 0);
    await website(SPONSOR, "/v2/sponsor/remove", { account_id: FRIEND });
    assert.deepEqual(await approve(FRIEND, await start()), SPONSORED);
    await database.query("delete from auth.identities where user_id = $1", [FRIEND]);
    await park(FRIEND);
});

test("another account can't approve, claim or decline a device, even when both sign in at once", async () => {
    const { script, newCode, park, approve, claim, website, start, poll, holdings } = await v2Gateway(database);
    const code = await newCode();
    const device = await park(FRIEND);
    assert.deepEqual(await approve(SPONSOR, device), EXPIRED);
    assert.deepEqual(await claim(OTHER, device.id, code), EXPIRED);
    assert.deepEqual(await website(OTHER, "/v2/device/decline", { device_id: device.id }), EXPIRED);
    assert.deepEqual(await poll(device), PENDING);

    // The slower account passed the first check while the device was still pending: once funded, once unfunded.
    for (const slower of [SPONSOR, OTHER]) {
        const raced = await start();
        script.duringFundingCheck = () => approve(FRIEND, raced);
        assert.deepEqual(await approve(slower, raced), EXPIRED);
        assert.deepEqual(await poll(raced), PENDING);
    }
    assert.deepEqual(await holdings(), { ...NOTHING, codes: 1 });
});

test("declining stops the installer with 403 funding_required", async () => {
    const { newCode, park, website, claim, poll } = await v2Gateway(database);
    const device = await park(FRIEND);
    assert.deepEqual(await website(FRIEND, "/v2/device/decline", { device_id: device.id }), { status: 200, body: { outcome: "declined" } });
    assert.deepEqual(await poll(device), FUNDING_REQUIRED);
    assert.deepEqual(await claim(FRIEND, device.id, await newCode()), EXPIRED);
});

test("a replaced code, a full sponsor and a second sponsor give no seat", async () => {
    const { script, newCode, park, claim, holdings } = await v2Gateway(database);
    const oldCode = await newCode();
    const device = await park(FRIEND);
    script.duringFundingCheck = () => newCode();
    assert.deepEqual(await claim(FRIEND, device.id, oldCode), INVALID_SPONSOR_CODE, "replaced during the claim");
    assert.deepEqual(await holdings(), { ...NOTHING, codes: 1 });

    const code = await newCode();
    await database.query("insert into nightly_gateway_v2.sponsorships select $1, gen_random_uuid(), 1 from generate_series(1, 10)", [SPONSOR]);
    assert.deepEqual(await claim(FRIEND, device.id, code), { status: 409, body: { error: "seats_full" } });

    script.funded.add(OTHER);
    const secondDevice = await park(FRIEND);
    assert.deepEqual(await claim(FRIEND, secondDevice.id, await newCode(OTHER)), SPONSORED);
    assert.deepEqual(await claim(FRIEND, device.id, code), { status: 409, body: { error: "already_sponsored" } });
    assert.deepEqual([(await holdings())?.seats, (await holdings(OTHER))?.seats], [10, 1]);
});

test("the website routes need both the website key and a valid user token, and an Auth outage is not a sign-out", async () => {
    const { script, post, website } = await v2Gateway(database);
    // Asks for a sponsor code, which only the funded sponsor's website session may get.
    const ask = async (headers: Record<string, string>) => {
        const reply = await post("/v2/sponsor/code", "{}", { "content-type": "application/json", ...headers });
        return [reply.status, reply.body.error];
    };
    const [key, authorization] = [WEBSITE_KEY, `Bearer ${SPONSOR}`];
    assert.deepEqual(await ask({ authorization }), [401, "unauthorized"]);
    assert.deepEqual(await ask({ authorization, "x-nightly-website-key": "x".repeat(48) }), [401, "unauthorized"]);
    assert.deepEqual(await ask({ "x-nightly-website-key": key }), [401, "authorization_expired"]);
    assert.deepEqual(await ask({ "x-nightly-website-key": key, authorization: "Bearer forged" }), [401, "authorization_expired"]);
    script.authDown = true;
    assert.deepEqual(await website(SPONSOR, "/v2/sponsor/code"), { status: 500, body: { error: "internal_error" } });
});
