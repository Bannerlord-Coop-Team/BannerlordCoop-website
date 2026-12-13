import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  currentWebsiteMember: vi.fn(),
  activatePatreonSubscriber: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/website-auth', async () => {
  const actual = await vi.importActual<typeof import('../lib/website-auth')>('../lib/website-auth');
  return { ...actual, currentWebsiteMember: mocks.currentWebsiteMember };
});
vi.mock('../lib/subscribers', () => ({ activatePatreonSubscriber: mocks.activatePatreonSubscriber }));

import { currentEditorSession } from '../lib/auth';

const future = new Date(Date.now() + 86_400_000).toISOString();
const row = { id: '4a76db7c-6cf6-4698-a2e5-2d2bbf758e14', platform: 'patreon', subscriber_id: '123', is_active: true };

function member(patreon: Partial<{ linked: boolean; patreonUserId: string | null; verification: string; tierIds: string[]; validUntil: string | null }> = {}) {
  return {
    state: 'signed_in',
    accountId: 'aaaaaaaa-1111-4111-8111-111111111111',
    email: 'Member@Example.com',
    patreon: { linked: true, patreonUserId: '123', verification: 'qualifying', tierIds: ['28995952'], validUntil: future, ...patreon },
  };
}

describe('editor session from the bannerlordcoop.com account', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentWebsiteMember.mockResolvedValue(member());
    mocks.activatePatreonSubscriber.mockResolvedValue(row);
  });

  it.each(['signed_out', 'impersonating', 'unavailable'] as const)('passes through %s without touching the database', async (state) => {
    mocks.currentWebsiteMember.mockResolvedValue({ state });
    await expect(currentEditorSession()).resolves.toEqual({ state });
    expect(mocks.activatePatreonSubscriber).not.toHaveBeenCalled();
  });

  it('asks for a Patreon link when the account has none', async () => {
    mocks.currentWebsiteMember.mockResolvedValue(member({ linked: false, patreonUserId: null, tierIds: [] }));
    await expect(currentEditorSession()).resolves.toEqual({ state: 'patreon_not_linked' });
  });

  it.each([
    ['a non-qualifying verdict', { verification: 'nonqualifying' }],
    ['an expired verdict', { validUntil: new Date(Date.now() - 1_000).toISOString() }],
    ['no verdict expiry', { validUntil: null }],
    ['a tier below Veteran', { tierIds: ['28995943'] }],
  ])('rejects %s without activating anything', async (_label, patreon) => {
    mocks.currentWebsiteMember.mockResolvedValue(member(patreon));
    await expect(currentEditorSession()).resolves.toMatchObject({ state: 'no_qualifying_membership' });
    expect(mocks.activatePatreonSubscriber).not.toHaveBeenCalled();
  });

  it('activates the Patreon row and returns the live tier that opens the most editors', async () => {
    mocks.currentWebsiteMember.mockResolvedValue(member({ tierIds: ['28995946', '28995955'] }));
    await expect(currentEditorSession()).resolves.toMatchObject({
      state: 'ready',
      subscriber: row,
      editorTier: { id: '28995955', name: 'Noble' },
    });
    expect(mocks.activatePatreonSubscriber).toHaveBeenCalledWith({ subscriberId: '123', email: 'Member@Example.com' });
  });
});
