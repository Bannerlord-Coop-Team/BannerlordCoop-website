import { describe, expect, it, vi } from 'vitest';
import type { SubscriberAccessRow } from '../lib/subscribers';

vi.mock('server-only', () => ({}));

import { processSubscriberLordEnables } from '../lib/lord-enable';

const subscriber: SubscriberAccessRow = {
  id: '4a76db7c-6cf6-4698-a2e5-2d2bbf758e14',
  platform: 'boosty',
  subscriber_email: 'member@example.com',
  subscriber_id: 'boosty-1',
  is_active: true,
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
  lord_disable_pr_url: 'https://github.com/owner/repo/pull/6',
  lord_disable_processed_at: '2026-08-13T09:00:00.000Z',
  lord_enable_pr_url: null,
  lord_enable_processed_at: null,
  tier_id: '4035418',
  tier_title: 'Chief sponsor',
  amount_sub: null,
  afdian_access_sent_at: null,
  created_at: '2026-08-11T00:00:00.000Z',
};

describe('reactivated subscriber Lord enabling', () => {
  it('opens and records an enable request after a prior disable', async () => {
    const submitEnable = vi.fn().mockResolvedValue({
      pullRequestUrl: 'https://github.com/owner/repo/pull/7',
      branch: 'enable-lord',
      path: 'deploy/ModuleData/coop_minor_faction_lords.xml',
      alreadyEnabled: false,
    });
    const recordProcessed = vi.fn().mockResolvedValue(true);

    const result = await processSubscriberLordEnables(
      [subscriber],
      { submitEnable, recordProcessed },
    );

    expect(submitEnable).toHaveBeenCalledWith({
      lordIdentifier: '4a76db7c',
      userReference: expect.stringMatching(/^boosty-/),
      disablePullRequestUrl: 'https://github.com/owner/repo/pull/6',
    });
    expect(recordProcessed).toHaveBeenCalledWith(
      subscriber.id,
      'https://github.com/owner/repo/pull/7',
    );
    expect(result).toEqual({ created: 1, alreadyEnabled: 0, failed: 0 });
  });
});
