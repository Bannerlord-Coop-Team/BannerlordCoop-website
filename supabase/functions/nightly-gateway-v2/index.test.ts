import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { createBotGuildMemberLookup } from "../_shared/nightly/discord.ts";
import { SPONSORED_ACCOUNT_LIMIT } from "../_shared/nightly/policy.ts";
import { sha256 } from "../_shared/nightly/tokens.ts";
import { Entitlements } from "../_shared/nightly-v2/entitlements.ts";
import { createNightlyGatewayV2Handler } from "../_shared/nightly-v2/gateway.ts";
import { BOT_TOKEN, failingDatabase, noLog, NOW, rows, WEBSITE_KEY } from "../nightly-gateway/test-harness.ts";
import {
    clearV2Tables,
    createV2Database,
    FRIEND,
    installerRequest,
    OTHER_FRIEND,
    type ParkedDevice,
    seedAccount,
    seedDownload,
    seedSeat,
    seedSponsorCode,
    SPONSOR_CODE,
    type StartedDevice,
    STRANGER,
    SUPPORTER,
    tableRows,
    v2Gateway,
    type V2Script,
    websiteRequest,
} from "./test-harness.ts";

// Nightly access v2 (nightly-gateway/V2_CONTRACT.md) over the real migrations in PGlite, with scripted sign-in and funding.

const APPROVED = { status: 200, body: { outcome: "approved" } };
const EXPIRED = { status: 400, body: { error: "expired" } };
const FUNDING_REQUIRED = { status: 403, body: { error: "funding_required" } };
const ALREADY_USED = { status: 409, body: { error: "already_used" } };
const ENTITLEMENT_UNAVAILABLE = { status: 503, body: { error: "entitlement_unavailable" } };
const SPONSORED = { status: 200, body: { outcome: "sponsored-approved" } };
const INVALID_SPONSOR_CODE = { status: 400, body: { error: "invalid_sponsor_code" } };
/** What `sponsorState` reads once a lone sponsor has been revoked. */
const NOTHING_SPONSORED = { seats: [], codes: [], downloads: [] };
const STRANGER_CODE = "STRA-NGER-CDEF";

type Gateway = ReturnType<typeof v2Gateway>;

let database: PGlite;

/** A gateway where only the given accounts are funded, and the script that changes its world mid-test. */
function gatewayWith(...funded: string[]) {
    const script: V2Script = { funded: new Set(funded) };
    return { script, gateway: v2Gateway(database, script) };
}

/** A gateway where FRIEND already redeemed SUPPORTER's code and their installer may collect its token. */
async function sponsoredFriend() {
    await seedSponsorCode(database, SUPPORTER);
    const world = gatewayWith(SUPPORTER);
    const device = await world.gateway.parkDevice(FRIEND);
    assert.deepEqual(await world.gateway.claim(FRIEND, device), SPONSORED);
    return { ...world, device };
}

/** The id of one of many further accounts. */
function numberedAccount(number: number): string {
    return `44444444-4444-4444-8444-${number.toString().padStart(12, "0")}`;
}

/** Gives a sponsor the most friends the contract allows. */
async function fillSeats(sponsorId: string): Promise<void> {
    for (let seat = 0; seat < SPONSORED_ACCOUNT_LIMIT; seat++) await seedSeat(database, sponsorId, numberedAccount(seat));
}

/** Has SUPPORTER take FRIEND's seat away. */
function removeFriend(gateway: Gateway) {
    return gateway.website(SUPPORTER, "/v2/sponsor/remove", { account_id: FRIEND });
}

/** Reads who holds which seats, as `[sponsor, friend]` pairs. */
async function seats(): Promise<string[][]> {
    const held = await tableRows<{ sponsor: string; friend: string }>(database, "sponsorships",
        "supporter_account_id::text as sponsor, sponsored_account_id::text as friend");
    return held.map((seat) => [seat.sponsor, seat.friend]);
}

