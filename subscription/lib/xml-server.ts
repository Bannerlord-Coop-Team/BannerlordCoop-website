import { Buffer } from 'node:buffer';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { integerEnv } from './env';
import { AppError } from './errors';
import { asArray, record } from './guards';
import { assertCharacterInput } from './identity';
import {
  isCulture,
  isPersonalityTrait,
  isVoice,
  type EquipmentSlotKey,
} from './character-options';
import {
  isNpcFaceTemplate,
  isNpcGearValue,
  isNpcLocation,
  isNpcTown,
} from './npc-options';
import {
  CHARACTER_ID_PREFIXES,
  CHARACTER_NAME_MAX_LENGTH,
  LORD_FIXED_TRAITS,
  NPC_GREETING_MAX_LENGTH,
  WANDERER_DIALOGUE_FIELDS,
  WANDERER_DIALOGUE_XML_IDS,
  WANDERER_MAX_AGE,
  WANDERER_MIN_AGE,
} from './xml-client';
import {
  isWandererFaceTemplate,
  isWandererGearValue,
  isWandererSkillTemplate,
} from './wanderer-options';
import { isLordArchetype, isLordEquipmentSet, isLordFaceTemplate } from './lord-options';


/**
 * The elements and attributes an editor produces. Attribute names are listed without the parser's
 * `@_` prefix; `EMPTY` marks an element with no attributes or content. Repeated elements are checked
 * item by item; counts and values are the validators' job.
 */
const EMPTY = 'empty';
interface XmlShape {
  attributes?: readonly string[];
  children?: Readonly<Record<string, XmlShape | typeof EMPTY>>;
}

const FACE_SHAPE: XmlShape = { children: { face_key_template: { attributes: ['value'] } } };
const TRAITS_SHAPE: XmlShape = { children: { Trait: { attributes: ['id', 'value'] } } };
const EQUIPMENT_ROSTER_SHAPE: XmlShape = { attributes: ['civilian'], children: { equipment: { attributes: ['slot', 'id'] } } };

const NPC_SHAPE: XmlShape = {
  attributes: ['id', 'name', 'default_group', 'level', 'is_female', 'is_hero', 'is_template', 'occupation', 'culture',
    'is_hidden_encyclopedia', 'coop_settlement', 'coop_location', 'coop_spawn_tag', 'coop_dialogue', 'coop_enabled'],
  children: { face: FACE_SHAPE, skills: EMPTY, Equipments: { children: { EquipmentRoster: EQUIPMENT_ROSTER_SHAPE } } },
};
const WANDERER_SHAPE: XmlShape = {
  attributes: ['id', 'name', 'voice', 'age', 'default_group', 'is_template', 'is_hero', 'is_female', 'culture', 'occupation', 'skill_template'],
  children: {
    face: FACE_SHAPE,
    Traits: TRAITS_SHAPE,
    Equipments: { children: { EquipmentRoster: EQUIPMENT_ROSTER_SHAPE, EquipmentSet: { attributes: ['id'] } } },
  },
};
const LORD_SHAPE: XmlShape = {
  attributes: ['id', 'name', 'voice', 'is_template', 'default_group', 'is_hero', 'is_female', 'culture', 'skill_template', 'occupation'],
  children: { face: FACE_SHAPE, Traits: TRAITS_SHAPE, Equipments: { children: { EquipmentSet: { attributes: ['id', 'equipmentType'] } } } },
};

/** True when a parsed node holds only what `shape` allows, with whitespace as its only text. */
function matchesShape(node: unknown, shape: XmlShape | typeof EMPTY): boolean {
  if (typeof node === 'string') return node.trim() === '';
  const element = record(node);
  if (!element) return false;
  if (shape === EMPTY) return Object.keys(element).length === 0;
  return Object.entries(element).every(([key, value]) => {
    if (key === '#text') return typeof value === 'string' && value.trim() === '';
    if (key.startsWith('@_')) return shape.attributes?.includes(key.slice(2)) ?? false;
    const child = shape.children?.[key];
    return child !== undefined && asArray(value).every((item) => matchesShape(item, child));
  });
}

