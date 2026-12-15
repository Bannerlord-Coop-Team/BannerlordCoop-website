import { XMLParser, XMLValidator, type X2jOptions } from 'fast-xml-parser';
import { AppError } from './errors';
import { asArray, record } from './guards';
import { assertCharacterIdentifier } from './identity';

/**
 * Parser options shared with the submission gate in xml-server: attributes kept under an `@_` prefix and
 * every value left as raw text, with no number or entity conversion.
 */
export const XML_PARSER_OPTIONS = {
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseAttributeValue: false,
  parseTagValue: false,
  processEntities: false,
} as const satisfies Partial<X2jOptions>;

const parser = new XMLParser(XML_PARSER_OPTIONS);

/**
 * Status for faults in the repository's own files, which the player cannot fix: 502, so routeError
 * logs them for maintainers. Faults in the player's contribution stay 409.
 */
const ROSTER_FAULT = 502;
const CONTRIBUTION_FAULT = 409;

/** How parseXmlDocument reports a fault: the status and code, plus a separate code for a wrong root when one is given. */
export interface XmlDocumentFault {
  status: number;
  code: string;
  rootCode?: string;
}

/**
 * Validates that `xml` is well-formed with exactly one root named `expectedRoot` and returns that root,
 * parsed with `xmlParser`; otherwise throws an AppError with the fault's status and code (`rootCode`
 * for a wrong root, when set), so callers choose roster, contribution or submission fault.
 */
export function parseXmlDocument(
  xml: string,
  expectedRoot: string,
  { status, code, rootCode = code }: XmlDocumentFault,
  xmlParser: XMLParser = parser,
): Record<string, unknown> {
  if (XMLValidator.validate(xml, { allowBooleanAttributes: false }) !== true) {
    throw new AppError(status, code, `The ${expectedRoot} XML is not well-formed.`);
  }

  const document = xmlParser.parse(xml) as Record<string, unknown>;
  const rootKeys = Object.keys(document).filter((key) => key !== '?xml');
  const root = record(document[expectedRoot]);
  if (rootKeys.length !== 1 || rootKeys[0] !== expectedRoot || !root) {
    throw new AppError(status, rootCode, `The XML root element must be ${expectedRoot}.`);
  }
  return root;
}

/*
 * The roster files live in the mod repository, and the pull request diff should show only the new or
 * changed lines. Parsing and re-serializing would rewrite the whole file (attribute order, quotes,
 * comments, line endings), so the helpers below find tags in the original text and splice into it,
 * leaving every other byte as it was. parseXmlDocument still validates the result afterwards.
 */

/** Every opening tag of `elementName` outside comments, with its range in the text; quoted `>` do not end a tag. */
function openingTags(xml: string, elementName: string): Array<{ start: number; end: number; tag: string }> {
  const ranges: Array<{ start: number; end: number; tag: string }> = [];
  const tokenPattern = new RegExp(`<!--[\\s\\S]*?-->|<${elementName}(?=[\\s>])`, 'g');
  let token: RegExpExecArray | null;
  while ((token = tokenPattern.exec(xml)) !== null) {
    if (token[0].startsWith('<!--')) continue;

    let quote: '"' | "'" | null = null;
    let end = token.index + token[0].length;
    for (; end < xml.length; end += 1) {
      const character = xml[end];
      if (quote) {
        if (character === quote) quote = null;
      } else if (character === '"' || character === "'") {
        quote = character;
      } else if (character === '>') {
        end += 1;
        break;
      }
    }
    if (end > xml.length || xml[end - 1] !== '>') {
      throw new AppError(ROSTER_FAULT, 'invalid_github_roster', `The ${elementName} opening tag is incomplete.`);
    }
    ranges.push({ start: token.index, end, tag: xml.slice(token.index, end) });
    tokenPattern.lastIndex = end;
  }
  return ranges;
}

interface OpeningTagAttribute {
  name: string;
  value: string;
  valueStart: number;
  valueEnd: number;
}

