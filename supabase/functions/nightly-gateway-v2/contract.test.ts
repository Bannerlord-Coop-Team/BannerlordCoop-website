import assert from "node:assert/strict";
import { test } from "node:test";
import { CANONICAL_GATEWAY_ORIGIN, PUBLIC_MANUAL_SERVER_ORIGIN } from "../../../nightly-gateway/src/origins.ts";
import { createNightlyV2Client } from "../../../src/app/lib/nightly/v2-client.ts";
import { cryptoRandomBytes, randomSponsorCode } from "../_shared/nightly/tokens.ts";
import {
    body, discordScript, FRIEND as discordFriend, gatewayHandler, noLog, NOW, PATREON_ROLE,
    seedGrant, seedSeat, SPONSOR as discordSponsor, WEBSITE_KEY, websiteRequest,
} from "../nightly-gateway/test-harness.ts";
import { createV2Database, FRIEND, FUNCTION_URL, OTHER, SPONSOR, v2Gateway } from "./test-harness.ts";

/** Imported at run time only: the Worker is typed against its own globals, which the website's `tsc` doesn't have. */
const WORKER_ENTRY = "../../../nightly-gateway/src/index.ts";
type WorkerEntry = {
    createGateway(dependencies: { fetch: (url: string, init: RequestInit) => Promise<Response>; log: () => void }): {
        fetch(request: Request, env: unknown): Promise<Response>;
    };
};

test("the installer through the real Worker and the website's real client agree with the function on every v2 route", async () => {
    const database = await createV2Database();
    await database.query("insert into auth.users values ($1, $2)", [FRIEND, { display_name: "Friend" }]);
    const { handler } = await v2Gateway(database);
    const fetcher = (url: string, init: RequestInit) => handler(new Request(url, init));
    const worker = (await import(WORKER_ENTRY) as WorkerEntry).createGateway({ fetch: fetcher, log: noLog });
    const env = { LEGACY_R2_ORIGIN: PUBLIC_MANUAL_SERVER_ORIGIN, NIGHTLY_V2_FUNCTION_URL: FUNCTION_URL };
    // Posts a form to the Worker, as the installer does.
    const installer = (path: string, form: string) => worker.fetch(new Request(`${CANONICAL_GATEWAY_ORIGIN}${path}`, {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form,
    }), env);
    // Starts an installer and follows its link to the code the website's activate page receives.
    const start = async () => {
        const created = await installer("/v2/device/sessions", "client=installer");
        const session = await body(created);
        assert.deepEqual([created.status, session.expires_in, session.interval], [201, 600, 3]);
        const opened = await worker.fetch(new Request(session.verification_uri as string), env);
        assert.equal(opened.status, 302);
        const page = new URL(opened.headers.get("location")!);
        assert.equal(page.origin + page.pathname, "https://bannerlordcoop.com/nightly/v2/activate");
        const poll = () => installer("/v2/device/token", `device_code=${session.device_code as string}`);
        return { userCode: page.searchParams.get("code")!, poll };
    };
    const clientFor = (accountId: string) => createNightlyV2Client({ functionUrl: FUNCTION_URL, websiteKey: WEBSITE_KEY }, accountId, fetcher, noLog);
    const [sponsor, friend] = [clientFor(SPONSOR), clientFor(FRIEND)];

    const own = await start();
    assert.equal((await own.poll()).status, 428);
    assert.deepEqual(await sponsor.approveDevice(own.userCode), { ok: true, value: { outcome: "approved" } });
    const token = await own.poll();
    assert.deepEqual([token.status, Object.keys(await body(token)).sort()], [200, ["access_token", "expires_in", "token_type"]]);

    const parked = await friend.approveDevice((await start()).userCode);
    assert.ok(parked.ok && parked.value.outcome === "needs-sponsor");
    const code = await sponsor.createSponsorCode();
    assert.ok(code.ok);
    assert.equal((await friend.claimSponsorship(parked.value.deviceId, code.value)).ok, true);
    const listed = await sponsor.sponsorPortal();
    assert.ok(listed.ok);
    const handle = listed.value.seats[0]!.accountId;
    assert.match(handle, /^seat-[0-9a-f]{64}$/);
    assert.deepEqual(listed.value, {
        seats: [{ accountId: handle, label: "Friend", createdAt: new Date(NOW * 1000) }], seatLimit: 10, discordLinked: false,
    });
    assert.equal((await sponsor.removeSeat(handle)).ok, true);

    const declined = await start();
    const parkedAgain = await friend.approveDevice(declined.userCode);
    assert.ok(parkedAgain.ok && parkedAgain.value.outcome === "needs-sponsor");
    assert.equal((await friend.declineDevice(parkedAgain.value.deviceId)).ok, true);
    assert.equal((await declined.poll()).status, 403);
    assert.deepEqual(await friend.sponsorPortal(), { ok: false, status: 403, code: "funding_required" });
    await database.close();
});

