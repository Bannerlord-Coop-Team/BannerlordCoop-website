import assert from "node:assert/strict";
import test from "node:test";
import fixture from "../../../tests/fixtures/region-mail-v1.json";
import { createRegionRequestNotifier, type ControlPlaneCall } from "./region-request-notification.ts";
import { createScheduledRegionMail } from "./scheduled-region-mail.ts";
import { SmtpDeliveryUnknownError, SmtpError, type SmtpMessage } from "./smtp.ts";

const { manual, automatic } = fixture;
const sender = { from: "admin@example.test", siteUrl: "https://bannerlordcoop.com" };
const mailDatabase = {
    supabaseUrl: "https://edge.example.test", serviceKey: "synthetic-existing-service-role",
    fetch: (async (url, init) => {
        assert.equal(String(url), `https://edge.example.test/rest/v1/rpc/${manual.messageRpc}`);
        assert.equal(init?.method, "POST");
        assert.equal(new Headers(init?.headers).get("authorization"), "Bearer synthetic-existing-service-role");
        assert.deepEqual(JSON.parse(String(init?.body)), manual.messageInput);
        return Response.json(manual.messageResult);
    }) as typeof fetch,
};

test("manual Re-notify claims the exact unknown delivery and settles only after SMTP accepts it", async () => {
    const sends: SmtpMessage[] = [];
    const calls: string[] = [];
    const notify = createRegionRequestNotifier({ ...sender, ...mailDatabase, send: async message => { sends.push(message); } });
    const call: ControlPlaneCall = async (operation, input) => {
        calls.push(operation);
        if (operation === manual.claim.operation) {
            assert.deepEqual(input, manual.claim.input);
            assert.equal(sends.length, 0);
            return { status: 200, body: { ok: true, result: manual.claimResult } };
        }
        assert.equal(operation, manual.settle.operation);
        assert.deepEqual(input, manual.settle.input);
        assert.equal(sends.length, 1);
        return { status: 200, body: { ok: true, result: manual.settleResult } };
    };
    const result = await notify(manual.claim.input, call);
    assert.deepEqual(result, { ok: true, result: { requestId: manual.claim.input.requestId, notifiedAt: manual.settleResult.notifiedAt, sent: true } });
    assert.deepEqual(calls, [manual.claim.operation, manual.settle.operation]);
    assert.deepEqual(sends[0].to, ["owner@example.test"]);
    assert.match(sends[0].text, /https:\/\/bannerlordcoop\.com\/servers/u);
});

test("neither stale authority nor a lost claim sends email", async () => {
    let sends = 0;
    const notify = createRegionRequestNotifier({ ...sender, ...mailDatabase,
        fetch: async () => assert.fail("No private mail read without an opaque claim"), send: async () => { sends++; } });
    for (const status of [403, 409, 200, 400]) {
        const outcome = await notify(manual.claim.input, async () => ({ status, body: { recipient: "untrusted@example.test" } }));
        assert.equal(outcome.ok, false);
    }
    assert.equal(sends, 0);
});

test("does not send when the current verified address is missing after a manual claim", async () => {
    const notify = createRegionRequestNotifier({ ...sender, ...mailDatabase, fetch: async () => Response.json(null),
        send: async () => assert.fail("A missing verified address cannot send") });
    const result = await notify(manual.claim.input, async (operation, input) => {
        if (operation === manual.claim.operation) return { status: 200, body: { ok: true, result: manual.claimResult } };
        assert.equal(operation, manual.settle.operation);
        assert.deepEqual(input, { ...manual.settle.input, outcome: "rejected" });
        return { status: 200, body: { ok: true, result: { notifiedAt: null } } };
    });
    assert.equal(result.ok, false);
});

test("the scheduled path settles uncertain acceptance without logging SMTP text or releasing the claim", async () => {
    const calls: string[] = [];
    const logs: string[] = [];
    let claimed = false;
    const run = createScheduledRegionMail({ ...sender, supabaseUrl: "https://edge.example.test",
        serviceKey: "synthetic-existing-service-role", log: value => logs.push(value),
        send: async () => { throw new SmtpDeliveryUnknownError("raw SMTP reply owner@example.test"); },
        fetch: async (url, init) => {
            const path = String(url).split("/").at(-1)!;
            calls.push(path);
            const input = JSON.parse(String(init?.body));
            if (path === automatic.claimRpc) {
                assert.deepEqual(input, automatic.claimInput);
                if (claimed) return Response.json(null);
                claimed = true;
                return Response.json(automatic.claimResult);
            }
            assert.equal(path, automatic.settleRpc);
            assert.deepEqual(input, automatic.settleInput);
            return Response.json(automatic.settleResult);
        },
    });
    await run();
    assert.deepEqual(calls, [automatic.claimRpc, automatic.settleRpc, automatic.claimRpc]);
    assert.deepEqual(logs, ["region_mail_acceptance_unknown"]);
});

test("classifies a definitive SMTP rejection and records no successful timestamp", async () => {
    const logs: string[] = [];
    const notify = createRegionRequestNotifier({ ...sender, ...mailDatabase, log: value => logs.push(value),
        send: async () => { throw new SmtpError("550 raw recipient@example.test"); } });
    const result = await notify(manual.claim.input, async (operation, input) => {
        if (operation === manual.claim.operation) return { status: 200, body: { ok: true, result: manual.claimResult } };
        assert.equal(input.outcome, "rejected");
        return { status: 200, body: { ok: true, result: { notifiedAt: null } } };
    });
    assert.equal(result.ok, false);
    assert.deepEqual(logs, ["region_mail_rejected"]);
});
