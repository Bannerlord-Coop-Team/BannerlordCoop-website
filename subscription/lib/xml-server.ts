import { Buffer } from 'node:buffer';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { integerEnv } from './env';
import { AppError } from './errors';
import { asArray, record } from './guards';
import { assertCharacterInput } from './identity';
import {
  EQUIPMENT_SLOTS,
  isCulture,
  isPersonalityTrait,
  isVoice,
  type EquipmentSlotKey,
} from './character-options';
import {
  CHARACTER_ID_PREFIXES,
  CHARACTER_NAME_MAX_LENGTH,
  LORD_FIXED_TRAITS,
  NPC_GREETING_MAX_LENGTH,
  WANDERER_DIALOGUE_FIELDS,
  WANDERER_DIALOGUE_XML_IDS,
  WANDERER_MAX_AGE,
  WANDERER_MIN_AGE,
} from './character-rules';
import {
  isNpcFaceTemplate,
  isNpcGearValue,
  isNpcLocation,
  isNpcTown,
} from './npc-options';
import {
  isWandererFaceTemplate,
  isWandererGearValue,
  isWandererSkillTemplate,
} from './wanderer-options';
import { isLordArchetype, isLordEquipmentSet, isLordFaceTemplate } from './lord-options';
import { XML_PARSER_OPTIONS } from './xml-roster';

/** Keeps surrounding whitespace so shape and length checks see each value exactly as submitted. */
const parser = new XMLParser({ ...XML_PARSER_OPTIONS, trimValues: false });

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

/** Marks a name or text as literal, untranslated text in Bannerlord's localization syntax. */
const LOCALIZED_TEXT_PREFIX = '{=!}';

/** Approved values of the attributes every NPC shares, named without the parser's `@_` prefix. */
const NPC_FIXED_ATTRIBUTES = {
  default_group: 'Infantry',
  level: '1',
  is_hero: 'false',
  is_template: 'false',
  occupation: 'Townsfolk',
  is_hidden_encyclopedia: 'true',
  coop_spawn_tag: 'npc_common',
  coop_enabled: 'true',
};
/** Approved values of the attributes every Wanderer shares. */
const WANDERER_FIXED_ATTRIBUTES = {
  default_group: 'Infantry',
  is_template: 'true',
  is_hero: 'false',
  occupation: 'Wanderer',
};
/** Approved values of the attributes every Coop Team Lord shares. */
const LORD_FIXED_ATTRIBUTES = {
  is_template: 'true',
  default_group: 'Infantry',
  is_hero: 'false',
  culture: 'Culture.sturgia',
  occupation: 'Lord',
};

/** The editor slot key for each XML equipment slot name (Head, Cape, ...). */
const EQUIPMENT_SLOT_KEYS = new Map<string, EquipmentSlotKey>(
  EQUIPMENT_SLOTS.map(({ key, xmlSlot }) => [xmlSlot, key]),
);

/** Strips markup-like text so length limits count what the player sees. */
function visibleXmlText(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

/** The rest of `value` after `prefix` when it is a string starting with it, else null. */
function afterPrefix(value: unknown, prefix: string): string | null {
  return typeof value === 'string' && value.startsWith(prefix) ? value.slice(prefix.length) : null;
}

/** The trimmed text the player sees for an attribute value, or '' when it is not a string. */
function visibleText(value: unknown): string {
  return typeof value === 'string' ? visibleXmlText(value).trim() : '';
}

/** The visible text of a `{=!}` localized value, or '' when the prefix is missing. */
function displayText(value: unknown): string {
  return visibleText(afterPrefix(value, LOCALIZED_TEXT_PREFIX));
}

/** Whether `text` is non-empty and at most `maxLength` characters. */
function isWithinLength(text: string, maxLength: number): boolean {
  return text.length > 0 && text.length <= maxLength;
}

/** Whether `value` is a `{=!}` display name of 1 to CHARACTER_NAME_MAX_LENGTH visible characters. */
function isDisplayName(value: unknown): boolean {
  return isWithinLength(displayText(value), CHARACTER_NAME_MAX_LENGTH);
}

/** Whether `value` is the literal text `true` or `false`. */
function isBooleanText(value: unknown): boolean {
  return value === 'true' || value === 'false';
}

/** Whether `value` is a personality trait level the editors produce: -1 or 1 (neutral traits are left out). */
function isPersonalityTraitLevel(value: unknown): boolean {
  return value === '-1' || value === '1';
}

/** Whether `value` is whole decimal digits within the Wanderer age range; the raw text goes into the PR, so "27.0" or "0x1B" fail. */
function isWandererAge(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{1,3}$/.test(value)) return false;
  const age = Number(value);
  return age >= WANDERER_MIN_AGE && age <= WANDERER_MAX_AGE;
}