/** The attributes of one opening tag, with the value's range so it can be replaced in place. */
function openingTagAttributes(tag: string): OpeningTagAttribute[] {
  const attributes: OpeningTagAttribute[] = [];
  let index = 1;
  while (index < tag.length && !/[\s/>]/.test(tag[index])) index += 1;

  while (index < tag.length) {
    while (/\s/.test(tag[index] || '')) index += 1;
    if (tag[index] === '>' || (tag[index] === '/' && tag[index + 1] === '>')) break;

    const nameStart = index;
    while (index < tag.length && !/[\s=/>]/.test(tag[index])) index += 1;
    const name = tag.slice(nameStart, index);
    while (/\s/.test(tag[index] || '')) index += 1;
    if (!name || tag[index] !== '=') {
      throw new AppError(ROSTER_FAULT, 'invalid_github_roster', 'An NPCCharacter attribute is malformed.');
    }

    index += 1;
    while (/\s/.test(tag[index] || '')) index += 1;
    const quote = tag[index];
    if (quote !== '"' && quote !== "'") {
      throw new AppError(ROSTER_FAULT, 'invalid_github_roster', 'An NPCCharacter attribute is not quoted.');
    }

    const valueStart = index + 1;
    const valueEnd = tag.indexOf(quote, valueStart);
    if (valueEnd < 0) {
      throw new AppError(ROSTER_FAULT, 'invalid_github_roster', 'An NPCCharacter attribute is incomplete.');
    }
    attributes.push({ name, value: tag.slice(valueStart, valueEnd), valueStart, valueEnd });
    index = valueEnd + 1;
  }

  return attributes;
}

/** The named attribute of one opening tag with its value range, or undefined; throws a 502 if the tag is malformed. */
function openingTagAttribute(tag: string, attributeName: string): OpeningTagAttribute | undefined {
  return openingTagAttributes(tag).find(({ name }) => name === attributeName);
}

/**
 * Re-indents a contribution as children at `childIndent`: blank edge lines are dropped, the common
 * leading indent removed, and lines joined with the roster's own newline style.
 */
function reindent(contributionXml: string, childIndent: string, newline: string): string {
  const lines = contributionXml.replace(/\r\n?/g, '\n').split('\n');
  while (lines[0]?.trim().length === 0) lines.shift();
  while (lines.at(-1)?.trim().length === 0) lines.pop();
  const indents = lines
    .filter((line) => line.trim().length > 0)
    .map((line) => line.match(/^[\t ]*/)?.[0].length || 0);
  const commonIndent = indents.length > 0 ? Math.min(...indents) : 0;
  return lines.map((line) => `${childIndent}${line.slice(commonIndent)}`).join(newline);
}

/** Inserts the contribution as the root's last children, matching the roster's indentation and newlines. */
function insertBeforeRootClosingTag(
  rosterXml: string,
  rootName: string,
  contributionXml: string,
  missingClosingMessage: string,
): string {
  const closingTag = `</${rootName}>`;
  const closingIndex = rosterXml.lastIndexOf(closingTag);
  if (closingIndex < 0) {
    throw new AppError(ROSTER_FAULT, 'invalid_github_roster', missingClosingMessage);
  }

  const newline = rosterXml.includes('\r\n') ? '\r\n' : '\n';
  const lineStart = rosterXml.lastIndexOf('\n', closingIndex - 1) + 1;
  const closingIndent = rosterXml.slice(lineStart, closingIndex);
  const closingTagOnOwnLine = /^[\t ]*$/.test(closingIndent);
  const insertionIndex = closingTagOnOwnLine ? lineStart : closingIndex;
  const childIndent = closingTagOnOwnLine ? `${closingIndent}  ` : '  ';
  const contribution = reindent(contributionXml, childIndent, newline);
  const prefix = rosterXml.slice(0, insertionIndex);
  const separator = prefix.endsWith('\n') ? '' : newline;
  return `${prefix}${separator}${contribution}${newline}${rosterXml.slice(insertionIndex)}`;
}

/**
 * Appends one NPCCharacter to an NPCCharacters roster by text splicing. Throws 409 when the contribution
 * is malformed, has no id or repeats an id already in the roster, and 502 when the roster itself is malformed.
 */
