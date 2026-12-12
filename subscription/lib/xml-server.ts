import { Buffer } from 'node:buffer';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { integerEnv } from './env';
import { AppError } from './errors';
import { isContributorReference } from './identity';
import {
  isNpcCulture,
  isNpcFaceTemplate,
  isNpcGearValue,
  isNpcLocation,
  isNpcTown,
} from './npc-options';
import {
  CHARACTER_NAME_MAX_LENGTH,
  NPC_GREETING_MAX_LENGTH,
  WANDERER_DIALOGUE_FIELDS,
  type NpcEquipmentKey,
  type WandererDialogueKey,
} from './xml-client';
import {
  isWandererFaceTemplate,
  isWandererGearValue,
  isWandererSkillTemplate,
  isWandererTrait,
  isWandererVoice,
} from './wanderer-options';
import { isLordArchetype, isLordEquipmentSet, isLordFaceTemplate } from './lord-options';

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function visibleXmlText(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

export function validateSubmittedXml(
  xmlContent: unknown,
  expectedReference: string,
  expectedNpcIdentifier: string,
): string {
  if (typeof xmlContent !== 'string') {
    throw new AppError(400, 'invalid_xml', 'xmlContent must be a string.');
  }
  const maximumBytes = integerEnv('XML_MAX_BYTES', 102_400, 1_024, 1_048_576);
  if (Buffer.byteLength(xmlContent, 'utf8') > maximumBytes) {
    throw new AppError(413, 'xml_too_large', `XML content cannot exceed ${maximumBytes} bytes.`);
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(xmlContent)) {
    throw new AppError(400, 'unsafe_xml', 'DTD and entity declarations are not allowed.');
  }
  if (!isContributorReference(expectedReference)) {
    throw new AppError(400, 'invalid_user_reference', 'userReference is invalid.');
  }
  if (!/^[a-f0-9]{8}$/.test(expectedNpcIdentifier)) {
    throw new AppError(400, 'invalid_npc_identifier', 'The subscriber NPC identifier is invalid.');
  }

  const validation = XMLValidator.validate(xmlContent, { allowBooleanAttributes: false });
  if (validation !== true) {
    throw new AppError(400, 'invalid_xml', 'xmlContent must be well-formed XML.');
  }

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseAttributeValue: false,
    parseTagValue: false,
    processEntities: false,
    trimValues: false,
  });
  const document = parser.parse(xmlContent) as Record<string, unknown>;
  const rootKeys = Object.keys(document).filter((key) => key !== '?xml');
  const npc = record(document.NPCCharacter);
  if (rootKeys.length !== 1 || rootKeys[0] !== 'NPCCharacter' || !npc) {
    throw new AppError(400, 'invalid_xml_root', 'The XML root element must be NPCCharacter.');
  }

  const fixedAttributes: Record<string, string> = {
    '@_default_group': 'Infantry',
    '@_level': '1',
    '@_is_hero': 'false',
    '@_is_template': 'false',
    '@_occupation': 'Townsfolk',
    '@_is_hidden_encyclopedia': 'true',
    '@_coop_spawn_tag': 'npc_common',
    '@_coop_enabled': 'true',
  };
  if (Object.entries(fixedAttributes).some(([key, value]) => npc[key] !== value)) {
    throw new AppError(400, 'invalid_npc_template', 'The fixed NPC settings do not match the approved template.');
  }

  const name = npc['@_name'];
  const dialogue = npc['@_coop_dialogue'];
  const displayName = typeof name === 'string' && name.startsWith('{=!}')
    ? visibleXmlText(name.slice(4)).trim()
    : '';
  const dialogueBody = typeof dialogue === 'string' ? visibleXmlText(dialogue).trim() : '';
  const location = npc['@_coop_location'];
  const isFemale = npc['@_is_female'] === 'true';
  const culture = typeof npc['@_culture'] === 'string' && npc['@_culture'].startsWith('Culture.')
    ? npc['@_culture'].slice('Culture.'.length)
    : null;
  if (
    npc['@_id'] !== `coop_fixed_npc_${expectedNpcIdentifier}` ||
    typeof name !== 'string' ||
    !name.startsWith('{=!}') ||
    displayName.length === 0 ||
    displayName.length > CHARACTER_NAME_MAX_LENGTH ||
    !['true', 'false'].includes(String(npc['@_is_female'])) ||
    !isNpcCulture(culture) ||
    !isNpcTown(npc['@_coop_settlement']) ||
    !isNpcLocation(location) ||
    typeof dialogue !== 'string' ||
    dialogueBody.length === 0 ||
    dialogueBody.length > NPC_GREETING_MAX_LENGTH
  ) {
    throw new AppError(400, 'invalid_npc_fields', 'The NPC XML contains an invalid required field.');
  }

  const face = record(npc.face);
  const faceTemplate = record(face?.face_key_template)?.['@_value'];
  const faceTemplateId = typeof faceTemplate === 'string' && faceTemplate.startsWith('BodyProperty.')
    ? faceTemplate.slice('BodyProperty.'.length)
    : null;
  const equipments = record(npc.Equipments);
  const roster = record(equipments?.EquipmentRoster);
  if (
    !isNpcFaceTemplate(faceTemplateId, isFemale) ||
    !Object.hasOwn(npc, 'skills') ||
    roster?.['@_civilian'] !== 'true'
  ) {
    throw new AppError(400, 'invalid_npc_structure', 'The NPC XML structure does not match the approved template.');
  }

  const equipment = roster.equipment === undefined
    ? []
    : Array.isArray(roster.equipment)
      ? roster.equipment
      : [roster.equipment];
  const equipmentKeys: Record<string, NpcEquipmentKey> = {
    Head: 'head',
    Cape: 'cape',
    Body: 'body',
    Gloves: 'gloves',
    Leg: 'leg',
  };
  const slots = new Set<string>();
  const invalidEquipment = equipment.some((entry) => {
    const item = record(entry);
    const slot = item?.['@_slot'];
    const itemId = item?.['@_id'];
    const equipmentKey = typeof slot === 'string' ? equipmentKeys[slot] : undefined;
    const valid =
      typeof slot === 'string' &&
      equipmentKey !== undefined &&
      !slots.has(slot) &&
      typeof itemId === 'string' &&
      itemId.startsWith('Item.') &&
      isNpcGearValue(equipmentKey, itemId.slice('Item.'.length));
    if (valid) slots.add(slot);
    return !valid;
  });
  if (invalidEquipment) {
    throw new AppError(400, 'invalid_npc_equipment', 'The NPC equipment contains an invalid item or slot.');
  }

  return xmlContent;
}

