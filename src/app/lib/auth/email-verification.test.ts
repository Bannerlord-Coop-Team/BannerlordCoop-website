import assert from "node:assert/strict";
import test from "node:test";
import type { VerifyOtpParams } from "@supabase/supabase-js";
import { type OtpVerifier, type SessionInstaller, verifyCodeFor, verifyLinkFor } from "./email-verification";

const tokens = { access_token: "access", refresh_token: "refresh" };

/** Fakes verifyOtp with a fixed response, recording each call's params. */
function fakeVerifier(response: Awaited<ReturnType<OtpVerifier["auth"]["verifyOtp"]>>) {
    const calls: VerifyOtpParams[] = [];
    const verifier: OtpVerifier = { auth: { verifyOtp: async (params) => { calls.push(params); return response; } } };
    return { verifier, calls };
}

/** Fakes setSession with the given error, recording each call's tokens. */
function fakeBrowser(error: { message: string } | null = null) {
    const calls: unknown[] = [];
    const browser: SessionInstaller = { auth: { setSession: async (session) => { calls.push(session); return { error }; } } };
    return { browser, calls };
}

test("installs a link's session in the browser when its account matches the shown email", async () => {
    const { verifier, calls: verified } = fakeVerifier({ data: { user: { email: "Commander@Example.com" }, session: tokens }, error: null });
    const { browser, calls: installed } = fakeBrowser();
    assert.equal(await verifyLinkFor(verifier, browser, "hash", " commander@example.com "), null);
    assert.deepEqual(verified, [{ type: "email", token_hash: "hash" }]);
    assert.deepEqual(installed, [tokens]);
});

test("never installs a link's session for a different account and reports wrongAccount", async () => {
    const { verifier } = fakeVerifier({ data: { user: { email: "attacker@example.com" }, session: tokens }, error: null });
    const { browser, calls: installed } = fakeBrowser();
    assert.deepEqual(await verifyLinkFor(verifier, browser, "hash", "victim@example.com"), { kind: "wrongAccount" });
    assert.deepEqual(installed, []);
});

test("returns Supabase's verify rejection as-is without installing a session", async () => {
    const { verifier } = fakeVerifier({ data: { user: null, session: null }, error: { message: "Token has expired or is invalid" } });
    const { browser, calls: installed } = fakeBrowser();
    assert.deepEqual(await verifyLinkFor(verifier, browser, "hash", "a@example.test"), { kind: "rejected", message: "Token has expired or is invalid" });
    assert.deepEqual(installed, []);
});

test("treats a failed session install as a failure", async () => {
    const { verifier } = fakeVerifier({ data: { user: { email: "a@example.test" }, session: tokens }, error: null });
    const { browser } = fakeBrowser({ message: "Auth session missing!" });
    assert.deepEqual(await verifyLinkFor(verifier, browser, "hash", "a@example.test"), { kind: "rejected", message: "Auth session missing!" });
});

test("verifies a typed code for its email and reports an empty Supabase message as unknown", async () => {
    const { verifier, calls } = fakeVerifier({ data: { user: null, session: null }, error: { message: "" } });
    assert.deepEqual(await verifyCodeFor(verifier, "a@example.test", "12345678"), { kind: "unknown" });
    assert.deepEqual(calls, [{ type: "email", email: "a@example.test", token: "12345678" }]);
});