/**
 * Rejects any element or attribute the editor does not produce, such as injected skills or an extra
 * equipment set, before the field checks read the values they know about.
 */
function assertCharacterShape(root: Record<string, unknown>, shape: XmlShape): void {
  if (!matchesShape(root, shape)) {
    throw new AppError(400, 'unexpected_xml_content', 'The XML contains elements or attributes the editor does not produce.');
  }
}

/** Strips markup-like text so length limits count what the player sees. */
function visibleXmlText(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

/**
 * Server re-check of a fixed-town NPC submission, the only gate before its pull request is opened; the
 * editor's own checks are not trusted. Returns the XML unchanged or throws 400 (invalid_xml, unsafe_xml,
 * invalid_xml_root, unexpected_xml_content, invalid_npc_template, invalid_npc_fields, invalid_npc_structure,
 * invalid_npc_equipment, or assertCharacterInput's codes) or 413 xml_too_large past XML_MAX_BYTES.
 */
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
  assertCharacterInput(expectedReference, expectedNpcIdentifier);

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
  assertCharacterShape(npc, NPC_SHAPE);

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
    npc['@_id'] !== `${CHARACTER_ID_PREFIXES.npc}${expectedNpcIdentifier}` ||
    typeof name !== 'string' ||
    !name.startsWith('{=!}') ||
    displayName.length === 0 ||
    displayName.length > CHARACTER_NAME_MAX_LENGTH ||
    !['true', 'false'].includes(String(npc['@_is_female'])) ||
    !isCulture(culture) ||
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

  const equipment = asArray(roster.equipment);
  const equipmentKeys: Record<string, EquipmentSlotKey> = {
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

/**
 * The checks every Wanderer and Lord document shares: a string within XML_MAX_BYTES (else 413 xml_too_large),
 * no DTD or entity declarations (400 unsafe_xml), assertCharacterInput's checks, well-formed XML (400
 * invalid_xml) and the expected root (400 invalid_xml_root). Returns the original text and the parsed root.
 */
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
  assertCharacterInput(expectedReference, expectedNpcIdentifier);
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

/**
 * Server re-check of a Wanderer submission, the only gate before its pull request is opened. Returns the XML
 * unchanged or throws parseSubmittedDocument's errors, or 400 unexpected_xml_content, invalid_wanderer_template,
 * invalid_wanderer_fields, invalid_wanderer_face, invalid_wanderer_traits or invalid_wanderer_equipment.
 */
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
  assertCharacterShape(wanderer, WANDERER_SHAPE);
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
  // Whole decimal digits only: the raw attribute goes into the PR, so "27.0" or "0x1B" must not pass.
  const age = typeof wanderer['@_age'] === 'string' && /^\d{1,3}$/.test(wanderer['@_age']) ? Number(wanderer['@_age']) : Number.NaN;
  const isFemale = wanderer['@_is_female'] === 'true';
  const culture = typeof wanderer['@_culture'] === 'string' && wanderer['@_culture'].startsWith('Culture.')
    ? wanderer['@_culture'].slice('Culture.'.length)
    : null;
  const skillTemplate = typeof wanderer['@_skill_template'] === 'string'
    && wanderer['@_skill_template'].startsWith('SkillSet.')
    ? wanderer['@_skill_template'].slice('SkillSet.'.length)
    : null;
  if (
    wanderer['@_id'] !== `${CHARACTER_ID_PREFIXES.wanderer}${expectedNpcIdentifier}`
    || typeof name !== 'string'
    || !name.startsWith('{=!}')
    || displayName.length === 0
    || displayName.length > CHARACTER_NAME_MAX_LENGTH
    || !isVoice(wanderer['@_voice'])
    || !Number.isInteger(age)
    || age < WANDERER_MIN_AGE
    || age > WANDERER_MAX_AGE
    || !['true', 'false'].includes(String(wanderer['@_is_female']))
    || !isCulture(culture)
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
  const traitEntries = asArray(traits?.Trait);
  const traitIds = new Set<string>();
  const invalidTrait = traitEntries.length === 0 || traitEntries.some((entry) => {
    const trait = record(entry);
    const id = trait?.['@_id'];
    const valid = isPersonalityTrait(id)
      && !traitIds.has(id)
      && ['-1', '1'].includes(String(trait?.['@_value']));
    if (valid) traitIds.add(id);
    return !valid;
  });
  if (invalidTrait) {
    throw new AppError(400, 'invalid_wanderer_traits', 'Choose at least one approved Wanderer personality trait.');
  }

  const equipments = record(wanderer.Equipments);
  const rosterValues = asArray(equipments?.EquipmentRoster);
  const setValues = asArray(equipments?.EquipmentSet);
  const roster = rosterValues.length === 1 ? record(rosterValues[0]) : undefined;
  const equipmentSet = setValues.length === 1 ? record(setValues[0]) : undefined;
  if (
    roster?.['@_civilian'] !== 'true'
    || equipmentSet?.['@_id'] !== `npc_companion_equipment_template_${culture}`
    || Object.hasOwn(equipmentSet || {}, '@_equipmentType')
  ) {
    throw new AppError(400, 'invalid_wanderer_equipment', 'The Wanderer equipment structure is invalid.');
  }

  const equipment = asArray(roster.equipment);
  const equipmentKeys: Record<string, EquipmentSlotKey> = {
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

/**
 * Server re-check of a Wanderer's dialogue strings, the only gate before its pull request is opened: exactly
 * the eight expected IDs, each non-empty and within its length limit. Returns the XML unchanged or throws
 * parseSubmittedDocument's errors or 400 invalid_wanderer_strings.
 */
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
  const entries = asArray(root.string);
  const wandererId = `${CHARACTER_ID_PREFIXES.wanderer}${expectedNpcIdentifier}`;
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

/**
 * Server re-check of a Coop Team Lord submission, the only gate before its pull request is opened. Returns
 * the XML unchanged or throws parseSubmittedDocument's errors, or 400 unexpected_xml_content,
 * invalid_lord_template, invalid_lord_fields, invalid_lord_face, invalid_lord_traits or invalid_lord_equipment.
 */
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
  assertCharacterShape(lord, LORD_SHAPE);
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
    lord['@_id'] !== `${CHARACTER_ID_PREFIXES.lord}${expectedNpcIdentifier}`
    || typeof name !== 'string'
    || !name.startsWith('{=!}')
    || displayName.length === 0
    || displayName.length > CHARACTER_NAME_MAX_LENGTH
    || !['true', 'false'].includes(String(lord['@_is_female']))
    || !isVoice(lord['@_voice'])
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
  const traitEntries = asArray(traits?.Trait);
  const traitIds = new Set<string>();
  let personalityTraits = 0;
  const invalidTrait = traitEntries.some((entry) => {
    const trait = record(entry);
    const id = trait?.['@_id'];
    const value = String(trait?.['@_value']);
    if (typeof id !== 'string' || traitIds.has(id)) return true;
    traitIds.add(id);
    if (isPersonalityTrait(id) && ['-1', '1'].includes(value)) {
      personalityTraits += 1;
      return false;
    }
    return !LORD_FIXED_TRAITS.some((fixed) => fixed.id === id && fixed.value === value);
  });
  if (
    invalidTrait
    || personalityTraits === 0
    || LORD_FIXED_TRAITS.some(({ id }) => !traitIds.has(id))
    || traitEntries.length !== personalityTraits + LORD_FIXED_TRAITS.length
  ) {
    throw new AppError(400, 'invalid_lord_traits', 'The Lord must include approved personality and command traits.');
  }

  const equipments = record(lord.Equipments);
  const equipmentSets = asArray(equipments?.EquipmentSet);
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
