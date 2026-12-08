import assert from "node:assert/strict";
import { test } from "node:test";
import { attemptWrite } from "./manager-write";
import { createHttpVpsManagerWrites } from "./http-writes";

const KEY = "intent-key-0123456789";
const ACCEPTED = { actionType: "vps.reboot", auditEventId: null, acceptedAt: "2026-12-01T00:00:00.000Z", providerId: "provider-a", vpsId: "vps-1" };

/** Builds writes over a fake fetch that records each request and answers it with `respond`, by default accepting it. */
function recordingWrites(respond: () => Response = () => Response.json(ACCEPTED, { status: 202 })) {
    const requests: Request[] = [];
    const writes = createHttpVpsManagerWrites({
        configuredUrl: "https://vps-manager.example.com",
        accessToken: async () => "admin-access-token",
        fetch: async (input) => {
            requests.push(input as Request);
            return respond();
        },
    });
    return { writes, requests };
}

test("API4, API8: each write sends the caller's Idempotency-Key and its body, leaving out a blank reason", async () => {
    const { writes, requests } = recordingWrites();

    await writes.cancelAtTermEnd({ providerId: "provider-a", vpsId: "vps-1", reason: "  " }, KEY);
    await writes.reinstall({ providerId: "provider-a", vpsId: "vps-1", imageId: "debian-12", reason: "Fresh key" }, KEY);
    await writes.payInvoice({ providerId: "provider-a", invoiceId: "inv-1", expectedAmountMicrocents: 1_234_000_000 }, KEY);
    await writes.createOrder("provider-a", { planId: "plan-s", regionId: "us-west", imageId: "debian-12", name: "us-west-7", reason: "" }, KEY);

    assert.deepEqual(requests.map((request) => [request.method, new URL(request.url).pathname, request.headers.get("idempotency-key")]), [
        ["POST", "/v1/providers/provider-a/vps/vps-1/cancel-at-term-end", KEY],
        ["POST", "/v1/providers/provider-a/vps/vps-1/reinstall", KEY],
        ["POST", "/v1/providers/provider-a/invoices/inv-1/pay", KEY],
        ["POST", "/v1/providers/provider-a/orders", KEY],
    ]);
    assert.deepEqual(await Promise.all(requests.map((request) => request.json())), [
        {},
        { imageId: "debian-12", reason: "Fresh key" },
        { expectedAmount: { amountMicrocents: 1_234_000_000, currency: "USD" } },
        { planId: "plan-s", regionId: "us-west", imageId: "debian-12", name: "us-west-7" },
    ]);
});

test("UI6: a write that got no response, a timeout, an empty 2xx or a non-problem 5xx is uncertain, since the vendor may have applied it", async () => {
    const answers: Record<string, () => Response> = {
        unreachable: () => { throw new TypeError("fetch failed"); },
        timeout: () => { throw new DOMException("The operation timed out.", "TimeoutError"); },
        "empty 2xx": () => new Response(null, { status: 204 }),
        "non-problem 5xx": () => new Response("<html>Bad gateway</html>", { status: 502, headers: { "content-type": "text/html" } }),
    };

    for (const [answer, respond] of Object.entries(answers)) {
        const outcome = await attemptWrite(() => recordingWrites(respond).writes.reboot({ providerId: "provider-a", vpsId: "vps-1" }, KEY));
        assert.equal(outcome.kind, "uncertain", answer);
    }
});