function mergeNpcCharacterXml(
  rosterXml: string,
  npcXml: string,
  rosterLabel: string,
): string {
  const roster = parseXmlDocument(rosterXml, 'NPCCharacters', { status: ROSTER_FAULT, code: 'invalid_github_roster' });
  const npc = parseXmlDocument(npcXml, 'NPCCharacter', { status: CONTRIBUTION_FAULT, code: 'invalid_npc_contribution' });
  const npcId = npc['@_id'];
  if (typeof npcId !== 'string' || !npcId) {
    throw new AppError(CONTRIBUTION_FAULT, 'invalid_npc_contribution', 'The NPC contribution must have an id.');
  }

  const characters = asArray(roster.NPCCharacter);
  const duplicate = characters.some((character) => record(character)?.['@_id'] === npcId);
  if (duplicate) {
    throw new AppError(CONTRIBUTION_FAULT, 'npc_already_exists', `The ${rosterLabel} already contains ${npcId}.`);
  }

  const merged = insertBeforeRootClosingTag(
    rosterXml,
    'NPCCharacters',
    npcXml,
    `The ${rosterLabel} has no closing NPCCharacters tag.`,
  );

  parseXmlDocument(merged, 'NPCCharacters', { status: ROSTER_FAULT, code: 'xml_merge_failed' });
  return merged;
}

/** Appends a fixed-town NPC to the fixed-town roster; see mergeNpcCharacterXml for errors. */
export function mergeFixedTownNpcXml(rosterXml: string, npcXml: string): string {
  return mergeNpcCharacterXml(rosterXml, npcXml, 'fixed-town roster');
}

/** Appends a Wanderer to the Wanderer roster; see mergeNpcCharacterXml for errors. */
export function mergeWandererXml(rosterXml: string, wandererXml: string): string {
  return mergeNpcCharacterXml(rosterXml, wandererXml, 'Wanderer roster');
}

/** Appends a Coop Team Lord to the minor-faction Lord roster; see mergeNpcCharacterXml for errors. */
export function mergeMinorFactionLordXml(rosterXml: string, lordXml: string): string {
  return mergeNpcCharacterXml(rosterXml, lordXml, 'minor-faction Lord roster');
}

/** Registers the Lord `${idPrefix}${characterIdentifier}` as a template of the Coop Team minor faction. */
export function mergeMinorFactionTemplateXml(factionsXml: string, idPrefix: string, characterIdentifier: string): string {
  assertCharacterIdentifier(characterIdentifier);
  const lordId = `${idPrefix}${characterIdentifier}`;

  const root = parseXmlDocument(factionsXml, 'Factions', { status: ROSTER_FAULT, code: 'invalid_github_minor_factions' });
  const factions = asArray(root.Faction);
  if (factions.length !== 1 || record(factions[0])?.['@_id'] !== 'coop_team') {
    throw new AppError(ROSTER_FAULT, 'invalid_github_minor_factions', 'The minor-faction file must contain the Coop Team faction.');
  }

  const templates = record(record(factions[0])?.minor_faction_character_templates);
  const existing = asArray(templates?.template);
  const reference = `NPCCharacter.${lordId}`;
  if (existing.some((entry) => record(entry)?.['@_id'] === reference)) {
    throw new AppError(CONTRIBUTION_FAULT, 'lord_faction_template_already_exists', `The Coop Team faction already contains ${reference}.`);
  }

  const merged = insertBeforeRootClosingTag(
    factionsXml,
    'minor_faction_character_templates',
    `<template id="${reference}" />`,
    'The Coop Team faction has no closing minor_faction_character_templates tag.',
  );
  parseXmlDocument(merged, 'Factions', { status: ROSTER_FAULT, code: 'xml_merge_failed' });
  return merged;
}

/**
 * Appends the contribution's `<string>` entries to the Wanderer strings file. Throws 409 when the
 * contribution has no entries, missing or repeated IDs, or an ID the file already has; 502 for a bad file.
 */
