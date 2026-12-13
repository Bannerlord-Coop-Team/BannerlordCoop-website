import { describe, expect, it } from 'vitest';
import { bestPatreonEditorTier, editorTierAccess, PATREON_EDITOR_TIERS } from '../lib/editor-access';

describe('Patreon editor tiers', () => {
  it.each([
    ['Veteran', '28995946', { npc: true, wanderer: false, lord: false }],
    ['Elite', '28995952', { npc: true, wanderer: true, lord: false }],
    ['Noble', '28995955', { npc: true, wanderer: true, lord: true }],
  ])('%s (%s) opens the expected editors', (name, tierId, access) => {
    const tier = bestPatreonEditorTier([tierId]);
    expect(tier).toMatchObject({ id: tierId, name });
    expect(editorTierAccess(tier!)).toEqual(access);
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