/** Reads every row a sponsor's lapse would delete: seats, codes and issued downloads. */
async function sponsorState() {
    return {
        seats: await seats(),
        codes: await rows(database, "select * from nightly_gateway_v2.sponsor_codes"),
        downloads: await tableRows(database, "download_sessions"),
    };
}

/** Reads a device session's state and the account it is bound to. */
async function deviceState(userCode: string) {
    const [state] = await rows<{ status: string; account_id: string | null }>(database,
        "select status, account_id::text from nightly_gateway_v2.device_sessions where user_code = $1", [userCode]);
    return state;
}

/** Asserts that approving again repeats the account's outcome, is expired for others, and changes no device. */
async function assertApprovalRepeats(gateway: Gateway, accountId: string, device: StartedDevice, original: object): Promise<void> {
    const before = await tableRows(database, "device_sessions");
    assert.deepEqual(await gateway.approve(accountId, device), original);
    assert.deepEqual(await gateway.approve(STRANGER, device), EXPIRED);
    assert.deepEqual(await tableRows(database, "device_sessions"), before);
}

/** Asserts that FRIEND claiming again repeats sponsored-approved, is expired for others, and changes no device, seat or code. */
async function assertClaimRepeats(gateway: Gateway, device: ParkedDevice): Promise<void> {
    const before = [await tableRows(database, "device_sessions"), await sponsorState()];
    assert.deepEqual(await gateway.claim(FRIEND, device), SPONSORED);
    assert.deepEqual(await gateway.claim(STRANGER, device), EXPIRED);
    assert.deepEqual([await tableRows(database, "device_sessions"), await sponsorState()], before);
}

/** Asserts that a claim is refused for its sponsor code, and leaves the device waiting for another one. */
async function assertCodeRefused(gateway: Gateway, accountId: string, device: ParkedDevice, code: string): Promise<void> {
    assert.deepEqual(await gateway.claim(accountId, device, code), INVALID_SPONSOR_CODE, code);
    assert.deepEqual(await deviceState(device.userCode), { status: "awaiting-sponsor", account_id: accountId }, code);
}

before(async () => { database = await createV2Database(); });
after(async () => { await database.close(); });
beforeEach(async () => { await clearV2Tables(database); });

test("a funded account's code is approved and trades for exactly one 1-hour download token", async () => {
    const { gateway } = gatewayWith(SUPPORTER);
    const device = await gateway.startDevice();
    assert.equal((await gateway.poll(device)).status, 428);

    const typed = { ...device, userCode: device.userCode.toLowerCase() };
    assert.deepEqual(await gateway.approve(SUPPORTER, typed), APPROVED);
    const issued = await gateway.poll(device);
    assert.equal(issued.status, 200);
    assert.equal(issued.body.token_type, "Bearer");
    assert.equal(issued.body.expires_in, 3600);
    assert.deepEqual(await tableRows(database, "download_sessions", "token_hash, account_id::text, sponsor_account_id::text, expires_at"),
        [{ token_hash: await sha256(issued.body.access_token as string), account_id: SUPPORTER, sponsor_account_id: SUPPORTER, expires_at: NOW + 3600 }]);
    assert.deepEqual(await gateway.poll(device), ALREADY_USED);
});

test("an unfunded account redeems a funded sponsor's code, taking a seat that approves later codes without one", async () => {
    await seedSponsorCode(database, SUPPORTER);
    const { gateway } = gatewayWith(SUPPORTER);
    const device = await gateway.startDevice();
    const parked = await gateway.approve(FRIEND, device);
    assert.deepEqual(parked, { status: 200, body: { outcome: "needs-sponsor", device_id: parked.body.device_id, previous_sponsor_revoked: false } });

    const claimable = { ...device, id: parked.body.device_id as string };
    assert.deepEqual(await gateway.claim(FRIEND, claimable, SPONSOR_CODE.toLowerCase()), SPONSORED);
    assert.equal((await gateway.poll(device)).status, 200);
    assert.deepEqual(await gateway.approve(FRIEND, await gateway.startDevice()), SPONSORED);
});

