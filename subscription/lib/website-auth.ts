import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { isAuthApiError, isAuthSessionMissingError, type AuthError } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { record } from './guards';
import { websiteSupabaseConfig } from './website-config';

const REQUEST_TIMEOUT_MS = 8_000;

interface PatreonVerdict {
  verification: 'qualifying' | 'nonqualifying' | 'unknown' | 'review_required' | 'unverified';
  tierIds: string[];
  validUntil: string | null;
}

/**
 * The member's Patreon link and verdict. A link without a Patreon user ID counts as unlinked, so the
 * user ID exists exactly when `linked` is true and consumers narrow once on `linked`.
 */
export type PatreonEntitlement =
  | ({ linked: true; patreonUserId: string } & PatreonVerdict)
  | ({ linked: false } & PatreonVerdict);

export type WebsiteMember =
  | { state: 'signed_out' }
  | { state: 'impersonating' }
  | { state: 'unavailable' }
  | {
      state: 'signed_in';
      accountId: string;
      email: string | null;
      patreon: PatreonEntitlement;
    };

const VERIFICATIONS = new Set(['qualifying', 'nonqualifying', 'unknown', 'review_required', 'unverified']);

/** Patreon user and tier IDs are decimal strings. */
const PATREON_ID = /^[0-9]{1,30}$/;

/** Whether `value` is a Patreon user or tier ID: 1 to 30 decimal digits. */
function isPatreonId(value: unknown): value is string {
  return typeof value === 'string' && PATREON_ID.test(value);
}

/** Whether `value` is null or a Patreon ID; the website sends null for an unlinked account. */
function isNullablePatreonId(value: unknown): value is string | null {
  return value === null || isPatreonId(value);
}

/** Whether `value` is an array of Patreon tier IDs (an empty array passes). */
function isTierIdList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isPatreonId);
}

/** Whether `value` is null or a string Date.parse accepts. */
function isNullableTimestamp(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value)));
}

/** The member's entitlement from the website's version-1 response, or null when the body does not match it. */
export function parsePatreonEntitlement(input: unknown, accountId: string): PatreonEntitlement | null {
  const value = record(input);
  const valid = value !== undefined
    && value.version === 1
    && value.accountId === accountId
    && typeof value.linked === 'boolean'
    && isNullablePatreonId(value.patreonUserId)
    && VERIFICATIONS.has(value.verification as string)
    && isTierIdList(value.tierIds)
    && isNullableTimestamp(value.validUntil);
  if (!valid) return null;
  const verdict: PatreonVerdict = {
    verification: value.verification as PatreonVerdict['verification'],
    tierIds: value.tierIds as string[],
    validUntil: value.validUntil as string | null,
  };
  return value.linked === true && typeof value.patreonUserId === 'string'
    ? { linked: true, patreonUserId: value.patreonUserId, ...verdict }
    : { linked: false, ...verdict };
}

/**
 * What the website-account `patreon-entitlement` operation answered. `body` is null when it could not
 * be read as JSON; `bodyError` then says why (a timeout mid-body, a parse error).
 */
export interface EntitlementResponse {
  status: number;
  body: unknown;
  bodyError?: string;
}

/** Logs why the membership check failed and reports it as unavailable, never as signed out. */
function logUnavailable(details: Record<string, unknown>): { state: 'unavailable' } {
  console.error(JSON.stringify({ event: 'website_member_unavailable', ...details }));
  return { state: 'unavailable' };
}

/**
 * Decides the member's state from the entitlement response. A 401 means the session is no longer
 * valid. The website refuses admin "view as user" sessions with 403 impersonation_refused, so nobody
 * can submit a character for someone else. Anything else unexpected means the check is unavailable.
 */
export function websiteMemberFromResponse(
  response: EntitlementResponse,
  user: { id: string; email?: string | null },
): WebsiteMember {
  // The Edge Function's own error code, when it sent one, says why it failed.
  const errorCode = record(response.body)?.error;
  if (response.status === 401) return { state: 'signed_out' };
  if (response.status === 403 && errorCode === 'impersonation_refused') return { state: 'impersonating' };
  if (response.status !== 200) {
    return logUnavailable({ entitlementStatus: response.status, errorCode, bodyError: response.bodyError });
  }
  const patreon = parsePatreonEntitlement(response.body, user.id);
  if (!patreon) {
    return logUnavailable({
      reason: response.body === null ? 'entitlement_not_json' : 'entitlement_schema_mismatch',
      errorCode,
      bodyError: response.bodyError,
    });
  }
  return { state: 'signed_in', accountId: user.id, email: user.email ?? null, patreon };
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
 * is unavailable (logged), a missing or rejected session is signed out, and null means a usable
 * session, so go on to the entitlement.
 */
export function memberFromAuthResult({ accessToken, user, userError }: {
  accessToken: string | undefined;
  user: { id: string } | null;
  userError: AuthError | null;
}): WebsiteMember | null {
  if (userError && !isSignedOutAuthError(userError)) {
    return logUnavailable({ error: String(userError), status: 'status' in userError ? userError.status : undefined });
  }
  if (!accessToken || !user || userError) return { state: 'signed_out' };
  return null;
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
  const accessToken = sessionData.session?.access_token;
  const user = userData.user;
  const authOutcome = memberFromAuthResult({ accessToken, user, userError });
  if (authOutcome || !accessToken || !user) return authOutcome ?? { state: 'signed_out' };

  let response: Response;
  try {
    response = await fetch(`${url}/functions/v1/website-account`, {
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
  } catch (error) {
    return logUnavailable({ error: String(error), stack: error instanceof Error ? error.stack : undefined });
  }
  let bodyError: string | undefined;
  const body: unknown = await response.json().catch((error: unknown) => {
    bodyError = String(error);
    return null;
  });
  return websiteMemberFromResponse({ status: response.status, body, bodyError }, user);
}