test("a saved script can switch to website and back with an existing seat, old and new codes and in-flight polls", async (t) => {
    const db = await createV2Database();
    t.after(() => db.close());
    const modern = await v2Gateway(db);
    modern.script.funded.add(discordSponsor);
    const previous = randomSponsorCode(cryptoRandomBytes);
    await seedGrant(db, discordSponsor, previous);
    await seedSeat(db, discordSponsor, discordFriend);
    const old = gatewayHandler(db, discordScript({
        bot: { [discordSponsor]: { roles: [PATREON_ROLE] } },
        websiteFunding: async (account) => account === SPONSOR ? "funded" : "unfunded",
    }));
    const worker = (await import(WORKER_ENTRY) as WorkerEntry).createGateway({
        fetch: (url, init) => (url.startsWith(FUNCTION_URL) ? modern : old).handler(new Request(url, init)),
        log: noLog,
    });
    const env = {
        LEGACY_R2_ORIGIN: PUBLIC_MANUAL_SERVER_ORIGIN, NIGHTLY_V2_FUNCTION_URL: FUNCTION_URL,
        NIGHTLY_FUNCTION_URL: FUNCTION_URL.replace(/-v2$/, ""), NIGHTLY_DEVICE_FLOW: "discord",
    };
    const installer = (path: string, form: string) => worker.fetch(new Request(`${CANONICAL_GATEWAY_ORIGIN}/v1/device/${path}`, {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form,
    }), env);
    const start = async () => {
        const session = await body(await installer("sessions", "client=installer"));
        const uri = new URL(session.verification_uri as string);
        assert.equal(uri.origin + uri.pathname, CANONICAL_GATEWAY_ORIGIN + "/activate");
        assert.equal(uri.searchParams.get("v"), env.NIGHTLY_DEVICE_FLOW === "website" ? "2" : null);
        const poll = () => installer("token", `device_code=${session.device_code}`);
        assert.equal((await poll()).status, 428);
        return { userCode: session.user_code as string, deviceCode: session.device_code as string, poll };
    };
    const original = await start();
    env.NIGHTLY_DEVICE_FLOW = "website";
    const consent = await body(await old.handler(websiteRequest("/oauth/start", { purpose: "device", user_code: original.userCode })));
    const state = new URL(String(consent.authorize_url)).searchParams.get("state");
    const approved = await old.handler(websiteRequest("/oauth/complete", { state, code: "friend" }));
    assert.equal((await body(approved)).outcome, "sponsored-approved");
    assert.equal((await original.poll()).status, 200);
    const first = await start();
    const second = await start();
    const awaiting = await modern.approve(FRIEND, first);
    assert.equal((await modern.claim(FRIEND, awaiting.body.device_id, previous)).status, 200);
    const newer = await modern.approve(OTHER, second);
    assert.equal((await modern.claim(OTHER, newer.body.device_id, await modern.newCode())).status, 200);
    env.NIGHTLY_DEVICE_FLOW = "discord";
    assert.equal((await first.poll()).status, 200);
    assert.equal((await second.poll()).status, 200);
    assert.equal((await first.poll()).status, 409);
    await start();
    for (const [schema, count] of [["nightly_gateway", 1], ["nightly_gateway_v2", 2]] as const) {
        assert.equal((await db.query(`select 1 from ${schema}.download_sessions where expires_at > $1`, [NOW])).rows.length, count);
    }
});
