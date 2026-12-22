import assert from "node:assert/strict";
import test from "node:test";
import { readNightlyV2Config } from "./config";
import type { NightlyLogger } from "./diagnostics";
import type { NightlyFetch } from "./function-call";
import { createNightlyV2Client, type NightlyV2Client } from "./v2-client";

const config = { functionUrl: "https://project.supabase.co/functions/v1/nightly-gateway-v2", websiteKey: "website-key-value" };
const ACCESS_TOKEN = "user.jwt.token";
const DEVICE_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const ACCOUNT_ID = "0d7f5a1e-3c1b-4b8e-9a8e-2f8e1f1c2d3e";

/** A logger for tests that do not inspect diagnostics: drops every entry. */
const noLog: NightlyLogger = () => {};

/** Builds a fake fetch that answers every call with the given status and JSON body. */
function fakeFetch(status: number, body: unknown): NightlyFetch {
    return async () => Response.json(body, { status });
}

test("a display name of 64 code points is shown even when it is 128 UTF-16 units, and a longer one is not", async () => {
    const name = "\u{1F600}".repeat(64);
    const seats = [name, `${name}!`].map((label) => ({ account_id: ACCOUNT_ID, label, created_at: 0 }));
    const client = createNightlyV2Client(config, ACCESS_TOKEN, fakeFetch(200, { seats, seat_limit: 10 }), noLog);
    const createdAt = new Date(0);
    assert.deepEqual(await client.sponsorPortal(), {
        ok: true,
        value: { seats: [{ accountId: ACCOUNT_ID, label: name, createdAt }, { accountId: ACCOUNT_ID, label: null, createdAt }], seatLimit: 10 },
    });
});

test("an account whose sponsor lost funding is told so with the needs-sponsor outcome", async () => {
    const reply = { outcome: "needs-sponsor", device_id: DEVICE_ID, previous_sponsor_revoked: true };
    const client = createNightlyV2Client(config, ACCESS_TOKEN, fakeFetch(200, reply), noLog);
    assert.deepEqual(await client.approveDevice("ABCD-EF23"), {
        ok: true, value: { outcome: "needs-sponsor", deviceId: DEVICE_ID, previousSponsorRevoked: true },
    });
});

test("a success reply that does not match the contract is rejected as an invalid response", async () => {
    const seat = { account_id: ACCOUNT_ID, label: "Friend", created_at: 0 };
    const cases: Array<[string, (client: NightlyV2Client) => Promise<unknown>, unknown]> = [
        ["unknown outcome", (c) => c.approveDevice("ABCD-EF23"), { outcome: "portal" }],
        ["needs-sponsor without a device", (c) => c.approveDevice("ABCD-EF23"), { outcome: "needs-sponsor" }],
        ["needs-sponsor with a malformed device id", (c) => c.approveDevice("ABCD-EF23"), { outcome: "needs-sponsor", device_id: "device-1" }],
        ["decline with another outcome", (c) => c.declineDevice(DEVICE_ID), { outcome: "approved" }],
        ["claim with another outcome", (c) => c.claimSponsorship(DEVICE_ID, "AAAA-BBBB-CCCC"), { outcome: "declined" }],
        ["portal with one malformed account id", (c) => c.sponsorPortal(), { seats: [seat, { ...seat, account_id: "account-1" }], seat_limit: 10 }],
        ["portal without a seat limit", (c) => c.sponsorPortal(), { seats: [seat] }],
        ["malformed sponsor code", (c) => c.createSponsorCode(), { sponsor_code: "not-a-code" }],
        ["seat not removed", (c) => c.removeSeat(ACCOUNT_ID), { removed: false }],
    ];
    for (const [name, invoke, reply] of cases) {
        const client = createNightlyV2Client(config, ACCESS_TOKEN, fakeFetch(200, reply), noLog);
        assert.deepEqual(await invoke(client), { ok: false, status: 200, code: "invalid_response" }, name);
    }
});

test("the v2 config names NIGHTLY_V2_FUNCTION_URL when it is invalid and shares the v1 website key", () => {
    const url = "https://project.supabase.co/functions/v1/nightly-gateway-v2/";
    assert.deepEqual(readNightlyV2Config({ NIGHTLY_V2_FUNCTION_URL: url, NIGHTLY_WEBSITE_KEY: "key" }), {
        ok: true, config: { functionUrl: url.slice(0, -1), websiteKey: "key" },
    });
    assert.deepEqual(readNightlyV2Config({ NIGHTLY_FUNCTION_URL: url, NIGHTLY_WEBSITE_KEY: "key" }), { ok: false, setting: "NIGHTLY_V2_FUNCTION_URL" });
    assert.deepEqual(readNightlyV2Config({ NIGHTLY_V2_FUNCTION_URL: url }), { ok: false, setting: "NIGHTLY_WEBSITE_KEY" });
});
