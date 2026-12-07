// Email sign-in verification against injected Supabase auth clients, so the steps stay thin and testable.
import type { VerifyOtpParams } from "@supabase/supabase-js";

type AuthError = { message: string };
type SessionTokens = { access_token: string; refresh_token: string };

/** The one auth call that checks an emailed proof; the client it belongs to keeps whatever session it returns. */
export type OtpVerifier = {
    auth: {
        verifyOtp(params: VerifyOtpParams): Promise<{
            data: { user: { email?: string } | null; session: SessionTokens | null };
            error: AuthError | null;
        }>;
    };
};

/** The one auth call that installs a session in this browser's cookies. */
export type SessionInstaller = {
    auth: { setSession(tokens: SessionTokens): Promise<{ error: AuthError | null }> };
};

/** Why verification did not sign in: Supabase's non-empty message, a link for another account, or unknown with its cause to log. */
export type VerificationFailure =
    | { kind: "rejected"; message: string }
    | { kind: "wrongAccount" }
    | { kind: "unknown"; cause?: unknown };

/** Keeps Supabase's message as the failure, falling back to unknown with the error as its cause when it is empty. */
function rejection(error: AuthError): VerificationFailure {
    return error.message ? { kind: "rejected", message: error.message } : { kind: "unknown", cause: error };
}

/** Compares email addresses trimmed and case-insensitively. */
function sameEmail(verified: string | undefined, shown: string) {
    return verified?.trim().toLowerCase() === shown.trim().toLowerCase();
}

/** Signs in with the emailed code for email on the given browser client; resolves to null once signed in. */
export async function verifyCodeFor(supabase: OtpVerifier, email: string, code: string): Promise<VerificationFailure | null> {
    const { error } = await supabase.auth.verifyOtp({ type: "email", email, token: code });
    return error ? rejection(error) : null;
}

/**
 * Verifies the link's token_hash on a non-persisting client, then installs the session in the browser
 * only if it belongs to the shown email, so a link someone else sent never signs this browser in.
 */
export async function verifyLinkFor(
    verifier: OtpVerifier,
    browser: SessionInstaller,
    tokenHash: string,
    email: string,
): Promise<VerificationFailure | null> {
    const { data, error } = await verifier.auth.verifyOtp({ type: "email", token_hash: tokenHash });
    if (error) return rejection(error);
    if (!sameEmail(data.user?.email, email)) return { kind: "wrongAccount" };
    if (!data.session) return { kind: "unknown", cause: data };
    const { access_token, refresh_token } = data.session;
    const installed = await browser.auth.setSession({ access_token, refresh_token });
    return installed.error ? rejection(installed.error) : null;
}
