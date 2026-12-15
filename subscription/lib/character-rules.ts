// Character limits, fixed values and input shapes shared by the browser generator (xml-client) and
// the server gate (xml-server), so both sides enforce the same rules.
import type { EquipmentSlotKey, PersonalityTraits } from './character-options';
import type { EditorTab } from './editor-tabs';

/** Prefixes the generated character IDs with the editor that made them. */
export const CHARACTER_ID_PREFIXES: Record<EditorTab, string> = {
  npc: 'coop_fixed_npc_',
  wanderer: 'coop_wanderer_',
  lord: 'coop_team_lord_',
};

/** Longest display name, counted as the player sees it, for every editor. */
export const CHARACTER_NAME_MAX_LENGTH = 50;
/** Longest fixed-town NPC greeting, counted as the player sees it. */
export const NPC_GREETING_MAX_LENGTH = 220;
/** Youngest age a Wanderer may have. */
export const WANDERER_MIN_AGE = 18;
/** Oldest age a Wanderer may have. */
export const WANDERER_MAX_AGE = 60;
/** Largest XML document, in UTF-8 bytes, the server accepts in a submission; a real one is a few KB. */
export const SUBMITTED_XML_MAX_BYTES = 100 * 1024;

/** Whether `text`, trimmed, is 1 to `maxLength` characters: the length rule for every name and dialogue field. */
export function isWithinLength(text: string, maxLength: number): boolean {
  const length = text.trim().length;
  return length > 0 && length <= maxLength;
}

/** What the fixed-town NPC editor collects before generating its XML. */
export interface FixedTownNpcInput {
  uniqueId: string;
  displayName: string;
  isFemale: boolean;
  culture: string;
  settlement: string;
  location: string;
  greeting: string;
  faceTemplate: string;
  equipment: Record<EquipmentSlotKey, string>;
}

/** Command traits every Coop Team Lord gets on top of the chosen personality traits. */
export const LORD_FIXED_TRAITS = [
  { id: 'Commander', value: '12' },
  { id: 'KnightFightingSkills', value: '7' },
] as const;

/** The Wanderer's dialogue fields in conversation order, with their editor labels and length limits. */
export const WANDERER_DIALOGUE_FIELDS = [
  { key: 'prebackstory', label: 'Opening line', maxLength: 220 },
  { key: 'backstoryA', label: 'Backstory - first part', maxLength: 500 },
  { key: 'backstoryB', label: 'Backstory - second part', maxLength: 500 },
  { key: 'backstoryC', label: 'Backstory - third part', maxLength: 500 },
  { key: 'response1', label: 'Player response - positive', maxLength: 180 },
  { key: 'response2', label: 'Player response - doubtful', maxLength: 180 },
  { key: 'backstoryD', label: 'Closing pitch', maxLength: 300 },
  { key: 'genericBackstory', label: 'Short background summary', maxLength: 240 },
] as const;

/** The key of one Wanderer dialogue field. */
export type WandererDialogueKey = (typeof WANDERER_DIALOGUE_FIELDS)[number]['key'];

/** The game's string ID prefix for each Wanderer dialogue field. */
export const WANDERER_DIALOGUE_XML_IDS: Record<WandererDialogueKey, string> = {
  prebackstory: 'prebackstory',
  backstoryA: 'backstory_a',
  backstoryB: 'backstory_b',
  backstoryC: 'backstory_c',
  response1: 'response_1',
  response2: 'response_2',
  backstoryD: 'backstory_d',
  genericBackstory: 'generic_backstory',
};

/** What the Wanderer editor collects before generating its XML and strings. */
export interface WandererInput {
  uniqueId: string;
  displayName: string;
  voice: string;
  age: number;
  isFemale: boolean;
  culture: string;
  skillTemplate: string;
  faceTemplate: string;
  traits: PersonalityTraits;
  equipment: Record<EquipmentSlotKey, string>;
  dialogue: Record<WandererDialogueKey, string>;
}

/** What the Coop Team Lord editor collects before generating its XML. */
export interface LordInput {
  uniqueId: string;
  displayName: string;
  voice: string;
  isFemale: boolean;
  faceTemplate: string;
  skillTemplate: string;
  battleEquipmentSet: string;
  civilianEquipmentSet: string;
  traits: PersonalityTraits;
}