const WANDERER_DIALOGUE_XML_IDS: Record<WandererDialogueKey, string> = {
  prebackstory: 'prebackstory',
  backstoryA: 'backstory_a',
  backstoryB: 'backstory_b',
  backstoryC: 'backstory_c',
  response1: 'response_1',
  response2: 'response_2',
  backstoryD: 'backstory_d',
  genericBackstory: 'generic_backstory',
};

function parseSubmittedDocument(
  xmlContent: unknown,
  expectedReference: string,
  expectedNpcIdentifier: string,
  expectedRoot: 'NPCCharacter' | 'strings',
): { content: string; root: Record<string, unknown> } {
  if (typeof xmlContent !== 'string') {
    throw new AppError(400, 'invalid_xml', 'Submitted XML content must be a string.');
  }
  const maximumBytes = integerEnv('XML_MAX_BYTES', 102_400, 1_024, 1_048_576);
  if (Buffer.byteLength(xmlContent, 'utf8') > maximumBytes) {
    throw new AppError(413, 'xml_too_large', `XML content cannot exceed ${maximumBytes} bytes.`);
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(xmlContent)) {
    throw new AppError(400, 'unsafe_xml', 'DTD and entity declarations are not allowed.');
  }
  if (!isContributorReference(expectedReference)) {
    throw new AppError(400, 'invalid_user_reference', 'userReference is invalid.');
  }
  if (!/^[a-f0-9]{8}$/.test(expectedNpcIdentifier)) {
    throw new AppError(400, 'invalid_npc_identifier', 'The subscriber character identifier is invalid.');
  }
  if (XMLValidator.validate(xmlContent, { allowBooleanAttributes: false }) !== true) {
    throw new AppError(400, 'invalid_xml', 'Submitted XML content must be well-formed XML.');
  }

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseAttributeValue: false,
    parseTagValue: false,
    processEntities: false,
    trimValues: false,
  });
  const document = parser.parse(xmlContent) as Record<string, unknown>;
  const rootKeys = Object.keys(document).filter((key) => key !== '?xml');
  const root = record(document[expectedRoot]);
  if (rootKeys.length !== 1 || rootKeys[0] !== expectedRoot || !root) {
    throw new AppError(400, 'invalid_xml_root', `The XML root element must be ${expectedRoot}.`);
  }
  return { content: xmlContent, root };
}

