import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { AppError } from './errors';

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseAttributeValue: false,
  parseTagValue: false,
  processEntities: false,
});

function parseXmlDocument(xml: string, expectedRoot: string, code: string): Record<string, unknown> {
  if (XMLValidator.validate(xml, { allowBooleanAttributes: false }) !== true) {
    throw new AppError(409, code, `The ${expectedRoot} XML is not well-formed.`);
  }

  const document = parser.parse(xml) as Record<string, unknown>;
  const rootKeys = Object.keys(document).filter((key) => key !== '?xml');
  const root = record(document[expectedRoot]);
  if (rootKeys.length !== 1 || rootKeys[0] !== expectedRoot || !root) {
    throw new AppError(409, code, `The XML root element must be ${expectedRoot}.`);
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
      throw new AppError(409, 'invalid_github_roster', `The ${elementName} opening tag is incomplete.`);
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
      throw new AppError(409, 'invalid_github_roster', 'An NPCCharacter attribute is malformed.');
    }

    index += 1;
    while (/\s/.test(tag[index] || '')) index += 1;
    const quote = tag[index];
    if (quote !== '"' && quote !== "'") {
      throw new AppError(409, 'invalid_github_roster', 'An NPCCharacter attribute is not quoted.');
    }

    const valueStart = index + 1;
    const valueEnd = tag.indexOf(quote, valueStart);
    if (valueEnd < 0) {
      throw new AppError(409, 'invalid_github_roster', 'An NPCCharacter attribute is incomplete.');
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
    throw new AppError(409, 'invalid_github_roster', missingClosingMessage);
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
  const roster = parseXmlDocument(rosterXml, 'NPCCharacters', 'invalid_github_roster');
  const npc = parseXmlDocument(npcXml, 'NPCCharacter', 'invalid_npc_contribution');
  const npcId = npc['@_id'];
  if (typeof npcId !== 'string' || !npcId) {
    throw new AppError(409, 'invalid_npc_contribution', 'The NPC contribution must have an id.');
  }

  const characters = roster.NPCCharacter === undefined
    ? []
    : Array.isArray(roster.NPCCharacter)
      ? roster.NPCCharacter
      : [roster.NPCCharacter];
  const duplicate = characters.some((character) => record(character)?.['@_id'] === npcId);
  if (duplicate) {
    throw new AppError(409, 'npc_already_exists', `The ${rosterLabel} already contains ${npcId}.`);
  }

  const merged = insertBeforeRootClosingTag(
    rosterXml,
    'NPCCharacters',
    npcXml,
    `The ${rosterLabel} has no closing NPCCharacters tag.`,
  );

  parseXmlDocument(merged, 'NPCCharacters', 'xml_merge_failed');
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

export function mergeMinorFactionTemplateXml(factionsXml: string, lordId: string): string {
  if (!/^coop_team_lord_[a-f0-9]{8}$/.test(lordId)) {
    throw new AppError(400, 'invalid_lord_identifier', 'The Coop Team Lord ID is invalid.');
  }

  const root = parseXmlDocument(factionsXml, 'Factions', 'invalid_github_minor_factions');
  const factions = root.Faction === undefined
    ? []
    : Array.isArray(root.Faction)
      ? root.Faction
      : [root.Faction];
  if (factions.length !== 1 || record(factions[0])?.['@_id'] !== 'coop_team') {
    throw new AppError(409, 'invalid_github_minor_factions', 'The minor-faction file must contain the Coop Team faction.');
  }

  const templates = record(record(factions[0])?.minor_faction_character_templates);
  const existing = templates?.template === undefined
    ? []
    : Array.isArray(templates.template)
      ? templates.template
      : [templates.template];
  const reference = `NPCCharacter.${lordId}`;
  if (existing.some((entry) => record(entry)?.['@_id'] === reference)) {
    throw new AppError(409, 'lord_faction_template_already_exists', `The Coop Team faction already contains ${reference}.`);
  }

  const merged = insertBeforeRootClosingTag(
    factionsXml,
    'minor_faction_character_templates',
    `<template id="${reference}" />`,
    'The Coop Team faction has no closing minor_faction_character_templates tag.',
  );
  parseXmlDocument(merged, 'Factions', 'xml_merge_failed');
  return merged;
}

export function mergeWandererStringsXml(rosterXml: string, contributionXml: string): string {
  const roster = parseXmlDocument(rosterXml, 'strings', 'invalid_github_wanderer_strings');
  const contribution = parseXmlDocument(contributionXml, 'strings', 'invalid_wanderer_strings');
  const existingEntries = roster.string === undefined
    ? []
    : Array.isArray(roster.string)
      ? roster.string
      : [roster.string];
  const newEntries = contribution.string === undefined
    ? []
    : Array.isArray(contribution.string)
      ? contribution.string
      : [contribution.string];
  const existingIds = new Set(existingEntries.map((entry) => record(entry)?.['@_id']));
  const newIds = newEntries.map((entry) => record(entry)?.['@_id']);
  if (
    newIds.length === 0
    || newIds.some((id) => typeof id !== 'string' || !id)
    || new Set(newIds).size !== newIds.length
  ) {
    throw new AppError(409, 'invalid_wanderer_strings', 'The Wanderer string contribution has invalid IDs.');
  }
  const duplicate = newIds.find((id) => existingIds.has(id));
  if (duplicate) {
    throw new AppError(409, 'wanderer_strings_already_exist', `The Wanderer strings already contain ${duplicate}.`);
  }

  const rootTag = openingTags(contributionXml, 'strings')[0];
  const closingIndex = contributionXml.lastIndexOf('</strings>');
  if (!rootTag || closingIndex < rootTag.end) {
    throw new AppError(409, 'invalid_wanderer_strings', 'The Wanderer string contribution is incomplete.');
  }
  const innerXml = contributionXml.slice(rootTag.end, closingIndex);
  const merged = insertBeforeRootClosingTag(
    rosterXml,
    'strings',
    innerXml,
    'The Wanderer strings file has no closing strings tag.',
  );
  parseXmlDocument(merged, 'strings', 'xml_merge_failed');
  return merged;
}

function setNpcCharacterBooleanAttribute(
  rosterXml: string,
  npcId: string,
  attributeName: 'coop_enabled' | 'is_template',
  desiredState: boolean,
  rosterLabel: string,
): string {
  const roster = parseXmlDocument(rosterXml, 'NPCCharacters', 'invalid_github_roster');
  if (!/^[A-Za-z0-9_.-]{1,200}$/.test(npcId)) {
    throw new AppError(400, 'invalid_npc_identifier', 'The character ID is invalid.');
  }

  const characters = roster.NPCCharacter === undefined
    ? []
    : Array.isArray(roster.NPCCharacter)
      ? roster.NPCCharacter
      : [roster.NPCCharacter];
  const matches = characters.filter((character) => record(character)?.['@_id'] === npcId);
  if (matches.length === 0) {
    throw new AppError(409, 'npc_not_found_in_roster', `The ${rosterLabel} could not find ${npcId}.`);
  }
  if (matches.length > 1) {
    throw new AppError(409, 'duplicate_npc_in_roster', `The ${rosterLabel} contains multiple ${npcId} entries.`);
  }

  const tagMatches = openingTags(rosterXml, 'NPCCharacter')
    .filter(({ tag }) => openingTagAttribute(tag, 'id')?.value === npcId);
  if (tagMatches.length !== 1) {
    throw new AppError(409, 'invalid_github_roster', `The ${rosterLabel} could not uniquely locate ${npcId}.`);
  }

  const target = tagMatches[0];
  const stateAttribute = openingTagAttribute(target.tag, attributeName);
  const desiredValue = desiredState ? 'true' : 'false';
  let updatedTag: string;
  if (stateAttribute) {
    if (stateAttribute.value.toLowerCase() === desiredValue) return rosterXml;
    updatedTag = `${target.tag.slice(0, stateAttribute.valueStart)}${desiredValue}${target.tag.slice(stateAttribute.valueEnd)}`;
  } else {
    const closingOffset = target.tag.endsWith('/>') ? target.tag.length - 2 : target.tag.length - 1;
    updatedTag = `${target.tag.slice(0, closingOffset)} ${attributeName}="${desiredValue}"${target.tag.slice(closingOffset)}`;
  }

  const updated = `${rosterXml.slice(0, target.start)}${updatedTag}${rosterXml.slice(target.end)}`;
  parseXmlDocument(updated, 'NPCCharacters', desiredState ? 'xml_enable_failed' : 'xml_disable_failed');
  return updated;
}

export function disableFixedTownNpcXml(rosterXml: string, npcId: string): string {
  return setNpcCharacterBooleanAttribute(rosterXml, npcId, 'coop_enabled', false, 'fixed-town roster');
}

export function enableFixedTownNpcXml(rosterXml: string, npcId: string): string {
  return setNpcCharacterBooleanAttribute(rosterXml, npcId, 'coop_enabled', true, 'fixed-town roster');
}

export function disableWandererXml(rosterXml: string, wandererId: string): string {
  return setNpcCharacterBooleanAttribute(rosterXml, wandererId, 'is_template', false, 'Wanderer roster');
}

export function enableWandererXml(rosterXml: string, wandererId: string): string {
  return setNpcCharacterBooleanAttribute(rosterXml, wandererId, 'is_template', true, 'Wanderer roster');
}

export function disableMinorFactionLordXml(rosterXml: string, lordId: string): string {
  return setNpcCharacterBooleanAttribute(rosterXml, lordId, 'is_template', false, 'minor-faction Lord roster');
}

export function enableMinorFactionLordXml(rosterXml: string, lordId: string): string {
  return setNpcCharacterBooleanAttribute(rosterXml, lordId, 'is_template', true, 'minor-faction Lord roster');
}
