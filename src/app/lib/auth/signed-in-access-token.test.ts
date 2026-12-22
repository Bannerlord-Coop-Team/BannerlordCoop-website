import assert from "node:assert/strict";
import test from "node:test";
import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError, type AuthError } from "@supabase/supabase-js";
import { signedInAccessToken, type SignedInAuth } from "./signed-in-access-token";

/** Builds an auth stub for a verified user id and a cookie session's user id (null means none), and the error of each read. */
function auth(
    userId: string | null,
    sessionUserId: string | null,
    userError: AuthError | null = null,
    sessionError: AuthError | null = null,
): SignedInAuth {
    return {
        getUser: async () => ({ data: { user: userId === null ? null : { id: userId } }, error: userError }),
        getSession: async () => ({
            data: { session: sessionUserId === null ? null : { access_token: `token-of-${sessionUserId}`, user: { id: sessionUserId } } },
            error: sessionError,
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
    for (const outage of outages) {
        await assert.rejects(signedInAccessToken(auth(null, "user-a", outage)), outage, "verifying the user");
        await assert.rejects(signedInAccessToken(auth("user-a", null, null, outage)), outage, "reading the session");
    }
    const signedOut = [new AuthApiError("invalid JWT", 403, "bad_jwt"), new AuthSessionMissingError()];
    for (const error of signedOut) {
        assert.equal(await signedInAccessToken(auth(null, "user-a", error)), null, `verifying the user: ${error.name}`);
        assert.equal(await signedInAccessToken(auth("user-a", null, null, error)), null, `reading the session: ${error.name}`);
    }
});
