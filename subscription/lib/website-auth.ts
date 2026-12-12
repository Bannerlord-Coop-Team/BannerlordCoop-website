import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { websiteSupabaseConfig } from './website-config';

export { WEBSITE_ACCOUNT_PATH, WEBSITE_LOGIN_PATH, websiteSupabaseConfig } from './website-config';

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

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parsePatreonEntitlement(value: unknown, accountId: string): PatreonEntitlement {
  if (
    !record(value)
    || value.version !== 1
    || value.accountId !== accountId
    || typeof value.linked !== 'boolean'
    || (value.patreonUserId !== null && (typeof value.patreonUserId !== 'string' || !/^[0-9]{1,30}$/.test(value.patreonUserId)))
    || !VERIFICATIONS.has(value.verification as string)
    || !Array.isArray(value.tierIds)
    || !value.tierIds.every((id) => typeof id === 'string' && /^[0-9]{1,30}$/.test(id))
    || (value.validUntil !== null && (typeof value.validUntil !== 'string' || !Number.isFinite(Date.parse(value.validUntil))))
  ) {
    throw new Error('Invalid Patreon entitlement response');
  }
  return {
    linked: value.linked && value.patreonUserId !== null,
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

async function postJson(url: string, body: unknown, accessToken: string, publishableKey: string): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    cache: 'no-store',
    redirect: 'manual',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      apikey: publishableKey,
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

/**
 * Resolves the visitor's bannerlordcoop.com account and Patreon membership. Admin "view as user"
 * sessions are reported as `impersonating` so nobody can submit a character for someone else.
 */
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
  if (!accessToken || !user || userError) return { state: 'signed_out' };

  try {
    const [contextResponse, entitlementResponse] = await Promise.all([
      postJson(`${url}/rest/v1/rpc/website_session_context`, { p_action: 'membership', p_request_id: crypto.randomUUID() }, accessToken, publishableKey),
      postJson(`${url}/functions/v1/website-account`, { operation: 'patreon-entitlement' }, accessToken, publishableKey),
    ]);
    if (contextResponse.status === 401 || entitlementResponse.status === 401) return { state: 'signed_out' };
    if (!contextResponse.ok || !entitlementResponse.ok) {
      console.error(JSON.stringify({
        event: 'website_member_unavailable',
        sessionContextStatus: contextResponse.status,
        entitlementStatus: entitlementResponse.status,
      }));
      return { state: 'unavailable' };
    }
    const context: unknown = await contextResponse.json();
    if (!record(context) || !('impersonationId' in context)) throw new Error('Invalid session context');
    if (context.impersonationId !== null) return { state: 'impersonating' };

    return {
      state: 'signed_in',
      accountId: user.id,
      email: user.email ?? null,
      patreon: parsePatreonEntitlement(await entitlementResponse.json(), user.id),
    };
  } catch (error) {
    console.error(JSON.stringify({ event: 'website_member_unavailable', error: String(error) }));
    return { state: 'unavailable' };
  }
}
