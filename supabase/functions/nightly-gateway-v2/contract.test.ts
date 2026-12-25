import assert from "node:assert/strict";
import { test } from "node:test";
import { CANONICAL_GATEWAY_ORIGIN, PUBLIC_MANUAL_SERVER_ORIGIN } from "../../../nightly-gateway/src/origins.ts";
import { createNightlyV2Client } from "../../../src/app/lib/nightly/v2-client.ts";
import { body, noLog, NOW, WEBSITE_KEY } from "../nightly-gateway/test-harness.ts";
import { createV2Database, FRIEND, FUNCTION_URL, SPONSOR, v2Gateway } from "./test-harness.ts";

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
