import { afterEach, describe, expect, it, vi } from 'vitest';
// The website's patreon-entitlement test asserts its handler output deep-equals this same file.
import fixture from '../../supabase/functions/_shared/patreon-entitlement.v1.json';

vi.mock('server-only', () => ({}));

import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError } from '@supabase/supabase-js';
import { patreonEntitlementIsCurrent } from '../lib/editor-access';
import { isSignedOutAuthError, memberFromAuthResult, parsePatreonEntitlement, websiteMemberFromResponse, type PatreonEntitlement } from '../lib/website-auth';

const { accountId } = fixture;
const user = { id: accountId, email: 'member@example.com' };

describe('website Patreon entitlement', () => {
  it('parses the shared patreon-entitlement contract fixture', () => {
    expect(parsePatreonEntitlement(fixture, accountId)).toEqual({
      linked: true,
      patreonUserId: fixture.patreonUserId,
      verification: 'qualifying',
      tierIds: fixture.tierIds,
      validUntil: fixture.validUntil,
    });
  });

  it.each([
    ['another account', { accountId: 'bbbbbbbb-1111-4111-8111-111111111111' }],
    ['an unknown version', { version: 2 }],
    ['an unknown verdict', { verification: 'yes' }],
    ['a malformed tier ID', { tierIds: ['28995952', 'x'] }],
    ['a malformed Patreon user ID', { patreonUserId: 'abc' }],
    ['an unparseable expiry', { validUntil: 'soon' }],
  ])('rejects a response for %s', (_label, change) => {
    expect(parsePatreonEntitlement({ ...fixture, ...change }, accountId)).toBeNull();
  });

  it('treats a link without a Patreon user ID as unlinked', () => {
    expect(parsePatreonEntitlement({ ...fixture, patreonUserId: null }, accountId)?.linked).toBe(false);
  });

  it('is current only while linked, qualifying and before validUntil', () => {
    const entitlement = parsePatreonEntitlement(fixture, accountId)!;
    const now = Date.parse(fixture.validUntil) - 60_000;
    expect(patreonEntitlementIsCurrent(entitlement, now)).toBe(true);
    expect(patreonEntitlementIsCurrent(entitlement, Date.parse(fixture.validUntil))).toBe(false);
    expect(patreonEntitlementIsCurrent({ ...entitlement, verification: 'unknown' }, now)).toBe(false);
    expect(patreonEntitlementIsCurrent({ ...entitlement, linked: false } as PatreonEntitlement, now)).toBe(false);
    expect(patreonEntitlementIsCurrent({ ...entitlement, validUntil: null }, now)).toBe(false);
  });
});

describe('website member from the entitlement response', () => {
  afterEach(() => vi.restoreAllMocks());

  it('signs the member in with the parsed entitlement', () => {
    expect(websiteMemberFromResponse({ status: 200, body: fixture }, user)).toMatchObject({
      state: 'signed_in',
      accountId,
      email: 'member@example.com',
      patreon: { linked: true, patreonUserId: fixture.patreonUserId },
    });
  });

  it('refuses an admin "view as user" session', () => {
    expect(websiteMemberFromResponse({ status: 403, body: { error: 'impersonation_refused' } }, user))
      .toEqual({ state: 'impersonating' });
  });

  it('treats a 401 as signed out', () => {
    expect(websiteMemberFromResponse({ status: 401, body: null }, user)).toEqual({ state: 'signed_out' });
  });

  it.each([
    ['a server error', { status: 500, body: null }, { entitlementStatus: 500 }],
    ['some other 403', { status: 403, body: { error: 'forbidden' } }, { entitlementStatus: 403, errorCode: 'forbidden' }],
    ['a response that is not JSON', { status: 200, body: null, bodyError: 'SyntaxError: Unexpected token' }, { reason: 'entitlement_not_json', bodyError: 'SyntaxError: Unexpected token' }],
    ['a body read that timed out', { status: 502, body: null, bodyError: 'TimeoutError: signal timed out' }, { entitlementStatus: 502, bodyError: 'TimeoutError: signal timed out' }],
    ['an entitlement for another account', { status: 200, body: { ...fixture, accountId: 'bbbbbbbb-1111-4111-8111-111111111111' } }, { reason: 'entitlement_schema_mismatch' }],
  ])('reports unavailable for %s and logs why', (_label, response, logged) => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(websiteMemberFromResponse(response, user)).toEqual({ state: 'unavailable' });
    expect(JSON.parse(String(consoleError.mock.calls[0][0]))).toMatchObject({ event: 'website_member_unavailable', ...logged });
  });
});

describe('Supabase Auth errors', () => {
  it.each([
    ['a missing session', new AuthSessionMissingError()],
    ['a rejected token', new AuthApiError('invalid JWT', 401, 'bad_jwt')],
    ['a 403 from Auth', new AuthApiError('forbidden', 403, undefined)],
  ])('reads %s as signed out', (_label, error) => {
    expect(isSignedOutAuthError(error)).toBe(true);
  });

  it.each([
    ['an Auth outage', new AuthApiError('unavailable', 503, undefined)],
    ['a rate limit', new AuthApiError('rate limited', 429, 'over_request_rate_limit')],
    ['a network failure', new AuthRetryableFetchError('fetch failed', 0)],
  ])('does not read %s as signed out', (_label, error) => {
    expect(isSignedOutAuthError(error)).toBe(false);
  });
});

describe('member from the Supabase Auth result', () => {
  const authUser = { id: accountId };
  afterEach(() => vi.restoreAllMocks());

  it('goes on to the entitlement for a validated session', () => {
    expect(memberFromAuthResult({ accessToken: 'token', user: authUser, userError: null })).toBeNull();
  });

  it.each([
    ['no session', { accessToken: undefined, user: null, userError: new AuthSessionMissingError() }],
    ['a token Auth rejected', { accessToken: 'token', user: null, userError: new AuthApiError('invalid JWT', 401, 'bad_jwt') }],
    ['a session without a user', { accessToken: 'token', user: null, userError: null }],
  ])('signs out for %s', (_label, result) => {
    expect(memberFromAuthResult(result)).toEqual({ state: 'signed_out' });
  });

  it('keeps the player signed in as unavailable during an Auth outage', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const userError = new AuthApiError('unavailable', 503, undefined);
    expect(memberFromAuthResult({ accessToken: 'token', user: null, userError })).toEqual({ state: 'unavailable' });
    expect(JSON.parse(String(consoleError.mock.calls[0][0]))).toMatchObject({ event: 'website_member_unavailable', status: 503 });
  });
});
