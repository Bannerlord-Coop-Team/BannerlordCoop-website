import assert from "node:assert/strict";
import test from "node:test";
import { sendControlPlaneAdmin } from "./control-plane-admin-protocol.ts";

// A fetch that never answers and rejects with the abort reason once its signal fires; its own timer keeps the event loop
// alive until then, because Node does not let AbortSignal.timeout's timer do so.
const neverAnswers: typeof fetch = (_input, init) => new Promise<Response>((_resolve, reject) => {
    const keepAlive = setTimeout(() => undefined, 60_000);
    init?.signal?.addEventListener("abort", () => { clearTimeout(keepAlive); reject(init.signal?.reason); }, { once: true });
});
const CALL = { fetch: neverAnswers, supabaseUrl: "https://project.supabase.co", publishableKey: "publishable-key", accessToken: "test-token", operation: "vps-hosts" };

test("TRM6: a CP-admin send past its timeout says it did not answer in time and keeps the abort as its cause", async () => {
    await assert.rejects(sendControlPlaneAdmin({ ...CALL, timeoutMilliseconds: 20 }), (error: Error) => {
        assert.equal(error.message, "The control plane did not answer within 0.02 s.");
        assert.equal((error.cause as Error).name, "TimeoutError");
        return true;
    });
});

test("TRM6: a CP-admin send cut off by the caller's deadline says so instead of naming its own timeout", async () => {
    await assert.rejects(sendControlPlaneAdmin({ ...CALL, timeoutMilliseconds: 60_000, signal: AbortSignal.timeout(10) }), (error: Error) => {
        assert.equal(error.message, "The control plane did not answer before the caller's deadline.");
        assert.equal((error.cause as Error).name, "TimeoutError");
        return true;
    });
});