test("declining a parked device makes the installer's next poll 403 funding_required", async () => {
    const { gateway } = gatewayWith();
    const device = await gateway.parkDevice(FRIEND);
    assert.deepEqual(await gateway.website(STRANGER, "/v2/device/decline", { device_id: device.id }), EXPIRED);

    assert.deepEqual(await gateway.website(FRIEND, "/v2/device/decline", { device_id: device.id }), { status: 200, body: { outcome: "declined" } });
    assert.deepEqual(await gateway.poll(device), FUNDING_REQUIRED);
});

test("a device parked for one account can't be approved or claimed by another", async () => {
    await seedSponsorCode(database, SUPPORTER);
    const { gateway } = gatewayWith(SUPPORTER);
    const device = await gateway.parkDevice(FRIEND);

    assert.deepEqual(await gateway.approve(STRANGER, device), EXPIRED);
    assert.deepEqual(await gateway.claim(STRANGER, device), EXPIRED);
});

test("a device approved for one account during another's sign-in stays approved for the first", async () => {
    const { script, gateway } = gatewayWith(SUPPORTER);
    const device = await gateway.startDevice();
    script.duringFundingCheck = () => gateway.approve(SUPPORTER, device);

    assert.deepEqual(await gateway.approve(FRIEND, device), EXPIRED);
    assert.deepEqual(await deviceState(device.userCode), { status: "approved", account_id: SUPPORTER });
});

test("approving a live code again after this account's approval committed repeats its outcome, and stays 400 expired for others", async () => {
    await seedSeat(database, SUPPORTER, FRIEND);
    for (const [accountId, original] of [[SUPPORTER, APPROVED], [FRIEND, SPONSORED]] as const) {
        const { script, gateway } = gatewayWith(SUPPORTER);
        const device = await gateway.startDevice();
        script.duringFundingCheck = async () => assert.deepEqual(await gateway.approve(accountId, device), original);
        assert.deepEqual(await gateway.approve(accountId, device), original, "the slower request of a double click");

        await assertApprovalRepeats(gateway, accountId, device, original);
        assert.equal((await gateway.poll(device)).status, 200);
        await assertApprovalRepeats(gateway, accountId, device, original);
        script.now = NOW + 601;
        assert.deepEqual(await gateway.approve(accountId, device), EXPIRED, "an expired code");
    }
});

test("an account funded after its device was parked can approve that device", async () => {
    const { script, gateway } = gatewayWith();
    const device = await gateway.parkDevice(FRIEND);
    script.funded.add(FRIEND);

    assert.deepEqual(await gateway.approve(FRIEND, device), APPROVED);
    assert.equal((await gateway.poll(device)).status, 200);
});

test("an unfunded sponsor approving their own installer keeps their seats and code", async () => {
    const { script, gateway } = await sponsoredFriend();
    const before = await sponsorState();
    assert.deepEqual([before.seats.length, before.codes.length], [1, 1]);
    script.funded.delete(SUPPORTER);

    const own = await gateway.approve(SUPPORTER, await gateway.startDevice());
    assert.equal(own.body.outcome, "needs-sponsor");
    assert.deepEqual(await sponsorState(), before);
});

test("a device parked for one account during a funded account's sign-in stays with the first", async () => {
    const { script, gateway } = gatewayWith(SUPPORTER);
    const device = await gateway.startDevice();
    script.duringFundingCheck = () => gateway.approve(FRIEND, device);

    assert.deepEqual(await gateway.approve(SUPPORTER, device), EXPIRED);
    assert.deepEqual(await deviceState(device.userCode), { status: "awaiting-sponsor", account_id: FRIEND });
});

