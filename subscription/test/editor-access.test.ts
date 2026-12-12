import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { bestPatreonEditorTier, subscriberEditorAccess } from '../lib/editor-access';

function patreonSubscriber(tierId: string | null) {
  return { platform: 'patreon' as const, tier_id: tierId };
}

describe('editor tier access', () => {
  beforeEach(() => {
    vi.stubEnv('PATREON_EDITOR_TIER_IDS', '28995946,28995952,28995955');
    vi.stubEnv('PATREON_WANDERER_EDITOR_TIER_IDS', '28995952,28995955');
    vi.stubEnv('PATREON_LORD_EDITOR_TIER_IDS', '28995955');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('allows Mega Supporters to use only the NPC editor', () => {
    expect(subscriberEditorAccess(patreonSubscriber('28995946'))).toEqual({
      npc: true,
      wanderer: false,
      lord: false,
    });
  });

  it('allows Giga Supporters to use NPC and Wanderer editors', () => {
    expect(subscriberEditorAccess(patreonSubscriber('28995952'))).toEqual({
      npc: true,
      wanderer: true,
      lord: false,
    });
  });

  it('allows Tera Supporters to use every editor', () => {
    expect(subscriberEditorAccess(patreonSubscriber('28995955'))).toEqual({
      npc: true,
      wanderer: true,
      lord: true,
    });
  });

  it('locks every editor below Patreon Mega', () => {
    expect(subscriberEditorAccess(patreonSubscriber('28995944'))).toEqual({
      npc: false,
      wanderer: false,
      lord: false,
    });
  });

  it('opens no editor for Boosty or Afdian rows, which are kept only as history', () => {
    expect(subscriberEditorAccess({ platform: 'boosty', tier_id: '28995955' })).toEqual({
      npc: false,
      wanderer: false,
      lord: false,
    });
    expect(subscriberEditorAccess({ platform: 'afdian', tier_id: '28995955' })).toEqual({
      npc: false,
      wanderer: false,
      lord: false,
    });
  });

  it('stores the tier that opens the most editors from a member\'s current tier IDs', () => {
    expect(bestPatreonEditorTier(['28995946', '28995955'])).toBe('28995955');
    expect(bestPatreonEditorTier(['28995946', '28995952'])).toBe('28995952');
    expect(bestPatreonEditorTier(['28995943', '28995946'])).toBe('28995946');
    expect(bestPatreonEditorTier(['28995943'])).toBeNull();
    expect(bestPatreonEditorTier([])).toBeNull();
  });
});
