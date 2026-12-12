import { describe, expect, it, vi } from 'vitest';
import { processSubscriberNpcDisables } from '../lib/npc-disable';
import type { SubscriberAccessRow } from '../lib/subscribers';

vi.mock('server-only', () => ({}));

const subscriber: SubscriberAccessRow = {
  id: '4a76db7c-6cf6-4698-a2e5-2d2bbf758e14',
  platform: 'patreon',
  subscriber_email: 'member@example.com',
  subscriber_id: 'patron-1',
  is_active: false,
  has_claimed_npc_editor: true,
  has_claimed_wanderer_editor: false,
  has_claimed_lord_editor: false,
  npc_disable_pr_url: null,
  npc_disable_processed_at: null,
  npc_enable_pr_url: 'https://github.com/owner/repo/pull/3',
  npc_enable_processed_at: '2026-08-12T12:00:00.000Z',
  wanderer_disable_pr_url: null,
  wanderer_disable_processed_at: null,
  wanderer_enable_pr_url: null,
  wanderer_enable_processed_at: null,
  lord_disable_pr_url: null,
  lord_disable_processed_at: null,
  lord_enable_pr_url: null,
  lord_enable_processed_at: null,
  tier_id: null,
  tier_title: null,
  amount_sub: null,
  afdian_access_sent_at: null,
  created_at: '2026-08-11T00:00:00.000Z',
};

describe('subscriber NPC disabling', () => {
  it('opens and records one disable PR for an inactive claimed NPC', async () => {
    const submitDisable = vi.fn().mockResolvedValue({
      pullRequestUrl: 'https://github.test/pull/2',
      branch: 'disable-patreon-ref-base',
      path: 'deploy/ModuleData/coop_fixed_town_npcs.xml',
      alreadyDisabled: false,
    });
    const recordProcessed = vi.fn().mockResolvedValue(true);

    const result = await processSubscriberNpcDisables(
      [subscriber],
      { submitDisable, recordProcessed },
    );

    expect(result).toEqual({ created: 1, alreadyDisabled: 0, failed: 0 });
    expect(submitDisable).toHaveBeenCalledWith({
      npcIdentifier: '4a76db7c',
      userReference: expect.stringMatching(/^patreon-[a-f0-9]{16}$/),
      enablePullRequestUrl: 'https://github.com/owner/repo/pull/3',
    });
    expect(recordProcessed).toHaveBeenCalledWith(
      subscriber.id,
      'https://github.test/pull/2',
    );
  });

  it('leaves a failed disable pending for a later retry', async () => {
    const submitDisable = vi.fn().mockRejectedValue(new Error('NPC is not merged yet'));
    const recordProcessed = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      const result = await processSubscriberNpcDisables(
        [subscriber],
        { submitDisable, recordProcessed },
      );

      expect(result).toEqual({ created: 0, alreadyDisabled: 0, failed: 1 });
      expect(recordProcessed).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('skips a disable request that has already been processed', async () => {
    const submitDisable = vi.fn();

    await processSubscriberNpcDisables(
      [{ ...subscriber, npc_disable_processed_at: '2026-08-11T12:00:00.000Z' }],
      { submitDisable, recordProcessed: vi.fn() },
    );

    expect(submitDisable).not.toHaveBeenCalled();
  });
});
