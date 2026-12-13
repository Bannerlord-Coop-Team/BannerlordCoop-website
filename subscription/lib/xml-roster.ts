import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { AppError } from './errors';
import { asArray, record } from './guards';


const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseAttributeValue: false,
  parseTagValue: false,
  processEntities: false,
});

/**
 * Status for faults in the repository's own files, which the player cannot fix: 502, so routeError
 * logs them for maintainers. Faults in the player's contribution stay 409.
 */
const ROSTER_FAULT = 502;
const CONTRIBUTION_FAULT = 409;

function parseXmlDocument(
  xml: string,
  expectedRoot: string,
  code: string,
  status: number,
): Record<string, unknown> {
  if (XMLValidator.validate(xml, { allowBooleanAttributes: false }) !== true) {
    throw new AppError(status, code, `The ${expectedRoot} XML is not well-formed.`);
  }

  const document = parser.parse(xml) as Record<string, unknown>;
  const rootKeys = Object.keys(document).filter((key) => key !== '?xml');
  const root = record(document[expectedRoot]);
  if (rootKeys.length !== 1 || rootKeys[0] !== expectedRoot || !root) {
    throw new AppError(status, code, `The XML root element must be ${expectedRoot}.`);
  }
  return root;
}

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

function openingTagAttribute(tag: string, attributeName: string): OpeningTagAttribute | undefined {
  return openingTagAttributes(tag).find(({ name }) => name === attributeName);
}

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
  const insertionIndex = /^[\t ]*$/.test(closingIndent) ? lineStart : closingIndex;
  const childIndent = /^[\t ]*$/.test(closingIndent) ? `${closingIndent}  ` : '  ';
  const normalizedLines = contributionXml.replace(/\r\n?/g, '\n').split('\n');
  while (normalizedLines[0]?.trim().length === 0) normalizedLines.shift();
  while (normalizedLines.at(-1)?.trim().length === 0) normalizedLines.pop();
  const nonEmptyIndents = normalizedLines
    .filter((line) => line.trim().length > 0)
    .map((line) => line.match(/^[\t ]*/)?.[0].length || 0);
  const commonIndent = nonEmptyIndents.length > 0 ? Math.min(...nonEmptyIndents) : 0;
  const contribution = normalizedLines
    .map((line) => `${childIndent}${line.slice(commonIndent)}`)
    .join(newline);
  const prefix = rosterXml.slice(0, insertionIndex);
  const separator = prefix.endsWith('\n') ? '' : newline;
  return `${prefix}${separator}${contribution}${newline}${rosterXml.slice(insertionIndex)}`;
}

function mergeNpcCharacterXml(
  rosterXml: string,
  npcXml: string,
  rosterLabel: string,
): string {
  const roster = parseXmlDocument(rosterXml, 'NPCCharacters', 'invalid_github_roster', ROSTER_FAULT);
  const npc = parseXmlDocument(npcXml, 'NPCCharacter', 'invalid_npc_contribution', CONTRIBUTION_FAULT);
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

  parseXmlDocument(merged, 'NPCCharacters', 'xml_merge_failed', ROSTER_FAULT);
  return merged;
}

export function mergeFixedTownNpcXml(rosterXml: string, npcXml: string): string {
  return mergeNpcCharacterXml(rosterXml, npcXml, 'fixed-town roster');
}

export function mergeWandererXml(rosterXml: string, wandererXml: string): string {
  return mergeNpcCharacterXml(rosterXml, wandererXml, 'Wanderer roster');
}

export function mergeMinorFactionLordXml(rosterXml: string, lordXml: string): string {
  return mergeNpcCharacterXml(rosterXml, lordXml, 'minor-faction Lord roster');
}

/** Registers the Lord `${idPrefix}${characterIdentifier}` as a template of the Coop Team minor faction. */
export function mergeMinorFactionTemplateXml(factionsXml: string, idPrefix: string, characterIdentifier: string): string {
  if (!/^[a-f0-9]{8}$/.test(characterIdentifier)) {
    throw new AppError(400, 'invalid_lord_identifier', 'The Coop Team Lord ID is invalid.');
  }
  const lordId = `${idPrefix}${characterIdentifier}`;

  const root = parseXmlDocument(factionsXml, 'Factions', 'invalid_github_minor_factions', ROSTER_FAULT);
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
  parseXmlDocument(merged, 'Factions', 'xml_merge_failed', ROSTER_FAULT);
  return merged;
}

export function mergeWandererStringsXml(rosterXml: string, contributionXml: string): string {
  const roster = parseXmlDocument(rosterXml, 'strings', 'invalid_github_wanderer_strings', ROSTER_FAULT);
  const contribution = parseXmlDocument(contributionXml, 'strings', 'invalid_wanderer_strings', CONTRIBUTION_FAULT);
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
  parseXmlDocument(merged, 'strings', 'xml_merge_failed', ROSTER_FAULT);
  return merged;
}

/** Sets one boolean attribute of the matching NPCCharacter to true, leaving the rest of the file as is. */
function enableNpcCharacterAttribute(
  rosterXml: string,
  npcId: string,
  attributeName: 'coop_enabled' | 'is_template',
  rosterLabel: string,
): string {
  const roster = parseXmlDocument(rosterXml, 'NPCCharacters', 'invalid_github_roster', ROSTER_FAULT);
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
  parseXmlDocument(updated, 'NPCCharacters', 'xml_enable_failed', ROSTER_FAULT);
  return updated;
}

export function enableFixedTownNpcXml(rosterXml: string, npcId: string): string {
  return enableNpcCharacterAttribute(rosterXml, npcId, 'coop_enabled', 'fixed-town roster');
}

export function enableWandererXml(rosterXml: string, wandererId: string): string {
  return enableNpcCharacterAttribute(rosterXml, wandererId, 'is_template', 'Wanderer roster');
}

export function enableMinorFactionLordXml(rosterXml: string, lordId: string): string {
  return enableNpcCharacterAttribute(rosterXml, lordId, 'is_template', 'minor-faction Lord roster');
}