/** The face template ID after `BodyProperty.` in the character's `<face>`, or null. */
function faceTemplateId(character: Record<string, unknown>): string | null {
  return afterPrefix(record(record(character.face)?.face_key_template)?.['@_value'], 'BodyProperty.');
}

/** Throws 400 `code` unless every attribute in `fixed` has exactly its approved value. */
function assertFixedAttributes(
  character: Record<string, unknown>,
  fixed: Readonly<Record<string, string>>,
  code: string,
  message: string,
): void {
  for (const [name, value] of Object.entries(fixed)) {
    if (character[`@_${name}`] !== value) throw new AppError(400, code, message);
  }
}

/** Throws 400 `code` on the first `<equipment>` with an unknown or repeated slot or an item `isGearValue` rejects. */
function assertEquipmentRoster(
  roster: Record<string, unknown>,
  isGearValue: (slot: EquipmentSlotKey, value: unknown) => boolean,
  code: string,
  message: string,
): void {
  const usedSlots = new Set<EquipmentSlotKey>();
  for (const entry of asArray(roster.equipment)) {
    const item = record(entry);
    const xmlSlot = item?.['@_slot'];
    const slot = typeof xmlSlot === 'string' ? EQUIPMENT_SLOT_KEYS.get(xmlSlot) : undefined;
    if (!slot || usedSlots.has(slot) || !isGearValue(slot, afterPrefix(item?.['@_id'], 'Item.'))) {
      throw new AppError(400, code, message);
    }
    usedSlots.add(slot);
  }
}

/** Throws 400 invalid_wanderer_traits on the first unknown, repeated or neutral trait, or when there is none. */
function assertWandererTraits(wanderer: Record<string, unknown>): void {
  const message = 'Choose at least one approved Wanderer personality trait.';
  const traitIds = new Set<string>();
  for (const entry of asArray(record(wanderer.Traits)?.Trait)) {
    const trait = record(entry);
    const id = trait?.['@_id'];
    if (!isPersonalityTrait(id) || traitIds.has(id) || !isPersonalityTraitLevel(trait?.['@_value'])) {
      throw new AppError(400, 'invalid_wanderer_traits', message);
    }
    traitIds.add(id);
  }
  if (traitIds.size === 0) throw new AppError(400, 'invalid_wanderer_traits', message);
}

/**
 * Throws 400 invalid_lord_traits on the first repeated or unapproved trait, or unless the Lord has at least
 * one personality trait plus exactly LORD_FIXED_TRAITS.
 */
