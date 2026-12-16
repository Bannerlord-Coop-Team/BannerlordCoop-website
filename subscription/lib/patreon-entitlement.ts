import { record } from './guards';

/**
 * The version-1 `patreon-entitlement` contract with the website's `website-account` Edge Function.
 * Both sides test against supabase/functions/_shared/patreon-entitlement.v1.json (the 200 body) and
 * patreon-entitlement-refused.v1.json (the 403 body for an admin "view as user" session).
 */

/** The error code the website sends with 403 when an admin "view as user" session asks for an entitlement. */
export const IMPERSONATION_REFUSED = 'impersonation_refused';

/** What the website concluded about the member's Patreon pledge. */
export interface PatreonVerdict {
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

/** The visitor as the website sees them: no usable session, an admin impersonation, an outage, or a member. */
export type WebsiteMember =
  | { state: 'signed_out' }
  | { state: 'impersonating' }
  | { state: 'unavailable' }
  | { state: 'signed_in'; email: string | null; patreon: PatreonEntitlement };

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
export function memberUnavailable(details: Record<string, unknown>): { state: 'unavailable' } {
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
  if (response.status === 403 && errorCode === IMPERSONATION_REFUSED) return { state: 'impersonating' };
  if (response.status !== 200) {
    return memberUnavailable({ entitlementStatus: response.status, errorCode, bodyError: response.bodyError });
  }
  const patreon = parsePatreonEntitlement(response.body, user.id);
  if (!patreon) {
    return memberUnavailable({
      reason: response.body === null ? 'entitlement_not_json' : 'entitlement_schema_mismatch',
      errorCode,
      bodyError: response.bodyError,
    });
  }
  return { state: 'signed_in', email: user.email ?? null, patreon };
}
