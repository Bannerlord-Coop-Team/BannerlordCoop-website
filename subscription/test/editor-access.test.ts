import { describe, expect, it } from 'vitest';
import { bestPatreonEditorTier, editorStatuses, PATREON_EDITOR_TIERS } from '../lib/editor-access';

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