function assertLordTraits(lord: Record<string, unknown>): void {
  const message = 'The Lord must include approved personality and command traits.';
  const traitEntries = asArray(record(lord.Traits)?.Trait);
  const traitIds = new Set<string>();
  let personalityTraits = 0;
  for (const entry of traitEntries) {
    const trait = record(entry);
    const id = trait?.['@_id'];
    const value = trait?.['@_value'];
    if (typeof id !== 'string' || traitIds.has(id)) throw new AppError(400, 'invalid_lord_traits', message);
    traitIds.add(id);
    if (isPersonalityTrait(id) && isPersonalityTraitLevel(value)) {
      personalityTraits += 1;
    } else if (!LORD_FIXED_TRAITS.some((fixed) => fixed.id === id && fixed.value === value)) {
      throw new AppError(400, 'invalid_lord_traits', message);
    }
  }
  if (
    personalityTraits === 0
    || LORD_FIXED_TRAITS.some(({ id }) => !traitIds.has(id))
    || traitEntries.length !== personalityTraits + LORD_FIXED_TRAITS.length
  ) {
    throw new AppError(400, 'invalid_lord_traits', message);
  }
}

/**
 * The checks every submitted document shares: a string within XML_MAX_BYTES (else 413 xml_too_large),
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

  const document = parser.parse(xmlContent) as Record<string, unknown>;
  const rootKeys = Object.keys(document).filter((key) => key !== '?xml');
  const root = record(document[expectedRoot]);
  if (rootKeys.length !== 1 || rootKeys[0] !== expectedRoot || !root) {
    throw new AppError(400, 'invalid_xml_root', `The XML root element must be ${expectedRoot}.`);
  }
  return { content: xmlContent, root };
}

/**
 * Server re-check of a fixed-town NPC submission, the only gate before its pull request is opened; the
 * editor's own checks are not trusted. Returns the XML unchanged or throws parseSubmittedDocument's errors,
 * or 400 unexpected_xml_content, invalid_npc_template, invalid_npc_fields, invalid_npc_structure or
 * invalid_npc_equipment.
 */
