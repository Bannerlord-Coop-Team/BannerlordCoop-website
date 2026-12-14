import {
  EQUIPMENT_SLOTS,
  PERSONALITY_TRAIT_IDS,
  type EquipmentSlotKey,
  type PersonalityTraits,
} from './character-options';
import type { EditorTab } from './editor-tabs';

/** Prefixes the generated character IDs with the editor that made them. */
export const CHARACTER_ID_PREFIXES: Record<EditorTab, string> = {
  npc: 'coop_fixed_npc_',
  wanderer: 'coop_wanderer_',
  lord: 'coop_team_lord_',
};

export const CHARACTER_NAME_MAX_LENGTH = 50;
export const NPC_GREETING_MAX_LENGTH = 220;
export const WANDERER_MIN_AGE = 18;
export const WANDERER_MAX_AGE = 60;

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

export type WandererDialogueKey = (typeof WANDERER_DIALOGUE_FIELDS)[number]['key'];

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

/** Escapes the five XML special characters so player text is safe inside a double-quoted attribute. */
function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/** One `<equipment>` line per slot with an item chosen; empty slots are left out of the XML. */
function equipmentXmlLines(equipment: Record<EquipmentSlotKey, string>): string[] {
  return EQUIPMENT_SLOTS.flatMap(({ key, xmlSlot }) => {
    const itemId = equipment[key].trim();
    return itemId
      ? [`      <equipment slot="${xmlSlot}" id="Item.${escapeXml(itemId)}" />`]
      : [];
  });
}

/** Neutral traits are left out of the XML. */
function traitXmlLines(traits: PersonalityTraits): string[] {
  return PERSONALITY_TRAIT_IDS.flatMap((traitId) => {
    const value = traits[traitId];
    return value === 0
      ? []
      : [`    <Trait id="${traitId}" value="${value}" />`];
  });
}

/**
 * Builds the fixed-town NPC XML the editor submits. The fixed attributes must match what
 * validateSubmittedXml requires, since the server rejects any other value.
 */
export function generateFixedTownNpcXml(input: FixedTownNpcInput): string {
  return [
    '<NPCCharacter',
    `  id="${CHARACTER_ID_PREFIXES.npc}${escapeXml(input.uniqueId.trim())}"`,
    `  name="{=!}${escapeXml(input.displayName.trim())}"`,
    '  default_group="Infantry"',
    '  level="1"',
    `  is_female="${input.isFemale ? 'true' : 'false'}"`,
    '  is_hero="false"',
    '  is_template="false"',
    '  occupation="Townsfolk"',
    `  culture="Culture.${escapeXml(input.culture.trim())}"`,
    '  is_hidden_encyclopedia="true"',
    `  coop_settlement="${escapeXml(input.settlement.trim())}"`,
    `  coop_location="${escapeXml(input.location.trim())}"`,
    '  coop_spawn_tag="npc_common"',
    `  coop_dialogue="${escapeXml(input.greeting.trim())}"`,
    '  coop_enabled="true">',
    '  <face>',
    `    <face_key_template value="BodyProperty.${escapeXml(input.faceTemplate.trim())}" />`,
    '  </face>',
    '  <skills />',
    '  <Equipments>',
    '    <EquipmentRoster civilian="true">',
    ...equipmentXmlLines(input.equipment),
    '    </EquipmentRoster>',
    '  </Equipments>',
    '</NPCCharacter>',
    '',
  ].join('\n');
}

/**
 * Builds the Wanderer NPCCharacter XML the editor submits. `is_template="true"` is the attribute that
 * enables a Wanderer in the roster; the fixed attributes must match validateSubmittedWandererXml.
 */
export function generateWandererXml(input: WandererInput): string {
  return [
    '<NPCCharacter',
    `  id="${CHARACTER_ID_PREFIXES.wanderer}${escapeXml(input.uniqueId.trim())}"`,
    `  name="{=!}${escapeXml(input.displayName.trim())}"`,
    `  voice="${escapeXml(input.voice.trim())}"`,
    `  age="${input.age}"`,
    '  default_group="Infantry"',
    '  is_template="true"',
    '  is_hero="false"',
    `  is_female="${input.isFemale ? 'true' : 'false'}"`,
    `  culture="Culture.${escapeXml(input.culture.trim())}"`,
    '  occupation="Wanderer"',
    `  skill_template="SkillSet.${escapeXml(input.skillTemplate.trim())}">`,
    '  <face>',
    `    <face_key_template value="BodyProperty.${escapeXml(input.faceTemplate.trim())}" />`,
    '  </face>',
    '  <Traits>',
    ...traitXmlLines(input.traits),
    '  </Traits>',
    '  <Equipments>',
    '    <EquipmentRoster civilian="true">',
    ...equipmentXmlLines(input.equipment),
    '    </EquipmentRoster>',
    `    <EquipmentSet id="npc_companion_equipment_template_${escapeXml(input.culture.trim())}" />`,
    '  </Equipments>',
    '</NPCCharacter>',
    '',
  ].join('\n');
}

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

/** Builds the Wanderer's `<strings>` file: one entry per dialogue field, IDed `<dialogue id>.<wanderer id>`. */
export function generateWandererStringsXml(input: WandererInput): string {
  const wandererId = `${CHARACTER_ID_PREFIXES.wanderer}${escapeXml(input.uniqueId.trim())}`;
  const entries = WANDERER_DIALOGUE_FIELDS.flatMap(({ key }) => [
    '  <string',
    `    id="${WANDERER_DIALOGUE_XML_IDS[key]}.${wandererId}"`,
    `    text="{=!}${escapeXml(input.dialogue[key].trim())}" />`,
  ]);
  return ['<strings>', ...entries, '</strings>', ''].join('\n');
}

/**
 * Builds the Coop Team Lord XML the editor submits: always Culture.sturgia, the player's personality
 * traits plus LORD_FIXED_TRAITS, and separate battle and civilian equipment sets. The fixed attributes
 * must match validateSubmittedLordXml.
 */
export function generateLordXml(input: LordInput): string {
  return [
    '<NPCCharacter',
    `  id="${CHARACTER_ID_PREFIXES.lord}${escapeXml(input.uniqueId.trim())}"`,
    `  name="{=!}${escapeXml(input.displayName.trim())}"`,
    `  voice="${escapeXml(input.voice.trim())}"`,
    '  is_template="true"',
    '  default_group="Infantry"',
    '  is_hero="false"',
    `  is_female="${input.isFemale ? 'true' : 'false'}"`,
    '  culture="Culture.sturgia"',
    `  skill_template="SkillSet.${escapeXml(input.skillTemplate.trim())}"`,
    '  occupation="Lord">',
    '  <face>',
    `    <face_key_template value="BodyProperty.${escapeXml(input.faceTemplate.trim())}" />`,
    '  </face>',
    '  <Traits>',
    ...traitXmlLines(input.traits),
    ...LORD_FIXED_TRAITS.map(({ id, value }) => `    <Trait id="${id}" value="${value}" />`),
    '  </Traits>',
    '  <Equipments>',
    `    <EquipmentSet id="${escapeXml(input.battleEquipmentSet.trim())}" />`,
    '    <EquipmentSet',
    `      id="${escapeXml(input.civilianEquipmentSet.trim())}"`,
    '      equipmentType="Civilian" />',
    '  </Equipments>',
    '</NPCCharacter>',
    '',
  ].join('\n');
}