test("an expired device can't be polled, approved, declined or claimed", async () => {
    await seedSponsorCode(database, SUPPORTER);
    const { script, gateway } = gatewayWith(SUPPORTER);
    const waiting = await gateway.startDevice();
    const parked = await gateway.parkDevice(FRIEND);
    script.now = NOW + 601;

    assert.deepEqual(await gateway.poll(waiting), { status: 400, body: { error: "expired_token" } });
    assert.deepEqual(await gateway.approve(SUPPORTER, waiting), EXPIRED);
    assert.deepEqual(await gateway.website(FRIEND, "/v2/device/decline", { device_id: parked.id }), EXPIRED);
    assert.deepEqual(await gateway.claim(FRIEND, parked), EXPIRED);
    assert.deepEqual(await seats(), []);
});

test("starting a device deletes sessions whose downloads have expired too, and keeps those a live token may need", async () => {
    const { script, gateway } = gatewayWith(SUPPORTER);
    const old = await gateway.startDevice();
    await gateway.approve(SUPPORTER, old);
    await gateway.poll(old);
    script.now = NOW + 1;
    const live = await gateway.startDevice();
    script.now = NOW + 601;
    await gateway.approve(SUPPORTER, live);
    assert.equal((await gateway.poll(live)).status, 200, "a token issued in the device session's last second");

    // The first session ended at NOW + 600; a token issued under it can live until NOW + 4200.
    script.now = NOW + 600 + 3600 + 1;
    const next = await gateway.startDevice();
    assert.deepEqual((await tableRows<{ user_code: string }>(database, "device_sessions")).map((row) => row.user_code), [live.userCode, next.userCode]);
    assert.deepEqual(await tableRows(database, "download_sessions", "expires_at"), [{ expires_at: NOW + 601 + 3600 }]);
});

test("a sponsor whose funding ended loses their seats, code and issued downloads at the friend's next sign-in, and no other sponsor does", async () => {
    await seedSeat(database, STRANGER, OTHER_FRIEND);
    await seedSponsorCode(database, STRANGER, STRANGER_CODE);
    await seedDownload(database, STRANGER, OTHER_FRIEND);
    const others = await sponsorState();
    const { script, gateway, device } = await sponsoredFriend();
    assert.equal((await gateway.poll(device)).status, 200);
    script.funded.delete(SUPPORTER);

    const again = await gateway.approve(FRIEND, await gateway.startDevice());
    assert.deepEqual(again.body, { outcome: "needs-sponsor", device_id: again.body.device_id, previous_sponsor_revoked: true });
    assert.deepEqual([others.seats.length, others.codes.length, others.downloads.length], [1, 1, 1]);
    assert.deepEqual(await sponsorState(), others);
});

test("an approved device whose sponsor's funding ended before the poll is 403 funding_required", async () => {
    const { script, gateway, device } = await sponsoredFriend();
    script.funded.delete(SUPPORTER);

    assert.deepEqual(await gateway.poll(device), FUNDING_REQUIRED);
    assert.deepEqual(await seats(), []);
});

test("a friend removed between approval and the poll gets no token", async () => {
    const { gateway, device } = await sponsoredFriend();
    await removeFriend(gateway);

    assert.deepEqual(await gateway.poll(device), FUNDING_REQUIRED);
    assert.deepEqual(await tableRows(database, "download_sessions"), []);
});

test("a friend removed during the poll gets no token", async () => {
    const { script, gateway, device } = await sponsoredFriend();
    script.duringFundingCheck = () => removeFriend(gateway);

    assert.deepEqual(await gateway.poll(device), FUNDING_REQUIRED);
    assert.deepEqual(await tableRows(database, "download_sessions"), []);
});

test("a poll that loses the consuming update to a concurrent poll is 409 already_used and issues nothing", async () => {
    const { script, gateway, device } = await sponsoredFriend();
    script.beforeTransaction = async () => assert.equal((await gateway.poll(device)).status, 200);

    assert.deepEqual(await gateway.poll(device), ALREADY_USED);
    assert.equal((await tableRows(database, "download_sessions")).length, 1, "only the concurrent poll's token");
});

