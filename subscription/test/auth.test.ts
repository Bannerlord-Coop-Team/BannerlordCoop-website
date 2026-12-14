import { describe, expect, it, vi } from 'vitest';
import type { SubscriberRow } from '../lib/subscribers';
import type { PatreonEntitlement, WebsiteMember } from '../lib/patreon-entitlement';

vi.mock('server-only', () => ({}));

import { currentEditorSession } from '../lib/auth';

const VALID_UNTIL = '2026-12-13T12:00:00.000Z';
const BEFORE_EXPIRY = () => Date.parse(VALID_UNTIL) - 1;
const row = { id: '4a76db7c-6cf6-4698-a2e5-2d2bbf758e14', platform: 'patreon', subscriber_id: '123' } as SubscriberRow;

function member(overrides: Partial<Record<keyof PatreonEntitlement | 'patreonUserId', unknown>> = {}): WebsiteMember {
  const patreon = { linked: true, patreonUserId: '123', verification: 'qualifying', tierIds: ['28995952'], validUntil: VALID_UNTIL, ...overrides };
  return {
    state: 'signed_in',
    email: 'Member@Example.com',
    patreon: patreon as PatreonEntitlement,
  };
}

describe('editor session', () => {
  it('finds or creates the Patreon row for a granted member', async () => {
    const findOrCreate = vi.fn().mockResolvedValue(row);
    const session = await currentEditorSession({ lookupMember: async () => member(), findOrCreate, now: BEFORE_EXPIRY });

    expect(session).toMatchObject({ state: 'ready', subscriber: row, editorTier: { name: 'Elite' } });
    expect(findOrCreate).toHaveBeenCalledWith({ subscriberId: '123', email: 'Member@Example.com' });
  });

  it('does not touch the database when access is not granted', async () => {
    const findOrCreate = vi.fn();
    await expect(currentEditorSession({ lookupMember: async () => ({ state: 'signed_out' }), findOrCreate }))
      .resolves.toEqual({ state: 'signed_out' });
    expect(findOrCreate).not.toHaveBeenCalled();
  });

  it('checks validUntil against the injected clock', async () => {
    const findOrCreate = vi.fn().mockResolvedValue(row);
    await expect(currentEditorSession({ lookupMember: async () => member(), findOrCreate, now: () => Date.parse(VALID_UNTIL) }))
      .resolves.toEqual({ state: 'no_qualifying_membership' });
    expect(findOrCreate).not.toHaveBeenCalled();
  });
});