export function validateSubmittedWandererXml(
  xmlContent: unknown,
  expectedReference: string,
  expectedNpcIdentifier: string,
): string {
  const { content, root: wanderer } = parseSubmittedDocument(
    xmlContent,
    expectedReference,
    expectedNpcIdentifier,
    'NPCCharacter',
  );
  const fixedAttributes: Record<string, string> = {
    '@_default_group': 'Infantry',
    '@_is_template': 'true',
    '@_is_hero': 'false',
    '@_occupation': 'Wanderer',
  };
  if (Object.entries(fixedAttributes).some(([key, value]) => wanderer[key] !== value)) {
    throw new AppError(400, 'invalid_wanderer_template', 'The Wanderer settings do not match the approved template.');
  }

  const name = wanderer['@_name'];
  const displayName = typeof name === 'string' && name.startsWith('{=!}')
    ? visibleXmlText(name.slice(4)).trim()
    : '';
  const age = Number(wanderer['@_age']);
  const isFemale = wanderer['@_is_female'] === 'true';
  const culture = typeof wanderer['@_culture'] === 'string' && wanderer['@_culture'].startsWith('Culture.')
    ? wanderer['@_culture'].slice('Culture.'.length)
    : null;
  const skillTemplate = typeof wanderer['@_skill_template'] === 'string'
    && wanderer['@_skill_template'].startsWith('SkillSet.')
    ? wanderer['@_skill_template'].slice('SkillSet.'.length)
    : null;
  if (
    wanderer['@_id'] !== `coop_wanderer_${expectedNpcIdentifier}`
    || typeof name !== 'string'
    || !name.startsWith('{=!}')
    || displayName.length === 0
    || displayName.length > CHARACTER_NAME_MAX_LENGTH
    || !isWandererVoice(wanderer['@_voice'])
    || !Number.isInteger(age)
    || age < 18
    || age > 60
    || !['true', 'false'].includes(String(wanderer['@_is_female']))
    || !isNpcCulture(culture)
    || !isWandererSkillTemplate(skillTemplate, culture)
  ) {
    throw new AppError(400, 'invalid_wanderer_fields', 'The Wanderer XML contains an invalid required field.');
  }

  const faceTemplate = record(record(wanderer.face)?.face_key_template)?.['@_value'];
  const faceTemplateId = typeof faceTemplate === 'string' && faceTemplate.startsWith('BodyProperty.')
    ? faceTemplate.slice('BodyProperty.'.length)
    : null;
  if (!isWandererFaceTemplate(faceTemplateId, culture, isFemale)) {
    throw new AppError(400, 'invalid_wanderer_face', 'The Wanderer face template is not approved.');
  }

  const traits = record(wanderer.Traits);
  const traitEntries = traits?.Trait === undefined
    ? []
    : Array.isArray(traits.Trait)
      ? traits.Trait
      : [traits.Trait];
  const traitIds = new Set<string>();
  const invalidTrait = traitEntries.length === 0 || traitEntries.some((entry) => {
    const trait = record(entry);
    const id = trait?.['@_id'];
    const valid = isWandererTrait(id)
      && !traitIds.has(id)
      && ['-1', '1'].includes(String(trait?.['@_value']));
    if (valid) traitIds.add(id);
    return !valid;
  });
  if (invalidTrait) {
    throw new AppError(400, 'invalid_wanderer_traits', 'Choose at least one approved Wanderer personality trait.');
  }

  const equipments = record(wanderer.Equipments);
  const rosterValues = equipments?.EquipmentRoster === undefined
    ? []
    : Array.isArray(equipments.EquipmentRoster)
      ? equipments.EquipmentRoster
      : [equipments.EquipmentRoster];
  const setValues = equipments?.EquipmentSet === undefined
    ? []
    : Array.isArray(equipments.EquipmentSet)
      ? equipments.EquipmentSet
      : [equipments.EquipmentSet];
  const roster = rosterValues.length === 1 ? record(rosterValues[0]) : undefined;
  const equipmentSet = setValues.length === 1 ? record(setValues[0]) : undefined;
  if (
    roster?.['@_civilian'] !== 'true'
    || equipmentSet?.['@_id'] !== `npc_companion_equipment_template_${culture}`
    || Object.hasOwn(equipmentSet || {}, '@_equipmentType')
  ) {
    throw new AppError(400, 'invalid_wanderer_equipment', 'The Wanderer equipment structure is invalid.');
  }

  const equipment = roster.equipment === undefined
    ? []
    : Array.isArray(roster.equipment)
      ? roster.equipment
      : [roster.equipment];
  const equipmentKeys: Record<string, NpcEquipmentKey> = {
    Head: 'head',
    Cape: 'cape',
    Body: 'body',
    Gloves: 'gloves',
    Leg: 'leg',
  };
  const slots = new Set<string>();
  const invalidEquipment = equipment.some((entry) => {
    const item = record(entry);
    const slot = item?.['@_slot'];
    const itemId = item?.['@_id'];
    const equipmentKey = typeof slot === 'string' ? equipmentKeys[slot] : undefined;
    const valid = typeof slot === 'string'
      && equipmentKey !== undefined
      && !slots.has(slot)
      && typeof itemId === 'string'
      && itemId.startsWith('Item.')
      && isWandererGearValue(equipmentKey, itemId.slice('Item.'.length));
    if (valid) slots.add(slot);
    return !valid;
  });
  if (invalidEquipment) {
    throw new AppError(400, 'invalid_wanderer_equipment', 'The Wanderer contains expensive or invalid equipment.');
  }

  return content;
}

