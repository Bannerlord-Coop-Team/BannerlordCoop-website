import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { parsePatreonEntitlement, patreonEntitlementIsCurrent } from '../lib/website-auth';

const accountId = 'aaaaaaaa-1111-4111-8111-111111111111';
const valid = {
  version: 1,
  accountId,
  linked: true,
  patreonUserId: '123',
  verification: 'qualifying',
  tierIds: ['28995952'],
  verifiedAt: '2026-12-12T10:00:00.000Z',
  validUntil: '2026-12-13T10:00:00.000Z',
  paidAccessEndedAt: null,
};

describe('website Patreon entitlement', () => {
  it('parses the website-account patreon-entitlement response', () => {
    expect(parsePatreonEntitlement(valid, accountId)).toEqual({
      linked: true,
      patreonUserId: '123',
      verification: 'qualifying',
      tierIds: ['28995952'],
      validUntil: '2026-12-13T10:00:00.000Z',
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
    expect(() => parsePatreonEntitlement({ ...valid, ...change }, accountId)).toThrow();
  });

  it('treats a link without a Patreon user ID as unlinked', () => {
    expect(parsePatreonEntitlement({ ...valid, patreonUserId: null }, accountId).linked).toBe(false);
  });

  it('is current only while linked, qualifying and before validUntil', () => {
    const entitlement = parsePatreonEntitlement(valid, accountId);
    const now = Date.parse('2026-12-12T12:00:00.000Z');
    expect(patreonEntitlementIsCurrent(entitlement, now)).toBe(true);
    expect(patreonEntitlementIsCurrent(entitlement, Date.parse(valid.validUntil))).toBe(false);
    expect(patreonEntitlementIsCurrent({ ...entitlement, verification: 'unknown' }, now)).toBe(false);
    expect(patreonEntitlementIsCurrent({ ...entitlement, linked: false }, now)).toBe(false);
    expect(patreonEntitlementIsCurrent({ ...entitlement, validUntil: null }, now)).toBe(false);
  });
});