export function mergeWandererStringsXml(rosterXml: string, contributionXml: string): string {
  const roster = parseXmlDocument(rosterXml, 'strings', { status: ROSTER_FAULT, code: 'invalid_github_wanderer_strings' });
  const contribution = parseXmlDocument(contributionXml, 'strings', { status: CONTRIBUTION_FAULT, code: 'invalid_wanderer_strings' });
  const existingEntries = asArray(roster.string);
  const newEntries = asArray(contribution.string);
  const existingIds = new Set(existingEntries.map((entry) => record(entry)?.['@_id']));
  const newIds = newEntries.map((entry) => record(entry)?.['@_id']);
  if (
    newIds.length === 0
    || newIds.some((id) => typeof id !== 'string' || !id)
    || new Set(newIds).size !== newIds.length
  ) {
    throw new AppError(CONTRIBUTION_FAULT, 'invalid_wanderer_strings', 'The Wanderer string contribution has invalid IDs.');
  }
  const duplicate = newIds.find((id) => existingIds.has(id));
  if (duplicate) {
    throw new AppError(CONTRIBUTION_FAULT, 'wanderer_strings_already_exist', `The Wanderer strings already contain ${duplicate}.`);
  }

  const rootTag = openingTags(contributionXml, 'strings')[0];
  const closingIndex = contributionXml.lastIndexOf('</strings>');
  if (!rootTag || closingIndex < rootTag.end) {
    throw new AppError(CONTRIBUTION_FAULT, 'invalid_wanderer_strings', 'The Wanderer string contribution is incomplete.');
  }
  const innerXml = contributionXml.slice(rootTag.end, closingIndex);
  const merged = insertBeforeRootClosingTag(
    rosterXml,
    'strings',
    innerXml,
    'The Wanderer strings file has no closing strings tag.',
  );
  parseXmlDocument(merged, 'strings', { status: ROSTER_FAULT, code: 'xml_merge_failed' });
  return merged;
}

/** The attribute that switches a character on: fixed-town NPCs use coop_enabled, templates is_template. */
export type EnabledAttributeName = 'coop_enabled' | 'is_template';

/**
 * Sets one boolean attribute of the matching NPCCharacter to true, leaving the rest of the file as is.
 * Returns the roster unchanged when the character is already enabled.
 */
export function enableNpcCharacterAttribute(
  rosterXml: string,
  npcId: string,
  attributeName: EnabledAttributeName,
  rosterLabel: string,
): string {
  const roster = parseXmlDocument(rosterXml, 'NPCCharacters', { status: ROSTER_FAULT, code: 'invalid_github_roster' });
  if (!/^[A-Za-z0-9_.-]{1,200}$/.test(npcId)) {
    throw new AppError(400, 'invalid_npc_identifier', 'The character ID is invalid.');
  }

  const characters = asArray(roster.NPCCharacter);
  const matches = characters.filter((character) => record(character)?.['@_id'] === npcId);
  if (matches.length === 0) {
    throw new AppError(ROSTER_FAULT, 'npc_not_found_in_roster', `The ${rosterLabel} could not find ${npcId}.`);
  }
  if (matches.length > 1) {
    throw new AppError(ROSTER_FAULT, 'duplicate_npc_in_roster', `The ${rosterLabel} contains multiple ${npcId} entries.`);
  }

  const tagMatches = openingTags(rosterXml, 'NPCCharacter')
    .filter(({ tag }) => openingTagAttribute(tag, 'id')?.value === npcId);
  if (tagMatches.length !== 1) {
    throw new AppError(ROSTER_FAULT, 'invalid_github_roster', `The ${rosterLabel} could not uniquely locate ${npcId}.`);
  }

  const target = tagMatches[0];
  const stateAttribute = openingTagAttribute(target.tag, attributeName);
  let updatedTag: string;
  if (stateAttribute) {
    if (stateAttribute.value.toLowerCase() === 'true') return rosterXml;
    updatedTag = `${target.tag.slice(0, stateAttribute.valueStart)}true${target.tag.slice(stateAttribute.valueEnd)}`;
  } else {
    const closingOffset = target.tag.endsWith('/>') ? target.tag.length - 2 : target.tag.length - 1;
    updatedTag = `${target.tag.slice(0, closingOffset)} ${attributeName}="true"${target.tag.slice(closingOffset)}`;
  }

  const updated = `${rosterXml.slice(0, target.start)}${updatedTag}${rosterXml.slice(target.end)}`;
  parseXmlDocument(updated, 'NPCCharacters', { status: ROSTER_FAULT, code: 'xml_enable_failed' });
  return updated;
}
