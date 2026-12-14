import { afterEach, describe, expect, it, vi } from 'vitest';
// The website's patreon-entitlement tests assert its handler output deep-equals these same files.
import fixture from '../../supabase/functions/_shared/patreon-entitlement.v1.json';
import refusedFixture from '../../supabase/functions/_shared/patreon-entitlement-refused.v1.json';
import { parsePatreonEntitlement, websiteMemberFromResponse } from '../lib/patreon-entitlement';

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
});

describe('website member from the entitlement response', () => {
  afterEach(() => vi.restoreAllMocks());

  it('signs the member in with the parsed entitlement', () => {
    expect(websiteMemberFromResponse({ status: 200, body: fixture }, user)).toEqual({
      state: 'signed_in',
      email: 'member@example.com',
      patreon: parsePatreonEntitlement(fixture, accountId),
    });
  });

  it('refuses an admin "view as user" session with the shared refusal fixture', () => {
    expect(websiteMemberFromResponse({ status: 403, body: refusedFixture }, user)).toEqual({ state: 'impersonating' });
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
