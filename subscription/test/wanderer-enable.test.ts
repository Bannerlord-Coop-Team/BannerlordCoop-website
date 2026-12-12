import { describe, expect, it, vi } from 'vitest';
import type { SubscriberAccessRow } from '../lib/subscribers';

vi.mock('server-only', () => ({}));

import { processSubscriberWandererEnables } from '../lib/wanderer-enable';

const subscriber: SubscriberAccessRow = {
  id: '4a76db7c-6cf6-4698-a2e5-2d2bbf758e14',
  platform: 'afdian',
  subscriber_email: 'ABC12345',
  subscriber_id: 'sponsor-1',
  is_active: true,
  has_claimed_npc_editor: false,
  has_claimed_wanderer_editor: true,
  has_claimed_lord_editor: false,
  npc_disable_pr_url: null,
  npc_disable_processed_at: null,
  npc_enable_pr_url: null,
  npc_enable_processed_at: null,
  wanderer_disable_pr_url: 'https://github.com/owner/repo/pull/4',
  wanderer_disable_processed_at: '2026-08-12T10:00:00.000Z',
  wanderer_enable_pr_url: null,
  wanderer_enable_processed_at: null,
  lord_disable_pr_url: null,
  lord_disable_processed_at: null,
  lord_enable_pr_url: null,
  lord_enable_processed_at: null,
  tier_id: 'tier-2',
  tier_title: 'Giga Supporter',
  amount_sub: null,
  afdian_access_sent_at: null,
  created_at: '2026-08-11T00:00:00.000Z',
};

describe('reactivated subscriber Wanderer enabling', () => {
  it('opens and records an enable request after a prior disable', async () => {
    const submitEnable = vi.fn().mockResolvedValue({
      pullRequestUrl: 'https://github.com/owner/repo/pull/5',
      branch: 'enable-wanderer',
      path: 'deploy/ModuleData/coop_wanderers.xml',
      alreadyEnabled: false,
    });
    const recordProcessed = vi.fn().mockResolvedValue(true);

    const result = await processSubscriberWandererEnables(
      [subscriber],
      { submitEnable, recordProcessed },
    );

    expect(submitEnable).toHaveBeenCalledWith({
      wandererIdentifier: '4a76db7c',
      userReference: expect.stringMatching(/^afdian-/),
      disablePullRequestUrl: 'https://github.com/owner/repo/pull/4',
    });
    expect(recordProcessed).toHaveBeenCalledWith(
      subscriber.id,
      'https://github.com/owner/repo/pull/5',
    );
    expect(result).toEqual({ created: 1, alreadyEnabled: 0, failed: 0 });
  });
});
