import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  currentWebsiteMember: vi.fn(),
  findSubscriberByIdentity: vi.fn(),
  applySubscriptionEvent: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/website-auth', async () => {
  const actual = await vi.importActual<typeof import('../lib/website-auth')>('../lib/website-auth');
  return { ...actual, currentWebsiteMember: mocks.currentWebsiteMember };
});
vi.mock('../lib/subscribers', () => ({ findSubscriberByIdentity: mocks.findSubscriberByIdentity }));
vi.mock('../lib/webhooks/persist', () => ({ applySubscriptionEvent: mocks.applySubscriptionEvent }));

import { currentEditorSession } from '../lib/auth';

const future = new Date(Date.now() + 86_400_000).toISOString();
const row = {
  id: '4a76db7c-6cf6-4698-a2e5-2d2bbf758e14',
  platform: 'patreon' as const,
  subscriber_email: 'member@example.com',
  subscriber_id: '123',
  is_active: true,
  has_claimed_npc_editor: true,
  has_claimed_wanderer_editor: false,
  has_claimed_lord_editor: false,
  tier_id: '28995952',
};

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
    vi.unstubAllEnvs();
    mocks.currentWebsiteMember.mockResolvedValue(member());
    mocks.findSubscriberByIdentity.mockResolvedValue(row);
  });

  it.each(['signed_out', 'impersonating', 'unavailable'] as const)('passes through %s without touching the database', async (state) => {
    mocks.currentWebsiteMember.mockResolvedValue({ state });
    await expect(currentEditorSession()).resolves.toEqual({ state });
    expect(mocks.findSubscriberByIdentity).not.toHaveBeenCalled();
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
    expect(mocks.applySubscriptionEvent).not.toHaveBeenCalled();
  });

  it('reuses the existing Patreon row, so imported claims and character IDs still apply', async () => {
    await expect(currentEditorSession()).resolves.toEqual({ state: 'ready', subscriber: row });
    expect(mocks.findSubscriberByIdentity).toHaveBeenCalledWith('patreon', '123');
    expect(mocks.applySubscriptionEvent).not.toHaveBeenCalled();
  });

  it('activates a new member with the tier that opens the most editors', async () => {
    const created = { ...row, tier_id: '28995955', has_claimed_npc_editor: false };
    mocks.findSubscriberByIdentity.mockResolvedValueOnce(null).mockResolvedValueOnce(created);
    mocks.currentWebsiteMember.mockResolvedValue(member({ tierIds: ['28995946', '28995955'] }));

    await expect(currentEditorSession()).resolves.toEqual({ state: 'ready', subscriber: created });
    expect(mocks.applySubscriptionEvent).toHaveBeenCalledWith({
      platform: 'patreon',
      subscriberId: '123',
      subscriberEmail: 'member@example.com',
      active: true,
      tierId: '28995955',
    });
  });

  it('reactivates a lapsed row and records an upgrade', async () => {
    mocks.findSubscriberByIdentity
      .mockResolvedValueOnce({ ...row, is_active: false })
      .mockResolvedValueOnce(row);
    await expect(currentEditorSession()).resolves.toMatchObject({ state: 'ready' });
    expect(mocks.applySubscriptionEvent).toHaveBeenCalledTimes(1);

    mocks.findSubscriberByIdentity
      .mockResolvedValueOnce({ ...row, tier_id: '28995946' })
      .mockResolvedValueOnce(row);
    await expect(currentEditorSession()).resolves.toMatchObject({ state: 'ready' });
    expect(mocks.applySubscriptionEvent).toHaveBeenCalledTimes(2);
  });

  it('reports unavailable when the row cannot be read back after activation', async () => {
    mocks.findSubscriberByIdentity.mockResolvedValue(null);
    await expect(currentEditorSession()).resolves.toEqual({ state: 'unavailable' });
  });
});
