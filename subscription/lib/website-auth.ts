import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { isAuthApiError, isAuthSessionMissingError, type AuthError } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { memberUnavailable, websiteMemberFromResponse, type EntitlementResponse, type WebsiteMember } from './patreon-entitlement';
import { websiteSupabaseConfig } from './website-config';

const REQUEST_TIMEOUT_MS = 8_000;

/** A Supabase Auth user, as far as this app reads it. */
interface AuthUser {
  id: string;
  email?: string | null;
}

/**
 * Auth errors that mean no usable session: a missing session or a token Supabase Auth rejected (a
 * 4xx other than 429). An outage or rate limit is not a sign-out. Same rule as the website's admin-actor.ts.
 */
export function isSignedOutAuthError(error: AuthError): boolean {
  return isAuthSessionMissingError(error) || (isAuthApiError(error) && error.status < 500 && error.status !== 429);
}

/**
 * Decides what Supabase Auth's answer means before the entitlement is fetched: an outage or rate limit
 * is unavailable (logged), a missing or rejected session is signed out, and anything else is a usable
 * session carrying the token and user the entitlement request needs.
 */
export function memberFromAuthResult({ accessToken, user, userError }: {
  accessToken: string | undefined;
  user: AuthUser | null;
  userError: AuthError | null;
}): { state: 'session'; accessToken: string; user: AuthUser } | WebsiteMember {
  if (userError && !isSignedOutAuthError(userError)) {
    return memberUnavailable({ error: String(userError), status: 'status' in userError ? userError.status : undefined });
  }
  if (!accessToken || !user || userError) return { state: 'signed_out' };
  return { state: 'session', accessToken, user };
}

/**
 * Sends the `patreon-entitlement` request to the website-account Edge Function and reads the answer.
 * A body that is not JSON gives `body: null` with the reason in `bodyError`; a failed request rejects.
 */
export async function requestPatreonEntitlement(
  { url, publishableKey, accessToken }: { url: string; publishableKey: string; accessToken: string },
  fetchImpl: typeof fetch = fetch,
): Promise<EntitlementResponse> {
  const response = await fetchImpl(`${url}/functions/v1/website-account`, {
    method: 'POST',
    cache: 'no-store',
    redirect: 'manual',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      apikey: publishableKey,
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ operation: 'patreon-entitlement' }),
  });
  let bodyError: string | undefined;
  const body: unknown = await response.json().catch((error: unknown) => {
    bodyError = String(error);
    return null;
  });
  return { status: response.status, body, bodyError };
}

/** Resolves the visitor's bannerlordcoop.com account and Patreon membership from the session cookie. */
export async function currentWebsiteMember(): Promise<WebsiteMember> {
  const { url, publishableKey } = websiteSupabaseConfig();
  const cookieStore = await cookies();
  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() { return cookieStore.getAll(); },
      setAll(cookiesToSet) {
        try { cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); }
        catch { /* Server components cannot write cookies; proxy.ts refreshes sessions first. */ }
      },
    },
  });

  // getUser validates the access token with Supabase Auth instead of trusting the cookie's contents.
  const [{ data: sessionData }, { data: userData, error: userError }] = await Promise.all([
    supabase.auth.getSession(),
    supabase.auth.getUser(),
  ]);
  const auth = memberFromAuthResult({ accessToken: sessionData.session?.access_token, user: userData.user, userError });
  if (auth.state !== 'session') return auth;

  try {
    const response = await requestPatreonEntitlement({ url, publishableKey, accessToken: auth.accessToken });
    return websiteMemberFromResponse(response, auth.user);
  } catch (error) {
    return memberUnavailable({ error: String(error), stack: error instanceof Error ? error.stack : undefined });
  }
}
