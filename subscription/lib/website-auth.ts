import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { isAuthApiError, isAuthSessionMissingError, type AuthError } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { record } from './guards';
import { websiteSupabaseConfig } from './website-config';

const REQUEST_TIMEOUT_MS = 8_000;

export interface PatreonEntitlement {
  linked: boolean;
  patreonUserId: string | null;
  verification: 'qualifying' | 'nonqualifying' | 'unknown' | 'review_required' | 'unverified';
  tierIds: string[];
  validUntil: string | null;
}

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

function isPatreonId(value: unknown): value is string {
  return typeof value === 'string' && PATREON_ID.test(value);
}

function isNullablePatreonId(value: unknown): value is string | null {
  return value === null || isPatreonId(value);
}

function isTierIdList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isPatreonId);
}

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
  return {
    linked: value.linked === true && value.patreonUserId !== null,
    patreonUserId: value.patreonUserId as string | null,
    verification: value.verification as PatreonEntitlement['verification'],
    tierIds: value.tierIds as string[],
    validUntil: value.validUntil as string | null,
  };
}

/** A qualifying, still-valid, linked Patreon membership. Tier IDs then decide which editors open. */
export function patreonEntitlementIsCurrent(patreon: PatreonEntitlement, now = Date.now()): patreon is PatreonEntitlement & { patreonUserId: string } {
  return patreon.linked
    && patreon.patreonUserId !== null
    && patreon.verification === 'qualifying'
    && patreon.validUntil !== null
    && Date.parse(patreon.validUntil) > now;
}

/** What the website-account `patreon-entitlement` operation answered. `body` is null when it was not JSON. */
export interface EntitlementResponse {
  status: number;
  body: unknown;
}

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
  if (response.status === 401) return { state: 'signed_out' };
  if (response.status === 403 && record(response.body)?.error === 'impersonation_refused') return { state: 'impersonating' };
  // The Edge Function's own error code, when it sent one, says why it failed.
  const errorCode = record(response.body)?.error;
  if (response.status !== 200) return logUnavailable({ entitlementStatus: response.status, errorCode });
  const patreon = parsePatreonEntitlement(response.body, user.id);
  if (!patreon) {
    return logUnavailable({ reason: response.body === null ? 'entitlement_not_json' : 'entitlement_schema_mismatch', errorCode });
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
  if (userError && !isSignedOutAuthError(userError)) {
    return logUnavailable({ error: String(userError), status: 'status' in userError ? userError.status : undefined });
  }
  if (!accessToken || !user || userError) return { state: 'signed_out' };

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
  const body: unknown = await response.json().catch(() => null);
  return websiteMemberFromResponse({ status: response.status, body }, user);
}
