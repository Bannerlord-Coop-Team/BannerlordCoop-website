import assert from "node:assert/strict";
import test from "node:test";
import { type OtpVerifier, type SessionInstaller, verifyLinkFor } from "./email-verification";

const tokens = { access_token: "access", refresh_token: "refresh" };

/** Fakes verifyOtp with a fixed response. */
function fakeVerifier(response: Awaited<ReturnType<OtpVerifier["auth"]["verifyOtp"]>>): OtpVerifier {
    return { auth: { verifyOtp: async () => response } };
}

/** Fakes setSession with the given error, recording each call's tokens. */
function fakeBrowser(error: { message: string } | null = null) {
    const calls: unknown[] = [];
    const browser: SessionInstaller = { auth: { setSession: async (session) => { calls.push(session); return { error }; } } };
    return { browser, calls };
}

test("reports a verified link with no session as unknown without installing one", async () => {
    const verifier = fakeVerifier({ data: { user: { email: "a@example.test" }, session: null }, error: null });
    const { browser, calls: installed } = fakeBrowser();
    assert.equal((await verifyLinkFor(verifier, browser, "hash", "a@example.test"))?.kind, "unknown");
    assert.deepEqual(installed, []);
});

test("returns Supabase's verify rejection as-is without installing a session", async () => {
    const verifier = fakeVerifier({ data: { user: null, session: null }, error: { message: "Token has expired or is invalid" } });
    const { browser, calls: installed } = fakeBrowser();
    assert.deepEqual(await verifyLinkFor(verifier, browser, "hash", "a@example.test"), { kind: "rejected", message: "Token has expired or is invalid" });
    assert.deepEqual(installed, []);
});

test("treats a failed session install as a failure", async () => {
    const verifier = fakeVerifier({ data: { user: { email: "a@example.test" }, session: tokens }, error: null });
    const { browser } = fakeBrowser({ message: "Auth session missing!" });
    assert.deepEqual(await verifyLinkFor(verifier, browser, "hash", "a@example.test"), { kind: "rejected", message: "Auth session missing!" });
});
