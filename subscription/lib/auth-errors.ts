import { isAuthApiError, isAuthSessionMissingError, type AuthError } from '@supabase/supabase-js';

/**
 * Auth errors that mean no usable session: a missing session or a token Supabase Auth rejected (a
 * 4xx other than 429). An outage or rate limit is not a sign-out. Same rule as the website's admin-actor.ts.
 */
export function isSignedOutAuthError(error: AuthError): boolean {
  return isAuthSessionMissingError(error) || (isAuthApiError(error) && error.status < 500 && error.status !== 429);
}
