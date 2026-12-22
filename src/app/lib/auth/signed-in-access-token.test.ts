import assert from "node:assert/strict";
import test from "node:test";
import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError, type AuthError } from "@supabase/supabase-js";
import { signedInAccessToken, type SignedInAuth } from "./signed-in-access-token";

/** Builds an auth stub for a verified user id (or the error verifying it) and a cookie session's user id; null means none. */
function auth(userId: string | null, sessionUserId: string | null, error: AuthError | null = null): SignedInAuth {
    return {
        getUser: async () => ({ data: { user: userId === null ? null : { id: userId } }, error }),
        getSession: async () => ({
            data: { session: sessionUserId === null ? null : { access_token: `token-of-${sessionUserId}`, user: { id: sessionUserId } } },
        }),
    };
}

test("only a session of the verified user gives its token; no user, no session or another user's session is signed out", async () => {
    assert.equal(await signedInAccessToken(auth(null, "user-a")), null, "no verified user");
    assert.equal(await signedInAccessToken(auth("user-a", null)), null, "no session");
    assert.equal(await signedInAccessToken(auth("user-a", "user-b")), null, "another user's session");
    assert.equal(await signedInAccessToken(auth("user-a", "user-a")), "token-of-user-a");
});

test("an Auth outage is an error, while a rejected token or a missing session is signed out", async () => {
    const outages = [new AuthRetryableFetchError("fetch failed", 0), new AuthApiError("upstream unavailable", 500, "unexpected_failure")];
    for (const outage of outages) await assert.rejects(signedInAccessToken(auth(null, "user-a", outage)), outage);
    const signedOut = [new AuthApiError("invalid JWT", 403, "bad_jwt"), new AuthSessionMissingError()];
    for (const error of signedOut) assert.equal(await signedInAccessToken(auth(null, "user-a", error)), null, error.name);
});
