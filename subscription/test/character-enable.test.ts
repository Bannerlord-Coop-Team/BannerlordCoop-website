import { describe, expect, it, vi } from 'vitest';
import type { EditorTab } from '../lib/editor-tabs';
import type { SubscriberRow } from '../lib/subscribers';

vi.mock('server-only', () => ({}));

import { reenableDisabledCharacters } from '../lib/character-enable';

function patreonRow(overrides: Partial<SubscriberRow> = {}): SubscriberRow {
  return {
    id: '4a76db7c-6cf6-4698-a2e5-2d2bbf758e14',
    platform: 'patreon',
    subscriber_email: 'member@example.com',
    subscriber_id: '123',
    has_claimed_npc_editor: false,
    has_claimed_wanderer_editor: false,
    has_claimed_lord_editor: false,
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
    lord_enable_pr_url: null,
    lord_enable_processed_at: null,
    ...overrides,
  };
}

function disabled(editor: EditorTab, overrides: Partial<SubscriberRow> = {}): SubscriberRow {
  return patreonRow({
    [`has_claimed_${editor}_editor`]: true,
    [`${editor}_disable_pr_url`]: 'https://github.com/owner/repo/pull/2',
    [`${editor}_disable_processed_at`]: '2026-08-12T10:00:00.000Z',
    ...overrides,
  });
}

describe.each(['npc', 'wanderer', 'lord'] as const)('re-enabling a disabled %s', (editor) => {
  it('opens and records one enable PR', async () => {
    const submitEnable = vi.fn().mockResolvedValue({ pullRequestUrl: 'https://github.test/pull/3' });
    const recordProcessed = vi.fn().mockResolvedValue(true);

    const result = await reenableDisabledCharacters(disabled(editor), { submitEnable, recordProcessed });

    expect(result).toEqual({ enabled: [editor], failed: [] });
    expect(submitEnable).toHaveBeenCalledOnce();
    expect(submitEnable).toHaveBeenCalledWith(editor, {
      characterIdentifier: '4a76db7c',
      userReference: expect.stringMatching(/^patreon-[a-f0-9]{16}$/),
      disablePullRequestUrl: 'https://github.com/owner/repo/pull/2',
    });
    expect(recordProcessed).toHaveBeenCalledWith(editor, '4a76db7c-6cf6-4698-a2e5-2d2bbf758e14', 'https://github.test/pull/3');
  });

  it('leaves a failed enable pending for the next visit', async () => {
    const recordProcessed = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const result = await reenableDisabledCharacters(disabled(editor), {
        submitEnable: vi.fn().mockRejectedValue(new Error('GitHub unavailable')),
        recordProcessed,
      });
      expect(result).toEqual({ enabled: [], failed: [editor] });
      expect(recordProcessed).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it.each([
    ['already re-enabled', { [`${editor}_enable_processed_at`]: '2026-08-12T12:00:00.000Z' }],
    ['never disabled', { [`${editor}_disable_pr_url`]: null, [`${editor}_disable_processed_at`]: null }],
    ['not claimed', { [`has_claimed_${editor}_editor`]: false }],
  ])('does nothing for a character that is %s', async (_label, overrides) => {
    const submitEnable = vi.fn();
    await reenableDisabledCharacters(disabled(editor, overrides), { submitEnable, recordProcessed: vi.fn() });
    expect(submitEnable).not.toHaveBeenCalled();
  });
});

describe('re-enabling several disabled characters', () => {
  it('keeps enabling the other characters when one enable fails', async () => {
    const row = patreonRow({
      ...disabled('npc'),
      has_claimed_lord_editor: true,
      lord_disable_pr_url: 'https://github.com/owner/repo/pull/5',
      lord_disable_processed_at: '2026-08-12T10:00:00.000Z',
    });
    const submitEnable = vi.fn((editor: EditorTab) => (editor === 'npc'
      ? Promise.reject(new Error('GitHub unavailable'))
      : Promise.resolve({ pullRequestUrl: 'https://github.test/pull/6', branch: 'b', path: 'p', alreadyEnabled: false })));
    const recordProcessed = vi.fn().mockResolvedValue(true);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const result = await reenableDisabledCharacters(row, { submitEnable, recordProcessed });

      expect(result).toEqual({ enabled: ['lord'], failed: ['npc'] });
      expect(recordProcessed).toHaveBeenCalledOnce();
      expect(recordProcessed).toHaveBeenCalledWith('lord', row.id, 'https://github.test/pull/6');
    } finally {
      consoleError.mockRestore();
    }
  });
});
