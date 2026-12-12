import { describe, expect, it, vi } from 'vitest';
import { processSubscriberNpcEnables } from '../lib/npc-enable';
import type { SubscriberAccessRow } from '../lib/subscribers';

vi.mock('server-only', () => ({}));

const subscriber: SubscriberAccessRow = {
  id: '4a76db7c-6cf6-4698-a2e5-2d2bbf758e14',
  platform: 'boosty',
  subscriber_email: 'member@example.com',
  subscriber_id: 'boosty-1',
  is_active: true,
  has_claimed_npc_editor: true,
  has_claimed_wanderer_editor: false,
  has_claimed_lord_editor: false,
  npc_disable_pr_url: 'https://github.com/owner/repo/pull/2',
  npc_disable_processed_at: '2026-08-12T10:00:00.000Z',
  npc_enable_pr_url: null,
  npc_enable_processed_at: null,
  wanderer_disable_pr_url: null,
  wanderer_disable_processed_at: null,
  wanderer_enable_pr_url: null,
  wanderer_enable_processed_at: null,
  lord_disable_pr_url: null,
  lord_disable_processed_at: null,
  lord_enable_pr_url: null,
  lord_enable_processed_at: null,
  tier_id: '4035416',
  tier_title: 'Mega sponsor',
  amount_sub: 2_000,
  afdian_access_sent_at: null,
  created_at: '2026-08-11T00:00:00.000Z',
};

describe('subscriber NPC enabling', () => {
  it('opens and records one enable PR for a reactivated claimed NPC', async () => {
    const submitEnable = vi.fn().mockResolvedValue({
      pullRequestUrl: 'https://github.test/pull/3',
      branch: 'enable-boosty-ref-base',
      path: 'deploy/ModuleData/coop_fixed_town_npcs.xml',
      alreadyEnabled: false,
    });
    const recordProcessed = vi.fn().mockResolvedValue(true);

    const result = await processSubscriberNpcEnables(
      [subscriber],
      { submitEnable, recordProcessed },
    );

    expect(result).toEqual({ created: 1, alreadyEnabled: 0, failed: 0 });
    expect(submitEnable).toHaveBeenCalledWith({
      npcIdentifier: '4a76db7c',
      userReference: expect.stringMatching(/^boosty-[a-f0-9]{16}$/),
      disablePullRequestUrl: 'https://github.com/owner/repo/pull/2',
    });
    expect(recordProcessed).toHaveBeenCalledWith(
      subscriber.id,
      'https://github.test/pull/3',
    );
  });

  it('leaves a failed enable pending for the next provider event', async () => {
    const submitEnable = vi.fn().mockRejectedValue(new Error('GitHub unavailable'));
    const recordProcessed = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      const result = await processSubscriberNpcEnables(
        [subscriber],
        { submitEnable, recordProcessed },
      );

      expect(result).toEqual({ created: 0, alreadyEnabled: 0, failed: 1 });
      expect(recordProcessed).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('does not submit another enable after the current cycle is processed', async () => {
    const submitEnable = vi.fn();

    await processSubscriberNpcEnables(
      [{ ...subscriber, npc_enable_processed_at: '2026-08-12T12:00:00.000Z' }],
      { submitEnable, recordProcessed: vi.fn() },
    );

    expect(submitEnable).not.toHaveBeenCalled();
  });

  it('does not submit an enable for a normally active NPC with no prior disable', async () => {
    const submitEnable = vi.fn();

    await processSubscriberNpcEnables(
      [{ ...subscriber, npc_disable_pr_url: null, npc_disable_processed_at: null }],
      { submitEnable, recordProcessed: vi.fn() },
    );

    expect(submitEnable).not.toHaveBeenCalled();
  });
});
