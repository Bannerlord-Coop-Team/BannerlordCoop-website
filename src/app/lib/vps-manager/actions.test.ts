import assert from "node:assert/strict";
import { test } from "node:test";
import { attemptAction, IntentKeys } from "./actions";
import { VpsManagerError } from "./http-client";

test("API4: one intent keeps its key through refusals and uncertain attempts, and gets a new one after it applied or ended outcome_unknown", async () => {
    let next = 0;
    const keys = new IntentKeys(() => `key-${++next}`);
    const attempts = [
        await attemptAction(() => Promise.reject(new VpsManagerError("vendor_unavailable", "Vendor unavailable"))),
        await attemptAction(() => Promise.reject(new VpsManagerError("timeout", "No answer"))),
        await attemptAction(() => Promise.reject(new VpsManagerError("outcome_unknown", "Outcome unknown"))),
        await attemptAction(() => Promise.resolve("done")),
    ];
    const used = attempts.map((attempt) => {
        const key = keys.keyFor("intent");
        keys.settle("intent", attempt.kind);
        return key;
    });

    assert.deepEqual(attempts.map((attempt) => attempt.kind), ["refused", "uncertain", "unknown", "applied"]);
    assert.deepEqual(used, ["key-1", "key-1", "key-1", "key-2"]);
    assert.equal(keys.keyFor("intent"), "key-3");
    assert.equal(keys.keyFor("another intent"), "key-4", "a different intent never shares a key");
});

test("UI6: a non-problem 5xx or a failure that is not a VPS Manager problem is uncertain, since the vendor may have applied it", async () => {
    const serverError = await attemptAction(() => Promise.reject(new VpsManagerError("server_error", "HTTP 502")));
    const unexpected = await attemptAction(() => Promise.reject(new Error("aborted")));

    assert.deepEqual([serverError.kind, unexpected.kind], ["uncertain", "uncertain"]);
});