test("one friend claiming on two devices at once spends one seat and approves both", async () => {
    await seedSponsorCode(database, SUPPORTER);
    const { script, gateway } = gatewayWith(SUPPORTER);
    const [first, second] = [await gateway.parkDevice(FRIEND), await gateway.parkDevice(FRIEND)];
    script.beforeTransaction = async () => assert.deepEqual(await gateway.claim(FRIEND, second), SPONSORED);

    assert.deepEqual(await gateway.claim(FRIEND, first), SPONSORED);
    assert.deepEqual(await seats(), [[SUPPORTER, FRIEND]]);
    assert.deepEqual([(await gateway.poll(first)).status, (await gateway.poll(second)).status], [200, 200]);
});

test("claiming again after this account's claim committed repeats sponsored-approved, and stays 400 expired for others", async () => {
    await seedSponsorCode(database, SUPPORTER);
    const { script, gateway } = gatewayWith(SUPPORTER);
    const device = await gateway.parkDevice(FRIEND);
    script.beforeTransaction = async () => assert.deepEqual(await gateway.claim(FRIEND, device), SPONSORED);
    assert.deepEqual(await gateway.claim(FRIEND, device), SPONSORED, "the slower request of a double click");

    await assertClaimRepeats(gateway, device);
    assert.equal((await gateway.poll(device)).status, 200);
    await assertClaimRepeats(gateway, device);
    script.now = NOW + 601;
    assert.deepEqual(await gateway.claim(FRIEND, device), EXPIRED, "an expired device");
});

test("claiming on a device approved through the account's own funding is 400 expired, since no code was redeemed", async () => {
    await seedSponsorCode(database, SUPPORTER);
    const { script, gateway } = gatewayWith(SUPPORTER);
    const device = await gateway.parkDevice(FRIEND);
    script.funded.add(FRIEND);
    assert.deepEqual(await gateway.approve(FRIEND, device), APPROVED);

    assert.deepEqual(await gateway.claim(FRIEND, device), EXPIRED);
});

test("a claim whose sponsor code is withdrawn or replaced meanwhile is 400 invalid_sponsor_code, spends no seat and leaves the device waiting", async () => {
    await seedSponsorCode(database, SUPPORTER);
    const { script, gateway } = gatewayWith(SUPPORTER);
    const device = await gateway.parkDevice(FRIEND);
    script.beforeTransaction = async () => {
        script.funded.delete(SUPPORTER);
        assert.deepEqual(await gateway.website(SUPPORTER, "/v2/sponsor/portal"), FUNDING_REQUIRED);
    };
    await assertCodeRefused(gateway, FRIEND, device, SPONSOR_CODE);
    assert.deepEqual(await seats(), [], "withdrawn");

    script.funded.add(SUPPORTER);
    await seedSponsorCode(database, SUPPORTER);
    script.beforeTransaction = async () => assert.equal((await gateway.website(SUPPORTER, "/v2/sponsor/code")).status, 200);
    await assertCodeRefused(gateway, FRIEND, device, SPONSOR_CODE);
    assert.deepEqual(await seats(), [], "replaced");
});

test("a claim whose device is declined meanwhile is 400 expired and spends no seat", async () => {
    await seedSponsorCode(database, SUPPORTER);
    const { script, gateway } = gatewayWith(SUPPORTER);
    const device = await gateway.parkDevice(FRIEND);
    script.beforeTransaction = () => gateway.website(FRIEND, "/v2/device/decline", { device_id: device.id });

    assert.deepEqual(await gateway.claim(FRIEND, device), EXPIRED);
    assert.deepEqual(await seats(), []);
});

test("a friend who takes another sponsor's seat during a claim is 409 already_sponsored", async () => {
    await seedSponsorCode(database, SUPPORTER);
    const { script, gateway } = gatewayWith(SUPPORTER, STRANGER);
    const device = await gateway.parkDevice(FRIEND);
    script.beforeTransaction = () => seedSeat(database, STRANGER, FRIEND);

    assert.deepEqual(await gateway.claim(FRIEND, device), { status: 409, body: { error: "already_sponsored" } });
    assert.deepEqual(await seats(), [[STRANGER, FRIEND]]);
});