export function validateSubmittedXml(
  xmlContent: unknown,
  expectedReference: string,
  expectedNpcIdentifier: string,
): string {
  const { content, root: npc } = parseSubmittedDocument(
    xmlContent,
    expectedReference,
    expectedNpcIdentifier,
    'NPCCharacter',
  );
  assertCharacterShape(npc, NPC_SHAPE);
  assertFixedAttributes(npc, NPC_FIXED_ATTRIBUTES, 'invalid_npc_template', 'The fixed NPC settings do not match the approved template.');

  if (
    npc['@_id'] !== `${CHARACTER_ID_PREFIXES.npc}${expectedNpcIdentifier}`
    || !isDisplayName(npc['@_name'])
    || !isBooleanText(npc['@_is_female'])
    || !isCulture(afterPrefix(npc['@_culture'], 'Culture.'))
    || !isNpcTown(npc['@_coop_settlement'])
    || !isNpcLocation(npc['@_coop_location'])
    || !isWithinLength(visibleText(npc['@_coop_dialogue']), NPC_GREETING_MAX_LENGTH)
  ) {
    throw new AppError(400, 'invalid_npc_fields', 'The NPC XML contains an invalid required field.');
  }

  const roster = record(record(npc.Equipments)?.EquipmentRoster);
  if (
    !isNpcFaceTemplate(faceTemplateId(npc), npc['@_is_female'] === 'true')
    || !Object.hasOwn(npc, 'skills')
    || roster?.['@_civilian'] !== 'true'
  ) {
    throw new AppError(400, 'invalid_npc_structure', 'The NPC XML structure does not match the approved template.');
  }
  assertEquipmentRoster(roster, isNpcGearValue, 'invalid_npc_equipment', 'The NPC equipment contains an invalid item or slot.');

  return content;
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
  assertFixedAttributes(wanderer, WANDERER_FIXED_ATTRIBUTES, 'invalid_wanderer_template', 'The Wanderer settings do not match the approved template.');

  const culture = afterPrefix(wanderer['@_culture'], 'Culture.');
  if (
    wanderer['@_id'] !== `${CHARACTER_ID_PREFIXES.wanderer}${expectedNpcIdentifier}`
    || !isDisplayName(wanderer['@_name'])
    || !isVoice(wanderer['@_voice'])
    || !isWandererAge(wanderer['@_age'])
    || !isBooleanText(wanderer['@_is_female'])
    || !isCulture(culture)
    || !isWandererSkillTemplate(afterPrefix(wanderer['@_skill_template'], 'SkillSet.'), culture)
  ) {
    throw new AppError(400, 'invalid_wanderer_fields', 'The Wanderer XML contains an invalid required field.');
  }

  if (!isWandererFaceTemplate(faceTemplateId(wanderer), culture, wanderer['@_is_female'] === 'true')) {
    throw new AppError(400, 'invalid_wanderer_face', 'The Wanderer face template is not approved.');
  }

  assertWandererTraits(wanderer);

  const equipments = record(wanderer.Equipments);
  const roster = record(equipments?.EquipmentRoster);
  if (
    roster?.['@_civilian'] !== 'true'
    || record(equipments?.EquipmentSet)?.['@_id'] !== `npc_companion_equipment_template_${culture}`
  ) {
    throw new AppError(400, 'invalid_wanderer_equipment', 'The Wanderer equipment structure is invalid.');
  }
  assertEquipmentRoster(roster, isWandererGearValue, 'invalid_wanderer_equipment', 'The Wanderer contains expensive or invalid equipment.');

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
  const message = 'The Wanderer must include all eight approved dialogue strings.';
  const wandererId = `${CHARACTER_ID_PREFIXES.wanderer}${expectedNpcIdentifier}`;
  const maxLengths = new Map<string, number>(
    WANDERER_DIALOGUE_FIELDS.map(({ key, maxLength }) => [`${WANDERER_DIALOGUE_XML_IDS[key]}.${wandererId}`, maxLength]),
  );
  const entries = asArray(root.string);
  if (entries.length !== maxLengths.size) throw new AppError(400, 'invalid_wanderer_strings', message);

  const seenIds = new Set<string>();
  for (const entry of entries) {
    const stringEntry = record(entry);
    const id = stringEntry?.['@_id'];
    const maxLength = typeof id === 'string' ? maxLengths.get(id) : undefined;
    if (
      typeof id !== 'string'
      || maxLength === undefined
      || seenIds.has(id)
      || !isWithinLength(displayText(stringEntry?.['@_text']), maxLength)
    ) {
      throw new AppError(400, 'invalid_wanderer_strings', message);
    }
    seenIds.add(id);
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
  assertFixedAttributes(lord, LORD_FIXED_ATTRIBUTES, 'invalid_lord_template', 'The Lord settings do not match the approved Coop Team template.');

  if (
    lord['@_id'] !== `${CHARACTER_ID_PREFIXES.lord}${expectedNpcIdentifier}`
    || !isDisplayName(lord['@_name'])
    || !isBooleanText(lord['@_is_female'])
    || !isVoice(lord['@_voice'])
  ) {
    throw new AppError(400, 'invalid_lord_fields', 'The Lord XML contains an invalid required field.');
  }

  if (!isLordFaceTemplate(faceTemplateId(lord), lord['@_is_female'] === 'true')) {
    throw new AppError(400, 'invalid_lord_face', 'The Lord face template is not approved.');
  }

  assertLordTraits(lord);

  const equipments = record(lord.Equipments);
  const equipmentSets = asArray(equipments?.EquipmentSet).map(record);
  const combatSet = equipmentSets.find((set) => set?.['@_equipmentType'] === undefined);
  const civilianSet = equipmentSets.find((set) => set?.['@_equipmentType'] === 'Civilian');
  if (
    !equipments
    || equipmentSets.length !== 2
    || !isLordArchetype(combatSet?.['@_id'], afterPrefix(lord['@_skill_template'], 'SkillSet.'))
    || !isLordEquipmentSet(civilianSet?.['@_id'])
  ) {
    throw new AppError(400, 'invalid_lord_equipment', 'A Lord skill or equipment preset is invalid.');
  }

  return content;
}
