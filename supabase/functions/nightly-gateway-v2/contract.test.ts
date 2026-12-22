import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { CANONICAL_GATEWAY_ORIGIN } from "../../../nightly-gateway/src/origins.ts";
import { createNightlyV2Client } from "../../../src/app/lib/nightly/v2-client.ts";
import { body, createGatewayDatabase, noLog, NOW, WEBSITE_KEY, workerInstaller } from "../nightly-gateway/test-harness.ts";
import { FRIEND, SUPPORTER, v2Gateway } from "./test-harness.ts";

// Contract tests: the website's real v2 client and the real Worker's installer forwarding, each routed in-process to the
// real v2 Edge handler over PGlite with the gateway migrations, so both sides of nightly-gateway/V2_CONTRACT.md are
// checked together.

const FUNCTION_URL = "https://wfvqnijwuyqjibhlcrhz.supabase.co/functions/v1/nightly-gateway-v2";
const OK = { ok: true, value: null };

let database: PGlite;

/** A gateway where only SUPPORTER is funded, and the website's client for any signed-in account. */
function websiteAndGateway() {
    const gateway = v2Gateway(database, { funded: new Set([SUPPORTER]) });
    // Builds the website's client as one account's server request would.
    const clientFor = (accountId: string, websiteKey = WEBSITE_KEY) =>
        createNightlyV2Client({ functionUrl: FUNCTION_URL, websiteKey }, accountId, (url, init) => gateway.handler(new Request(url, init)), noLog);
    return { gateway, clientFor };
}

/** Unwraps a successful client result, failing the test with the decoded failure otherwise. */
function value<T>(result: { ok: true; value: T } | { ok: false; status: number; code: string }): T {
    if (!result.ok) assert.fail(`expected success, got ${result.status} ${result.code}`);
    return result.value;
}

before(async () => { database = await createGatewayDatabase(); });
after(async () => { await database?.close(); });

test("the website client drives approval, a sponsor claim, the sponsor portal and a decline against the v2 Edge handler", async () => {
    const { gateway, clientFor } = websiteAndGateway();
    const [sponsor, friend] = [clientFor(SUPPORTER), clientFor(FRIEND)];
    // Signs the friend in for a new installer and returns the device now waiting for a sponsor code.
    const parkFriend = async (): Promise<string> => {
        const outcome = value(await friend.approveDevice((await gateway.startDevice()).userCode));
        if (outcome.outcome !== "needs-sponsor") assert.fail(`expected needs-sponsor, got ${outcome.outcome}`);
        assert.equal(outcome.previousSponsorRevoked, false);
        return outcome.deviceId;
    };
    assert.deepEqual(value(await sponsor.approveDevice((await gateway.startDevice()).userCode)), { outcome: "approved" });

    const code = value(await sponsor.createSponsorCode());
    const deviceId = await parkFriend();
    assert.deepEqual(await friend.claimSponsorship(deviceId, "NOPE-NOPE-NOPE"), { ok: false, status: 400, code: "invalid_sponsor_code" });
    assert.deepEqual(await friend.claimSponsorship(deviceId, code), OK);
    assert.deepEqual(value(await friend.approveDevice((await gateway.startDevice()).userCode)), { outcome: "sponsored-approved" });

    assert.deepEqual(value(await sponsor.sponsorPortal()), {
        seats: [{ accountId: FRIEND, label: "Friend", createdAt: new Date(NOW * 1000) }], seatLimit: 10,
    });
    assert.deepEqual(await sponsor.removeSeat(FRIEND), OK);
    assert.deepEqual(value(await sponsor.sponsorPortal()), { seats: [], seatLimit: 10 });
    assert.deepEqual(await friend.sponsorPortal(), { ok: false, status: 403, code: "funding_required" });

    assert.deepEqual(await friend.declineDevice(await parkFriend()), OK);
});

test("the website client tells a wrong website key from a rejected user token", async () => {
    const { clientFor } = websiteAndGateway();
    assert.deepEqual(await clientFor(SUPPORTER, "x".repeat(48)).sponsorPortal(), { ok: false, status: 401, code: "unauthorized" });
    assert.deepEqual(await clientFor("not-a-session").sponsorPortal(), { ok: false, status: 401, code: "authorization_expired" });
});

test("an installer gets exactly the contract's session through the Worker, then polls 428 authorization_pending", async () => {
    const { gateway } = websiteAndGateway();
    const { post, logs } = await workerInstaller(gateway.handler, { NIGHTLY_V2_FUNCTION_URL: FUNCTION_URL });
    const created = await post(CANONICAL_GATEWAY_ORIGIN, "/v2/device/sessions", "client=installer");
    const session = await body(created);
    const { device_code: deviceCode, user_code: userCode, ...rest } = session;
    assert.equal(created.status, 201);
    assert.match(deviceCode as string, /^[A-Za-z0-9_-]{43}$/u);
    assert.match(userCode as string, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/u);
    assert.deepEqual(rest, { expires_in: 600, interval: 3, verification_uri: `https://nightly.bannerlordcoop.com/v2/activate?code=${userCode as string}` });

    const polled = await post(CANONICAL_GATEWAY_ORIGIN, "/v2/device/token", `device_code=${deviceCode as string}`);
    assert.deepEqual([polled.status, await body(polled)], [428, { error: "authorization_pending" }]);
    assert.deepEqual(logs, [], "the Worker logged no forwarding failure");
});
