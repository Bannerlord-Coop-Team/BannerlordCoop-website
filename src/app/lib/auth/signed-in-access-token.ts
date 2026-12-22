import type { AuthError } from "@supabase/supabase-js";
import { isSignedOutAuthError } from "./signed-out-error";

/** The two Supabase Auth reads the check needs: the verified user, and the session taken unverified from cookies. */
export type SignedInAuth = {
    getUser(): Promise<{ data: { user: { id: string } | null }; error: AuthError | null }>;
    getSession(): Promise<{ data: { session: { access_token: string; user: { id: string } } | null }; error: AuthError | null }>;
};

/**
 * The verified user's access token, or null when nobody is signed in or the session belongs to another user. An Auth
 * failure that says nothing about the session, such as an outage, throws.
 */
export async function signedInAccessToken(auth: SignedInAuth): Promise<string | null> {
    const { data: { user }, error: userError } = await auth.getUser();
    if (userError && !isSignedOutAuthError(userError)) throw userError;
    if (!user) return null;
    const { data: { session }, error: sessionError } = await auth.getSession();
    if (sessionError && !isSignedOutAuthError(sessionError)) throw sessionError;
    if (!session || session.user.id !== user.id) return null;
    return session.access_token;
}