test("a claim whose existing seat is removed meanwhile takes the seat again rather than approving without one", async () => {
    await seedSponsorCode(database, SUPPORTER);
    const { script, gateway } = gatewayWith(SUPPORTER);
    const device = await gateway.parkDevice(FRIEND);
    await seedSeat(database, SUPPORTER, FRIEND);
    script.beforeTransaction = () => removeFriend(gateway);

    assert.deepEqual(await gateway.claim(FRIEND, device), SPONSORED);
    assert.deepEqual(await seats(), [[SUPPORTER, FRIEND]]);
});

test("unknown and lapsed sponsors' codes are 400 invalid_sponsor_code, leave the device waiting, and end the lapsed sponsor's seats, code and downloads", async () => {
    const { script, gateway, device: earlier } = await sponsoredFriend();
    assert.equal((await gateway.poll(earlier)).status, 200);
    script.funded.delete(SUPPORTER);
    const device = await gateway.parkDevice(STRANGER);
    const before = await sponsorState();
    assert.deepEqual([before.seats.length, before.codes.length, before.downloads.length], [1, 1, 1]);

    await assertCodeRefused(gateway, STRANGER, device, "nope");
    await assertCodeRefused(gateway, STRANGER, device, "UNKN-UNKN-UNKN");
    assert.deepEqual(await sponsorState(), before);
    await assertCodeRefused(gateway, STRANGER, device, SPONSOR_CODE);
    assert.deepEqual(await sponsorState(), NOTHING_SPONSORED);
});

test("an account funded after it was parked can't redeem its own code", async () => {
    await seedSponsorCode(database, FRIEND);
    const { script, gateway } = gatewayWith();
    const device = await gateway.parkDevice(FRIEND);
    script.funded.add(FRIEND);

    assert.deepEqual(await gateway.claim(FRIEND, device), INVALID_SPONSOR_CODE);
});

test("a claim on a sponsor whose seats are all taken is 409 seats_full and leaves the device waiting for the friend", async () => {
    await seedSponsorCode(database, SUPPORTER);
    const { gateway } = gatewayWith(SUPPORTER);
    const device = await gateway.parkDevice(FRIEND);
    await fillSeats(SUPPORTER);
    assert.deepEqual(await gateway.claim(FRIEND, device), { status: 409, body: { error: "seats_full" } });
    assert.equal((await seats()).length, SPONSORED_ACCOUNT_LIMIT);
    assert.deepEqual(await deviceState(device.userCode), { status: "awaiting-sponsor", account_id: FRIEND });
});

test("a seat under a lapsed sponsor moves to the new sponsor", async () => {
    await seedSponsorCode(database, SUPPORTER);
    const { gateway } = gatewayWith(SUPPORTER);
    const device = await gateway.parkDevice(FRIEND);
    await seedSeat(database, STRANGER, FRIEND);

    assert.deepEqual(await gateway.claim(FRIEND, device), SPONSORED);
    assert.deepEqual(await seats(), [[SUPPORTER, FRIEND]]);
});

test("the sponsor portal lists only this sponsor's seats, oldest first and labelled", async () => {
    await seedSeat(database, SUPPORTER, FRIEND, NOW - 5);
    await seedSeat(database, STRANGER, numberedAccount(0), NOW - 30);
    await seedSeat(database, SUPPORTER, OTHER_FRIEND, NOW - 60);
    const { gateway } = gatewayWith(SUPPORTER);

    const portal = await gateway.website(SUPPORTER, "/v2/sponsor/portal");
    assert.deepEqual(portal.body, {
        seats: [{ account_id: OTHER_FRIEND, label: null, created_at: NOW - 60 }, { account_id: FRIEND, label: "Friend", created_at: NOW - 5 }],
        seat_limit: SPONSORED_ACCOUNT_LIMIT,
    });
});

