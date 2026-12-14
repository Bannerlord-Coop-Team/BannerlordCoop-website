import { describe, expect, it } from 'vitest';
import { bestPatreonEditorTier, editorAccess, editorStatuses, PATREON_EDITOR_TIERS } from '../lib/editor-access';
import type { PatreonEntitlement, WebsiteMember } from '../lib/patreon-entitlement';

const NOW = Date.parse('2026-12-13T12:00:00.000Z');
const LATER = new Date(NOW + 60_000).toISOString();

function member(overrides: Partial<Record<keyof PatreonEntitlement | 'patreonUserId', unknown>> = {}): WebsiteMember {
  const patreon = { linked: true, patreonUserId: '123', verification: 'qualifying', tierIds: ['28995952'], validUntil: LATER, ...overrides };
  return { state: 'signed_in', email: 'Member@Example.com', patreon: patreon as PatreonEntitlement };
}

describe('Patreon editor tiers', () => {
  it.each([
    ['Veteran', '28995946', { npc: 'open', wanderer: 'locked', lord: 'locked' }],
    ['Elite', '28995952', { npc: 'open', wanderer: 'open', lord: 'locked' }],
    ['Noble', '28995955', { npc: 'open', wanderer: 'open', lord: 'open' }],
  ])('%s (%s) opens the expected editors', (name, tierId, statuses) => {
    const tier = bestPatreonEditorTier([tierId]);
    expect(tier).toMatchObject({ id: tierId, name });
    expect(editorStatuses(tier!, () => false)).toEqual(statuses);
  });

  it('marks a submitted editor claimed, but a locked one stays locked even if claimed earlier', () => {
    const elite = bestPatreonEditorTier(['28995952'])!;
    expect(editorStatuses(elite, (editor) => editor !== 'wanderer')).toEqual({ npc: 'claimed', wanderer: 'open', lord: 'locked' });
  });

  it('picks the tier that opens the most editors and ignores tiers that open none', () => {
    expect(bestPatreonEditorTier(['28995946', '28995955'])?.name).toBe('Noble');
    expect(bestPatreonEditorTier(['28995946', '28995952'])?.name).toBe('Elite');
    expect(bestPatreonEditorTier(['28995943', '28995946'])?.name).toBe('Veteran');
    expect(bestPatreonEditorTier(['28995943'])).toBeNull();
    expect(bestPatreonEditorTier([])).toBeNull();
  });

  it('lists each tier once, lowest first, each opening at least the editors of the one below', () => {
    expect(new Set(PATREON_EDITOR_TIERS.map(({ id }) => id)).size).toBe(PATREON_EDITOR_TIERS.length);
    for (let index = 1; index < PATREON_EDITOR_TIERS.length; index += 1) {
      const lower = PATREON_EDITOR_TIERS[index - 1].editors;
      expect(PATREON_EDITOR_TIERS[index].editors).toEqual(expect.arrayContaining([...lower]));
      expect(PATREON_EDITOR_TIERS[index].editors.length).toBeGreaterThan(lower.length);
    }
  });
});

describe('editor access from the live website member', () => {
  it.each(['signed_out', 'impersonating', 'unavailable'] as const)('passes through %s', (state) => {
    expect(editorAccess({ state }, NOW)).toEqual({ state });
  });

  it('asks for a Patreon link when the account has none', () => {
    expect(editorAccess(member({ linked: false, patreonUserId: undefined, tierIds: [] }), NOW)).toEqual({ state: 'patreon_not_linked' });
  });

  it.each([
    ['a non-qualifying verdict', { verification: 'nonqualifying' }],
    ['a verdict still being checked', { verification: 'unknown' }],
    ['a verdict that expires exactly now', { validUntil: new Date(NOW).toISOString() }],
    ['an expired verdict', { validUntil: new Date(NOW - 1_000).toISOString() }],
    ['no verdict expiry', { validUntil: null }],
    ['a tier below Veteran', { tierIds: ['28995943'] }],
  ])('refuses %s', (_label, patreon) => {
    expect(editorAccess(member(patreon), NOW)).toEqual({ state: 'no_qualifying_membership' });
  });

  it('grants a current member with an editor tier', () => {
    expect(editorAccess(member({ tierIds: ['28995955'] }), NOW)).toMatchObject({
      state: 'granted',
      patreonUserId: '123',
      email: 'Member@Example.com',
      editorTier: { id: '28995955', name: 'Noble' },
    });
  });
});
