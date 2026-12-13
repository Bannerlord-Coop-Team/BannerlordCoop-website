export const NPC_EQUIPMENT_SLOTS = [
  { key: 'head', label: 'Head', xmlSlot: 'Head' },
  { key: 'cape', label: 'Cape', xmlSlot: 'Cape' },
  { key: 'body', label: 'Body', xmlSlot: 'Body' },
  { key: 'gloves', label: 'Gloves', xmlSlot: 'Gloves' },
  { key: 'leg', label: 'Leg', xmlSlot: 'Leg' },
] as const;

export type NpcEquipmentKey = (typeof NPC_EQUIPMENT_SLOTS)[number]['key'];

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
  equipment: Record<NpcEquipmentKey, string>;
}

export const WANDERER_TRAIT_IDS = [
  'Calculating',
  'Generosity',
  'Honor',
  'Mercy',
  'Valor',
] as const;

export type WandererTraitKey = (typeof WANDERER_TRAIT_IDS)[number];
export type WandererTraitValue = -1 | 0 | 1;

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
  traits: Record<WandererTraitKey, WandererTraitValue>;
  equipment: Record<NpcEquipmentKey, string>;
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
  traits: Record<WandererTraitKey, WandererTraitValue>;
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function isNpcIdentifier(value: string): boolean {
  return /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/.test(value);
}

export function generateFixedTownNpcXml(input: FixedTownNpcInput): string {
  const equipmentLines = NPC_EQUIPMENT_SLOTS.flatMap(({ key, xmlSlot }) => {
    const itemId = input.equipment[key].trim();
    return itemId
      ? [`      <equipment slot="${xmlSlot}" id="Item.${escapeXml(itemId)}" />`]
      : [];
  });

  return [
    '<NPCCharacter',
    `  id="coop_fixed_npc_${escapeXml(input.uniqueId.trim())}"`,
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
    ...equipmentLines,
    '    </EquipmentRoster>',
    '  </Equipments>',
    '</NPCCharacter>',
    '',
  ].join('\n');
}

export function generateWandererXml(input: WandererInput): string {
  const traitLines = WANDERER_TRAIT_IDS.flatMap((traitId) => {
    const value = input.traits[traitId];
    return value === 0
      ? []
      : [`    <Trait id="${traitId}" value="${value}" />`];
  });
  const equipmentLines = NPC_EQUIPMENT_SLOTS.flatMap(({ key, xmlSlot }) => {
    const itemId = input.equipment[key].trim();
    return itemId
      ? [`      <equipment slot="${xmlSlot}" id="Item.${escapeXml(itemId)}" />`]
      : [];
  });

  return [
    '<NPCCharacter',
    `  id="coop_wanderer_${escapeXml(input.uniqueId.trim())}"`,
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
    ...traitLines,
    '  </Traits>',
    '  <Equipments>',
    '    <EquipmentRoster civilian="true">',
    ...equipmentLines,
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

export function generateWandererStringsXml(input: WandererInput): string {
  const wandererId = `coop_wanderer_${escapeXml(input.uniqueId.trim())}`;
  const entries = WANDERER_DIALOGUE_FIELDS.flatMap(({ key }) => [
    '  <string',
    `    id="${WANDERER_DIALOGUE_XML_IDS[key]}.${wandererId}"`,
    `    text="{=!}${escapeXml(input.dialogue[key].trim())}" />`,
  ]);
  return ['<strings>', ...entries, '</strings>', ''].join('\n');
}

export function generateLordXml(input: LordInput): string {
  const traitLines = WANDERER_TRAIT_IDS.flatMap((traitId) => {
    const value = input.traits[traitId];
    return value === 0
      ? []
      : [`    <Trait id="${traitId}" value="${value}" />`];
  });

  return [
    '<NPCCharacter',
    `  id="coop_team_lord_${escapeXml(input.uniqueId.trim())}"`,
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
    ...traitLines,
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

export const xmlClientInternals = { escapeXml, WANDERER_DIALOGUE_XML_IDS };