test("a seat's label is the website's display name for the account, at most 64 characters, or null without one", async () => {
    const metadata = [{ display_name: "  Chosen name ", full_name: "Discord name" }, { display_name: " ", name: "🐎".repeat(70) }, null];
    for (const [index, profile] of metadata.entries()) {
        await seedAccount(database, numberedAccount(index), profile);
        await seedSeat(database, SUPPORTER, numberedAccount(index), NOW + index);
    }
    const portal = await gatewayWith(SUPPORTER).gateway.website(SUPPORTER, "/v2/sponsor/portal");
    assert.deepEqual((portal.body.seats as { label: unknown }[]).map((seat) => seat.label), ["Chosen name", "🐎".repeat(64), null]);
});

test("a new sponsor code replaces the previous one", async () => {
    const { gateway } = gatewayWith(SUPPORTER);
    const first = (await gateway.website(SUPPORTER, "/v2/sponsor/code")).body.sponsor_code as string;
    const second = (await gateway.website(SUPPORTER, "/v2/sponsor/code")).body.sponsor_code as string;
    assert.match(second, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/u);
    assert.deepEqual(await rows(database, "select code_hash from nightly_gateway_v2.sponsor_codes"), [{ code_hash: await sha256(second) }]);
    assert.notEqual(first, second);
});

test("every sponsor route is 403 funding_required for a lapsed sponsor and ends their seats, code and downloads", async () => {
    for (const [path, payload] of [["/v2/sponsor/portal", {}], ["/v2/sponsor/code", {}], ["/v2/sponsor/remove", { account_id: STRANGER }]] as const) {
        await clearV2Tables(database);
        const { script, gateway, device } = await sponsoredFriend();
        assert.equal((await gateway.poll(device)).status, 200);
        script.funded.delete(SUPPORTER);

        assert.deepEqual(await gateway.website(SUPPORTER, path, payload), FUNDING_REQUIRED, path);
        assert.deepEqual(await sponsorState(), NOTHING_SPONSORED, path);
    }
});

test("removing a seat ends that friend's downloads under this sponsor, never another friend's or another sponsor's", async () => {
    await seedSponsorCode(database, STRANGER, STRANGER_CODE);
    await seedSeat(database, SUPPORTER, OTHER_FRIEND);
    await seedDownload(database, SUPPORTER, OTHER_FRIEND);
    const kept = [await seats(), await tableRows(database, "download_sessions")];
    const { script, gateway, device } = await sponsoredFriend();
    assert.equal((await gateway.poll(device)).status, 200);
    assert.deepEqual(await removeFriend(gateway), { status: 200, body: { removed: true } });
    assert.deepEqual([await seats(), await tableRows(database, "download_sessions")], kept);

    script.funded.add(STRANGER);
    const moved = await gateway.parkDevice(FRIEND);
    await gateway.claim(FRIEND, moved, STRANGER_CODE);
    assert.equal((await gateway.poll(moved)).status, 200);
    await removeFriend(gateway);
    assert.deepEqual(await seats(), [[SUPPORTER, OTHER_FRIEND], [STRANGER, FRIEND]]);
    assert.deepEqual(await tableRows(database, "download_sessions", "sponsor_account_id::text as sponsor, account_id::text as friend"),
        [{ sponsor: SUPPORTER, friend: OTHER_FRIEND }, { sponsor: STRANGER, friend: FRIEND }]);
});

test("v2 refuses an implausible website key or bot token at boot", () => {
    const options = {
        database: failingDatabase(() => new Error("unexpected_query")), authenticate: async () => SUPPORTER,
        entitlements: new Entitlements([], noLog), log: noLog,
    };
    assert.throws(() => createNightlyGatewayV2Handler({ ...options, websiteKey: WEBSITE_KEY.slice(0, 31) }),
        /^Error: nightly_gateway_configuration_invalid: websiteKey$/u);
    assert.throws(() => createBotGuildMemberLookup(BOT_TOKEN.slice(0, 49), fetch), /^Error: nightly_gateway_configuration_invalid: discord\.botToken$/u);
});

