import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  activateSubscriber: vi.fn(),
  deactivateSubscriber: vi.fn(),
  processSubscriberNpcDisables: vi.fn(),
  processSubscriberNpcEnables: vi.fn(),
  processSubscriberLordDisables: vi.fn(),
  processSubscriberLordEnables: vi.fn(),
  processSubscriberWandererDisables: vi.fn(),
  processSubscriberWandererEnables: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/subscribers', () => ({
  activateSubscriber: mocks.activateSubscriber,
  deactivateSubscriber: mocks.deactivateSubscriber,
}));
vi.mock('../lib/npc-disable', () => ({
  processSubscriberNpcDisables: mocks.processSubscriberNpcDisables,
}));
vi.mock('../lib/npc-enable', () => ({
  processSubscriberNpcEnables: mocks.processSubscriberNpcEnables,
}));
vi.mock('../lib/lord-disable', () => ({
  processSubscriberLordDisables: mocks.processSubscriberLordDisables,
}));
vi.mock('../lib/lord-enable', () => ({
  processSubscriberLordEnables: mocks.processSubscriberLordEnables,
}));
vi.mock('../lib/wanderer-disable', () => ({
  processSubscriberWandererDisables: mocks.processSubscriberWandererDisables,
}));
vi.mock('../lib/wanderer-enable', () => ({
  processSubscriberWandererEnables: mocks.processSubscriberWandererEnables,
}));

import { applySubscriptionEvent } from '../lib/webhooks/persist';

describe('subscription event persistence', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(['patreon', 'boosty', 'afdian'] as const)(
    'checks %s reactivations for a pending NPC enable',
    async (platform) => {
      const subscriber = {
        id: '4a76db7c-6cf6-4698-a2e5-2d2bbf758e14',
        platform,
        is_active: true,
        has_claimed_npc_editor: true,
        npc_disable_processed_at: '2026-08-12T10:00:00.000Z',
        npc_enable_processed_at: null,
      };
      mocks.activateSubscriber.mockResolvedValue(subscriber);
      mocks.processSubscriberNpcEnables.mockResolvedValue({
        created: 1,
        alreadyEnabled: 0,
        failed: 0,
      });
      mocks.processSubscriberWandererEnables.mockResolvedValue({
        created: 0,
        alreadyEnabled: 0,
        failed: 0,
      });
      mocks.processSubscriberLordEnables.mockResolvedValue({
        created: 0,
        alreadyEnabled: 0,
        failed: 0,
      });

      await expect(applySubscriptionEvent({
        platform,
        subscriberId: `${platform}-subscriber`,
        subscriberEmail: platform === 'afdian' ? null : 'member@example.com',
        active: true,
        tierId: 'eligible-tier',
        tierTitle: 'Eligible tier',
        monthlyAmount: 20,
      })).resolves.toEqual({ state: 'active' });

      expect(mocks.processSubscriberNpcEnables).toHaveBeenCalledWith([subscriber]);
      expect(mocks.processSubscriberWandererEnables).toHaveBeenCalledWith([subscriber]);
      expect(mocks.processSubscriberLordEnables).toHaveBeenCalledWith([subscriber]);
    },
  );

  it('starts NPC disable processing after marking a subscription inactive', async () => {
    const deactivatedSubscriber = {
      id: '4a76db7c-6cf6-4698-a2e5-2d2bbf758e14',
      is_active: false,
      has_claimed_npc_editor: true,
    };
    mocks.deactivateSubscriber.mockResolvedValue([deactivatedSubscriber]);
    mocks.processSubscriberNpcDisables.mockResolvedValue({
      created: 1,
      alreadyDisabled: 0,
      failed: 0,
    });
    mocks.processSubscriberWandererDisables.mockResolvedValue({
      created: 1,
      alreadyDisabled: 0,
      failed: 0,
    });
    mocks.processSubscriberLordDisables.mockResolvedValue({
      created: 1,
      alreadyDisabled: 0,
      failed: 0,
    });

    const result = await applySubscriptionEvent({
      platform: 'patreon',
      subscriberId: 'patron-1',
      subscriberEmail: 'member@example.com',
      active: false,
      monthlyAmount: 25,
    });

    expect(mocks.deactivateSubscriber).toHaveBeenCalledWith({
      platform: 'patreon',
      subscriberId: 'patron-1',
      email: 'member@example.com',
      tierId: undefined,
      tierTitle: undefined,
      monthlyAmount: null,
    });
    expect(mocks.processSubscriberNpcDisables).toHaveBeenCalledWith([deactivatedSubscriber]);
    expect(mocks.processSubscriberWandererDisables).toHaveBeenCalledWith([deactivatedSubscriber]);
    expect(mocks.processSubscriberLordDisables).toHaveBeenCalledWith([deactivatedSubscriber]);
    expect(result).toEqual({
      state: 'inactive',
      deactivated: 1,
      npcDisables: { created: 1, alreadyDisabled: 0, failed: 0 },
      wandererDisables: { created: 1, alreadyDisabled: 0, failed: 0 },
      lordDisables: { created: 1, alreadyDisabled: 0, failed: 0 },
    });
  });
});
