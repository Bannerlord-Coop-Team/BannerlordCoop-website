import { describe, expect, it, vi } from 'vitest';
import type { SubscriberRow } from '../lib/subscribers';
import type { PatreonEntitlement, WebsiteMember } from '../lib/website-auth';

vi.mock('server-only', () => ({}));

import { currentEditorSession } from '../lib/auth';
import { editorAccess } from '../lib/editor-access';

const NOW = Date.parse('2026-12-13T12:00:00.000Z');
// Far enough ahead to stay valid for currentEditorSession, which reads the real clock.
const future = '2099-01-01T00:00:00.000Z';
const row = { id: '4a76db7c-6cf6-4698-a2e5-2d2bbf758e14', platform: 'patreon', subscriber_id: '123' } as SubscriberRow;

function member(overrides: Partial<Record<keyof PatreonEntitlement | 'patreonUserId', unknown>> = {}): WebsiteMember {
  const patreon = { linked: true, patreonUserId: '123', verification: 'qualifying', tierIds: ['28995952'], validUntil: future, ...overrides };
  return {
    state: 'signed_in',
    accountId: 'aaaaaaaa-1111-4111-8111-111111111111',
    email: 'Member@Example.com',
    patreon: patreon as PatreonEntitlement,
  };
}

describe('editor access from the live website member', () => {
  it.each(['signed_out', 'impersonating', 'unavailable'] as const)('passes through %s', (state) => {
    expect(editorAccess({ state }, NOW)).toEqual({ state });
  });

  it('asks for a Patreon link when the account has none', () => {
    expect(editorAccess(member({ linked: false, patreonUserId: undefined, tierIds: [] }), NOW)).toEqual({ state: 'patreon_not_linked' });
  });

  it.each([
    ['a non-qualifying verdict', { verification: 'nonqualifying' }],
    ['an expired verdict', { validUntil: new Date(NOW - 1_000).toISOString() }],
    ['no verdict expiry', { validUntil: null }],
    ['a tier below Veteran', { tierIds: ['28995943'] }],
  ])('rejects %s', (_label, patreon) => {
    expect(editorAccess(member(patreon), NOW)).toMatchObject({ state: 'no_qualifying_membership' });
  });

  it('grants a current member with an editor tier', () => {
    expect(editorAccess(member({ tierIds: ['28995955'] }), NOW)).toMatchObject({
      state: 'granted',
      patreonUserId: '123',
      email: 'Member@Example.com',
      editorTier: { id: '28995955', name: 'Noble' },
    });
  });
});

describe('editor session', () => {
  it('activates the Patreon row for a granted member', async () => {
    const activate = vi.fn().mockResolvedValue(row);
    const session = await currentEditorSession({ lookupMember: async () => member(), activate });

    expect(session).toMatchObject({ state: 'ready', subscriber: row, editorTier: { name: 'Elite' } });
    expect(activate).toHaveBeenCalledWith({ subscriberId: '123', email: 'Member@Example.com' });
  });

  it('does not touch the database when access is not granted', async () => {
    const activate = vi.fn();
    await expect(currentEditorSession({ lookupMember: async () => ({ state: 'signed_out' }), activate }))
      .resolves.toEqual({ state: 'signed_out' });
    expect(activate).not.toHaveBeenCalled();
  });
});
