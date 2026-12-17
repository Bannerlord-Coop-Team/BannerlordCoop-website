import assert from "node:assert/strict";
import test from "node:test";
import type { NightlyFetch } from "./client";
import { readNightlyV2Config } from "./config";
import type { NightlyLogger } from "./diagnostics";
import { createNightlyV2Client, decodeApproveOutcome, decodeV2Portal, type NightlyV2Client } from "./v2-client";

const config = { functionUrl: "https://project.supabase.co/functions/v1/nightly-gateway-v2", websiteKey: "website-key-value" };
const ACCESS_TOKEN = "user.jwt.token";
const ACCOUNT_ID = "0d7f5a1e-3c1b-4b8e-9a8e-2f8e1f1c2d3e";

type Captured = { url: string; init: RequestInit };

/** A logger for tests that do not inspect diagnostics: drops every entry. */
const noLog: NightlyLogger = () => {};

/** Builds a fake fetch that records calls and answers every one with the given status and JSON body. */
function fakeFetch(status: number, body: unknown): { fetch: NightlyFetch; calls: Captured[] } {
    const calls: Captured[] = [];
    return { calls, fetch: async (url, init) => { calls.push({ url, init }); return Response.json(body, { status }); } };
}

test("every v2 call sends the website key and the signed-in user's bearer token to the contract route with the contract body", async () => {
    const cases: Array<[string, (client: NightlyV2Client) => Promise<unknown>, string, unknown]> = [
        ["approve", (c) => c.approveDevice("ABCD-EF23"), "/v2/device/approve", { user_code: "ABCD-EF23" }],
        ["decline", (c) => c.declineDevice("device-1"), "/v2/device/decline", { device_id: "device-1" }],
        ["claim", (c) => c.claimSponsorship("device-1", "AAAA-BBBB-CCCC"), "/v2/sponsorship/claim", { device_id: "device-1", sponsor_code: "AAAA-BBBB-CCCC" }],
        ["portal", (c) => c.sponsorPortal(), "/v2/sponsor/portal", {}],
        ["code", (c) => c.createSponsorCode(), "/v2/sponsor/code", {}],
        ["remove", (c) => c.removeSeat(ACCOUNT_ID), "/v2/sponsor/remove", { account_id: ACCOUNT_ID }],
    ];
    for (const [name, invoke, path, body] of cases) {
        const { fetch, calls } = fakeFetch(500, { error: "internal_error" });
        await invoke(createNightlyV2Client(config, ACCESS_TOKEN, fetch, noLog));
        assert.equal(calls.length, 1, name);
        const [{ url, init }] = calls;
        assert.equal(url, `${config.functionUrl}${path}`, name);
        assert.equal(init.method, "POST", name);
        assert.equal(init.redirect, "manual", name);
        const headers = new Headers(init.headers);
        assert.equal(headers.get("x-nightly-website-key"), "website-key-value", name);
        assert.equal(headers.get("authorization"), `Bearer ${ACCESS_TOKEN}`, name);
        assert.deepEqual(JSON.parse(String(init.body)), body, name);
    }
});

test("v2 contract replies decode to typed results and contract error codes pass through with their status", async () => {
    const approved = createNightlyV2Client(config, ACCESS_TOKEN, fakeFetch(200, { outcome: "approved" }).fetch, noLog);
    assert.deepEqual(await approved.approveDevice("ABCD-EF23"), { ok: true, value: { outcome: "approved" } });
    const code = createNightlyV2Client(config, ACCESS_TOKEN, fakeFetch(200, { sponsor_code: "AB2C-DEF3-GH45" }).fetch, noLog);
    assert.deepEqual(await code.createSponsorCode(), { ok: true, value: "AB2C-DEF3-GH45" });
    const removed = createNightlyV2Client(config, ACCESS_TOKEN, fakeFetch(200, { removed: true }).fetch, noLog);
    assert.deepEqual(await removed.removeSeat(ACCOUNT_ID), { ok: true, value: null });
    const unfunded = createNightlyV2Client(config, ACCESS_TOKEN, fakeFetch(403, { error: "funding_required" }).fetch, noLog);
    assert.deepEqual(await unfunded.sponsorPortal(), { ok: false, status: 403, code: "funding_required" });
    const full = createNightlyV2Client(config, ACCESS_TOKEN, fakeFetch(409, { error: "seats_full" }).fetch, noLog);
    assert.deepEqual(await full.claimSponsorship("device-1", "AAAA-BBBB-CCCC"), { ok: false, status: 409, code: "seats_full" });
});

test("approve outcomes: needs-sponsor carries its device and revocation flag, anything else off-contract is rejected", () => {
    assert.deepEqual(decodeApproveOutcome({ outcome: "needs-sponsor", device_id: "device-1", previous_sponsor_revoked: true }), {
        outcome: "needs-sponsor", deviceId: "device-1", previousSponsorRevoked: true,
    });
    assert.equal(decodeApproveOutcome({ outcome: "needs-sponsor" }), undefined);
    assert.equal(decodeApproveOutcome({ outcome: "needs-sponsor", device_id: "<script>" }), undefined);
    assert.equal(decodeApproveOutcome({ outcome: "portal" }), undefined);
});

test("portal replies keep seat labels, read a missing label as null and reject a drifted seat or seat limit", () => {
    assert.deepEqual(decodeV2Portal({ seats: [{ account_id: ACCOUNT_ID, label: "Friend", created_at: 0 }, { account_id: "b", label: null }], seat_limit: 10 }), {
        seats: [{ accountId: ACCOUNT_ID, label: "Friend", createdAt: new Date(0) }, { accountId: "b", label: null, createdAt: null }],
        seatLimit: 10,
    });
    assert.equal(decodeV2Portal({ seats: [{ discord_user_id: "123456789012345678" }], seat_limit: 10 }), undefined);
    assert.equal(decodeV2Portal({ seats: [] }), undefined);
});

test("the v2 config names NIGHTLY_V2_FUNCTION_URL when it is invalid and shares the v1 website key", () => {
    const url = "https://project.supabase.co/functions/v1/nightly-gateway-v2/";
    assert.deepEqual(readNightlyV2Config({ NIGHTLY_V2_FUNCTION_URL: url, NIGHTLY_WEBSITE_KEY: "key" }), {
        ok: true, config: { functionUrl: url.slice(0, -1), websiteKey: "key" },
    });
    assert.deepEqual(readNightlyV2Config({ NIGHTLY_FUNCTION_URL: url, NIGHTLY_WEBSITE_KEY: "key" }), { ok: false, setting: "NIGHTLY_V2_FUNCTION_URL" });
    assert.deepEqual(readNightlyV2Config({ NIGHTLY_V2_FUNCTION_URL: url }), { ok: false, setting: "NIGHTLY_WEBSITE_KEY" });
});