export function validateSubmittedWandererStrings(
  stringsContent: unknown,
  expectedReference: string,
  expectedNpcIdentifier: string,
): string {
  const { content, root } = parseSubmittedDocument(
    stringsContent,
    expectedReference,
    expectedNpcIdentifier,
    'strings',
  );
  const entries = root.string === undefined
    ? []
    : Array.isArray(root.string)
      ? root.string
      : [root.string];
  const wandererId = `coop_wanderer_${expectedNpcIdentifier}`;
  const expectedEntries = new Map(
    WANDERER_DIALOGUE_FIELDS.map(({ key, maxLength }) => [
      `${WANDERER_DIALOGUE_XML_IDS[key]}.${wandererId}`,
      maxLength,
    ]),
  );
  const seenIds = new Set<string>();
  const invalidEntry = entries.length !== expectedEntries.size || entries.some((entry) => {
    const stringEntry = record(entry);
    const id = stringEntry?.['@_id'];
    const text = stringEntry?.['@_text'];
    const body = typeof text === 'string' && text.startsWith('{=!}')
      ? visibleXmlText(text.slice(4)).trim()
      : '';
    const maximumLength = typeof id === 'string' ? expectedEntries.get(id) : undefined;
    const valid = typeof id === 'string'
      && maximumLength !== undefined
      && !seenIds.has(id)
      && body.length > 0
      && body.length <= maximumLength;
    if (valid) seenIds.add(id);
    return !valid;
  });
  if (invalidEntry || seenIds.size !== expectedEntries.size) {
    throw new AppError(400, 'invalid_wanderer_strings', 'The Wanderer must include all eight approved dialogue strings.');
  }
  return content;
}

