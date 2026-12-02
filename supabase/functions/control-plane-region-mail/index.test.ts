import assert from "node:assert/strict";
import { test } from "node:test";
import { createRegionMailHandler } from "../_shared/region-mail.ts";
import { SmtpDeliveryUnknownError, SmtpError, type SmtpMessage } from "../_shared/smtp.ts";
import fixture from "../../../tests/fixtures/region-mail-v1.json";

const credential = "a".repeat(64);
const message = fixture.mail.request;

function request(key = credential, input: unknown = message) {
    return new Request("https://edge.example.test/functions/v1/control-plane-region-mail", {
        method: "POST", headers: { "x-region-mail-key": key, "content-type": "application/json" }, body: JSON.stringify(input),
    });
}

test("authenticates the scoped caller, validates the closed envelope and sends the shared capacity email", async () => {
    const sends: SmtpMessage[] = [];
    const handler = createRegionMailHandler({ credential, sender: { from: "admin@example.test" }, send: async mail => { sends.push(mail); } });
    assert.equal((await handler(request("b".repeat(64)))).status, 401);
    assert.equal((await handler(request(credential, { ...message, text: "arbitrary mail" }))).status, 400);
    assert.equal(sends.length, 0);
    assert.deepEqual(await (await handler(request())).json(), fixture.mail.response);
    assert.deepEqual(sends[0].to, ["owner@example.test"]);
    assert.match(sends[0].subject, /France/u);
    assert.match(sends[0].text, /https:\/\/bannerlordcoop\.com\/servers/u);
});

test("distinguishes definitive SMTP failures from unconfirmed acceptance", async () => {
    for (const [error, outcome] of [[new SmtpError("rejected"), "retry"], [new SmtpDeliveryUnknownError("lost reply"), "unknown"]]) {
        const handler = createRegionMailHandler({ credential, sender: { from: "admin@example.test" }, send: async () => { throw error; } });
        assert.deepEqual(await (await handler(request())).json(), { version: 1, deliveryId: message.deliveryId, outcome });
    }
});
