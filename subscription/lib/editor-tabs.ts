export const EDITOR_TABS = [
  { id: 'npc', label: 'NPC' },
  { id: 'wanderer', label: 'Wanderer' },
  { id: 'lord', label: 'Lord' },
] as const;

export type EditorTab = (typeof EDITOR_TABS)[number]['id'];
export type EditorTabAccess = Record<EditorTab, boolean>;
export type EditorTabClaims = Record<EditorTab, boolean>;