test("website routes need the website key, and unknown paths are 404", async () => {
    const { gateway } = gatewayWith(SUPPORTER);
    for (const key of [null, "x".repeat(WEBSITE_KEY.length)]) {
        assert.deepEqual(await gateway.send(websiteRequest("/v2/sponsor/portal", {}, SUPPORTER, key)), { status: 401, body: { error: "unauthorized" } });
    }
    assert.equal((await gateway.website(SUPPORTER, "/v2/nope")).status, 404);
});

test("malformed input is 400 invalid_request, or invalid_code for a user code", async () => {
    const { gateway } = gatewayWith(SUPPORTER);
    const id = "55555555-5555-4555-8555-555555555555";
    const cases: [path: string, payload: unknown, error: string][] = [
        ["/v2/device/approve", {}, "invalid_code"],
        ["/v2/device/approve", { user_code: "ABCD-EFG" }, "invalid_code"],
        ["/v2/device/approve", [], "invalid_request"],
        ["/v2/device/decline", {}, "invalid_request"],
        ["/v2/device/decline", { device_id: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA" }, "invalid_request"],
        ["/v2/sponsorship/claim", { device_id: "nope", sponsor_code: SPONSOR_CODE }, "invalid_request"],
        ["/v2/sponsorship/claim", { device_id: id }, "invalid_request"],
        ["/v2/sponsorship/claim", { device_id: id, sponsor_code: "A".repeat(129) }, "invalid_request"],
        ["/v2/sponsor/portal", [], "invalid_request"],
        ["/v2/sponsor/code", null, "invalid_request"],
        ["/v2/sponsor/remove", { account_id: "nope" }, "invalid_request"],
    ];
    for (const [path, payload, error] of cases) {
        assert.deepEqual(await gateway.website(SUPPORTER, path, payload), { status: 400, body: { error } }, `${path} ${JSON.stringify(payload)}`);
    }
    for (const form of ["", "device_code=short"]) {
        assert.deepEqual(await gateway.send(installerRequest("/v2/device/token", form)), { status: 400, body: { error: "invalid_request" } }, form);
    }
});

test("a friend whose own funding is unreadable is approved by a still-funded sponsor's seat, and is 503 under a lapsed one", async () => {
    const { script, gateway } = gatewayWith(SUPPORTER);
    script.unreadable = new Set([FRIEND]);
    await seedSeat(database, SUPPORTER, FRIEND);
    assert.deepEqual(await gateway.approve(FRIEND, await gateway.startDevice()), SPONSORED);

    script.funded.delete(SUPPORTER);
    const device = await gateway.startDevice();
    assert.deepEqual(await gateway.approve(FRIEND, device), ENTITLEMENT_UNAVAILABLE);
    assert.deepEqual(await deviceState(device.userCode), { status: "pending", account_id: null });
});

test("a sponsor whose funding is unreadable keeps their seats, code and downloads, and the friend can poll again", async () => {
    const { script, gateway, device: earlier } = await sponsoredFriend();
    assert.equal((await gateway.poll(earlier)).status, 200);
    const device = await gateway.startDevice();
    assert.deepEqual(await gateway.approve(FRIEND, device), SPONSORED);
    const before = await sponsorState();
    assert.deepEqual([before.seats.length, before.codes.length, before.downloads.length], [1, 1, 1]);

    script.unreadable = new Set([SUPPORTER]);
    assert.deepEqual(await gateway.poll(device), ENTITLEMENT_UNAVAILABLE);
    assert.deepEqual(await gateway.approve(FRIEND, await gateway.startDevice()), ENTITLEMENT_UNAVAILABLE);
    assert.deepEqual(await sponsorState(), before);

    script.unreadable.clear();
    assert.equal((await gateway.poll(device)).status, 200);
});
