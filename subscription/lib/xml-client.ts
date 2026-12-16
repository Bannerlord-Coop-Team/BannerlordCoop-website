import {
  EQUIPMENT_SLOTS,
  PERSONALITY_TRAIT_IDS,
  type EquipmentSlotKey,
  type PersonalityTraits,
} from './character-options';
import {
  CHARACTER_ID_PREFIXES,
  LORD_FIXED_TRAITS,
  WANDERER_DIALOGUE_FIELDS,
  WANDERER_DIALOGUE_XML_IDS,
  type FixedTownNpcInput,
  type LordInput,
  type WandererInput,
} from './character-rules';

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
 * validateSubmittedNpcXml requires, since the server rejects any other value.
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
