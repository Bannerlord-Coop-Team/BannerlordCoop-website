import { isAuthApiError, isAuthSessionMissingError, type AuthError } from "@supabase/supabase-js";

/** Whether an Auth error means no usable session (missing, or a token rejected with a 4xx), not an outage or rate limit. */
export function isSignedOutAuthError(error: AuthError): boolean {
    return isAuthSessionMissingError(error) || (isAuthApiError(error) && error.status < 500 && error.status !== 429);
}
