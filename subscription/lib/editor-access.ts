import { EDITOR_TABS, type EditorStatus, type EditorStatuses, type EditorTab } from './editor-tabs';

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

/** Each editor's status for a member: locked above their tier, claimed once submitted, otherwise open. */
export function editorStatuses(tier: PatreonEditorTier, claimed: (editor: EditorTab) => boolean): EditorStatuses {
  const status = (editor: EditorTab): EditorStatus => {
    if (!tier.editors.includes(editor)) return 'locked';
    return claimed(editor) ? 'claimed' : 'open';
  };
  return Object.fromEntries(EDITOR_TABS.map(({ id }) => [id, status(id)])) as EditorStatuses;
}
