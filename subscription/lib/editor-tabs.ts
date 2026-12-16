export const EDITOR_TABS = [
  { id: 'npc', label: 'NPC' },
  { id: 'wanderer', label: 'Wanderer' },
  { id: 'lord', label: 'Lord' },
] as const;

export type EditorTab = (typeof EDITOR_TABS)[number]['id'];
export type EditorLabel = (typeof EDITOR_TABS)[number]['label'];
/** Whether the member can use an editor now, already used it, or needs a higher tier for it. */
export type EditorStatus = 'open' | 'claimed' | 'locked';
export type EditorStatuses = Record<EditorTab, EditorStatus>;

/** Whether `value` is the ID of one of the three editors (npc, wanderer, lord). */
export function isEditorTab(value: unknown): value is EditorTab {
  return EDITOR_TABS.some(({ id }) => id === value);
}

/** The display label of an editor ("NPC", "Wanderer", "Lord"). */
export function editorLabel(editor: EditorTab): EditorLabel {
  return EDITOR_TABS.find(({ id }) => id === editor)!.label;
}