export function validateSubmittedLordXml(
  xmlContent: unknown,
  expectedReference: string,
  expectedNpcIdentifier: string,
): string {
  const { content, root: lord } = parseSubmittedDocument(
    xmlContent,
    expectedReference,
    expectedNpcIdentifier,
    'NPCCharacter',
  );
  const fixedAttributes: Record<string, string> = {
    '@_is_template': 'true',
    '@_default_group': 'Infantry',
    '@_is_hero': 'false',
    '@_culture': 'Culture.sturgia',
    '@_occupation': 'Lord',
  };
  if (Object.entries(fixedAttributes).some(([key, value]) => lord[key] !== value)) {
    throw new AppError(400, 'invalid_lord_template', 'The Lord settings do not match the approved Coop Team template.');
  }

  const name = lord['@_name'];
  const displayName = typeof name === 'string' && name.startsWith('{=!}')
    ? visibleXmlText(name.slice(4)).trim()
    : '';
  const isFemale = lord['@_is_female'] === 'true';
  const skillTemplate = typeof lord['@_skill_template'] === 'string'
    && lord['@_skill_template'].startsWith('SkillSet.')
    ? lord['@_skill_template'].slice('SkillSet.'.length)
    : null;
  if (
    lord['@_id'] !== `coop_team_lord_${expectedNpcIdentifier}`
    || typeof name !== 'string'
    || !name.startsWith('{=!}')
    || displayName.length === 0
    || displayName.length > CHARACTER_NAME_MAX_LENGTH
    || !['true', 'false'].includes(String(lord['@_is_female']))
    || !isWandererVoice(lord['@_voice'])
  ) {
    throw new AppError(400, 'invalid_lord_fields', 'The Lord XML contains an invalid required field.');
  }

  const faceTemplate = record(record(lord.face)?.face_key_template)?.['@_value'];
  const faceTemplateId = typeof faceTemplate === 'string' && faceTemplate.startsWith('BodyProperty.')
    ? faceTemplate.slice('BodyProperty.'.length)
    : null;
  if (!isLordFaceTemplate(faceTemplateId, isFemale)) {
    throw new AppError(400, 'invalid_lord_face', 'The Lord face template is not approved.');
  }

  const traits = record(lord.Traits);
  const traitEntries = traits?.Trait === undefined
    ? []
    : Array.isArray(traits.Trait)
      ? traits.Trait
      : [traits.Trait];
  const traitIds = new Set<string>();
  let personalityTraits = 0;
  const invalidTrait = traitEntries.some((entry) => {
    const trait = record(entry);
    const id = trait?.['@_id'];
    const value = String(trait?.['@_value']);
    if (typeof id !== 'string' || traitIds.has(id)) return true;
    traitIds.add(id);
    if (isWandererTrait(id) && ['-1', '1'].includes(value)) {
      personalityTraits += 1;
      return false;
    }
    return !(
      (id === 'Commander' && value === '12')
      || (id === 'KnightFightingSkills' && value === '7')
    );
  });
  if (
    invalidTrait
    || personalityTraits === 0
    || !traitIds.has('Commander')
    || !traitIds.has('KnightFightingSkills')
    || traitEntries.length !== personalityTraits + 2
  ) {
    throw new AppError(400, 'invalid_lord_traits', 'The Lord must include approved personality and command traits.');
  }

  const equipments = record(lord.Equipments);
  const equipmentSets = equipments?.EquipmentSet === undefined
    ? []
    : Array.isArray(equipments.EquipmentSet)
      ? equipments.EquipmentSet
      : [equipments.EquipmentSet];
  const combatSet = equipmentSets.find(
    (entry) => record(entry)?.['@_equipmentType'] === undefined,
  );
  const civilianSet = equipmentSets.find(
    (entry) => record(entry)?.['@_equipmentType'] === 'Civilian',
  );
  const combatSetId = record(combatSet)?.['@_id'];
  const civilianSetId = record(civilianSet)?.['@_id'];
  if (
    !equipments
    || Object.keys(equipments).some((key) => key !== 'EquipmentSet' && key !== '#text')
    || equipmentSets.length !== 2
    || !isLordArchetype(combatSetId, skillTemplate)
    || !isLordEquipmentSet(civilianSetId)
  ) {
    throw new AppError(400, 'invalid_lord_equipment', 'A Lord skill or equipment preset is invalid.');
  }

  return content;
}
