import { describe, expect, it, vi } from 'vitest';
import type { SubscriberAccessRow } from '../lib/subscribers';

vi.mock('server-only', () => ({}));

import { processSubscriberLordDisables } from '../lib/lord-disable';

const subscriber: SubscriberAccessRow = {
  id: '4a76db7c-6cf6-4698-a2e5-2d2bbf758e14',
  platform: 'patreon',
  subscriber_email: 'member@example.com',
  subscriber_id: 'patron-1',
  is_active: false,
  has_claimed_npc_editor: false,
  has_claimed_wanderer_editor: false,
  has_claimed_lord_editor: true,
  npc_disable_pr_url: null,
  npc_disable_processed_at: null,
  npc_enable_pr_url: null,
  npc_enable_processed_at: null,
  wanderer_disable_pr_url: null,
  wanderer_disable_processed_at: null,
  wanderer_enable_pr_url: null,
  wanderer_enable_processed_at: null,
  lord_disable_pr_url: null,
  lord_disable_processed_at: null,
  lord_enable_pr_url: 'https://github.com/owner/repo/pull/5',
  lord_enable_processed_at: '2026-08-13T10:00:00.000Z',
  tier_id: '28995955',
  tier_title: 'Tera Supporter',
  amount_sub: null,
  afdian_access_sent_at: null,
  created_at: '2026-08-11T00:00:00.000Z',
};

describe('expired subscriber Lord disabling', () => {
  it('opens and records a disable request only for a claimed Lord', async () => {
    const submitDisable = vi.fn().mockResolvedValue({
      pullRequestUrl: 'https://github.com/owner/repo/pull/6',
      branch: 'disable-lord',
      path: 'deploy/ModuleData/coop_minor_faction_lords.xml',
      alreadyDisabled: false,
    });
    const recordProcessed = vi.fn().mockResolvedValue(true);

    const result = await processSubscriberLordDisables(
      [subscriber, { ...subscriber, id: 'other', has_claimed_lord_editor: false }],
      { submitDisable, recordProcessed },
    );

    expect(submitDisable).toHaveBeenCalledWith({
      lordIdentifier: '4a76db7c',
      userReference: expect.stringMatching(/^patreon-/),
      enablePullRequestUrl: 'https://github.com/owner/repo/pull/5',
    });
    expect(recordProcessed).toHaveBeenCalledWith(
      subscriber.id,
      'https://github.com/owner/repo/pull/6',
    );
    expect(result).toEqual({ created: 1, alreadyDisabled: 0, failed: 0 });
  });
});
