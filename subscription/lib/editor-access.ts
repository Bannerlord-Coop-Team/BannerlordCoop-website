import { EDITOR_TABS, type EditorTab, type EditorTabAccess } from './editor-tabs';

export interface PatreonEditorTier {
  id: string;
  name: string;
  editors: readonly EditorTab[];
}

/**
 * The Bannerlord Coop Patreon tiers that open editors, lowest first. The landing page renders its
 * tier list from this table, so access and the page cannot disagree.
 */
export const PATREON_EDITOR_TIERS: readonly PatreonEditorTier[] = [
  { id: '28995946', name: 'Veteran', editors: ['npc'] },
  { id: '28995952', name: 'Elite', editors: ['npc', 'wanderer'] },
  { id: '28995955', name: 'Noble', editors: ['npc', 'wanderer', 'lord'] },
];

/** The highest editor tier among a member's current Patreon tier IDs, or null when none opens an editor. */
export function bestPatreonEditorTier(tierIds: readonly string[]): PatreonEditorTier | null {
  return [...PATREON_EDITOR_TIERS].reverse().find(({ id }) => tierIds.includes(id)) ?? null;
}

export function editorTierAccess(tier: PatreonEditorTier): EditorTabAccess {
  return Object.fromEntries(EDITOR_TABS.map(({ id }) => [id, tier.editors.includes(id)])) as EditorTabAccess;
}
