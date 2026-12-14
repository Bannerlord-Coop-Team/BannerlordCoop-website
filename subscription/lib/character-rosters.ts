import type { EditorTab } from './editor-tabs';
import { AppError } from './errors';
import { CHARACTER_ID_PREFIXES } from './xml-client';
import {
  mergeFixedTownNpcXml,
  mergeMinorFactionLordXml,
  mergeMinorFactionTemplateXml,
  mergeWandererStringsXml,
  mergeWandererXml,
  type EnabledAttributeName,
} from './xml-roster';

/** Where each roster lives in the mod repository; GitHubConfig fills these from the environment. */
export interface RosterPaths {
  xmlPath: string;
  wandererXmlPath: string;
  wandererStringsPath: string;
  lordXmlPath: string;
  minorFactionsXmlPath: string;
}

export const DEFAULT_ROSTER_PATHS = {
  xmlPath: 'deploy/ModuleData/coop_fixed_town_npcs.xml',
  wandererXmlPath: 'deploy/ModuleData/coop_wanderers.xml',
  wandererStringsPath: 'deploy/ModuleData/coop_wanderer_strings.xml',
  lordXmlPath: 'deploy/ModuleData/coop_minor_faction_lords.xml',
  minorFactionsXmlPath: 'deploy/ModuleData/coop_minor_factions.xml',
} as const satisfies RosterPaths;

/** A validated submission: the character XML, the Wanderer's dialogue strings, and its 8-hex identifier. */
export interface CharacterSubmission {
  xmlContent: string;
  stringsContent: string | null;
  characterIdentifier: string;
}

/** One file a pull request changes: `update` turns the base branch's content into the new content. */
export interface RosterChange {
  path: string;
  message: string;
  update(roster: string): string;
}

export interface CharacterRoster {
  /** How PR titles and errors name the character. */
  label: string;
  idPrefix: string;
  submitBranchPrefix: string;
  submitTitle: string;
  submitBody: string;
  submissionChanges(paths: RosterPaths, submission: CharacterSubmission, userReference: string): RosterChange[];
  /** The roster file whose enabled flag a re-enable flips. */
  rosterPath(paths: RosterPaths): string;
  enableBranchPrefix: string;
  enableTitle: string;
  /** The attribute a re-enable sets back to true; github.ts flips it and names it in the PR body. */
  enabledAttributeName: EnabledAttributeName;
}

export const CHARACTER_ROSTERS: Record<EditorTab, CharacterRoster> = {
  npc: {
    label: 'fixed-town NPC',
    idPrefix: CHARACTER_ID_PREFIXES.npc,
    submitBranchPrefix: 'update',
    submitTitle: 'Add fixed-town NPC',
    submitBody: 'Automated subscriber submission merged into the fixed-town NPC roster. Auto-merge is enabled and will merge this after the repository requirements pass.',
    submissionChanges: (paths, { xmlContent }, reference) => [
      { path: paths.xmlPath, message: `Add fixed-town NPC ${reference}`, update: (roster) => mergeFixedTownNpcXml(roster, xmlContent) },
    ],
    rosterPath: (paths) => paths.xmlPath,
    enableBranchPrefix: 'enable',
    enableTitle: 'Enable fixed-town NPC',
    enabledAttributeName: 'coop_enabled',
  },
  wanderer: {
    label: 'Wanderer',
    idPrefix: CHARACTER_ID_PREFIXES.wanderer,
    submitBranchPrefix: 'wanderer',
    submitTitle: 'Add Wanderer',
    submitBody: 'Automated subscriber Wanderer submission. This adds the character template and its eight introduction strings. Auto-merge is enabled and will merge this after the repository requirements pass.',
    submissionChanges: (paths, { xmlContent, stringsContent }, reference) => [
      { path: paths.wandererXmlPath, message: `Add Wanderer ${reference}`, update: (roster) => mergeWandererXml(roster, xmlContent) },
      {
        path: paths.wandererStringsPath,
        message: `Add Wanderer dialogue ${reference}`,
        update: (strings) => {
          // validateSubmittedWandererStrings always returns the strings, so null here is a server bug.
          if (stringsContent === null) throw new AppError(500, 'missing_wanderer_strings', 'The Wanderer dialogue strings are missing.');
          return mergeWandererStringsXml(strings, stringsContent);
        },
      },
    ],
    rosterPath: (paths) => paths.wandererXmlPath,
    enableBranchPrefix: 'enable-wanderer',
    enableTitle: 'Enable Wanderer',
    enabledAttributeName: 'is_template',
  },
  lord: {
    label: 'Coop Team Lord',
    idPrefix: CHARACTER_ID_PREFIXES.lord,
    submitBranchPrefix: 'lord',
    submitTitle: 'Add Coop Team Lord',
    submitBody: 'Automated subscriber Lord submission. This adds the Lord template and registers it with the Coop Team minor faction. Auto-merge is enabled and will merge this after the repository requirements pass.',
    submissionChanges: (paths, { xmlContent, characterIdentifier }, reference) => [
      { path: paths.lordXmlPath, message: `Add Coop Team Lord ${reference}`, update: (roster) => mergeMinorFactionLordXml(roster, xmlContent) },
      {
        path: paths.minorFactionsXmlPath,
        message: `Register Coop Team Lord ${reference}`,
        update: (factions) => mergeMinorFactionTemplateXml(factions, CHARACTER_ID_PREFIXES.lord, characterIdentifier),
      },
    ],
    rosterPath: (paths) => paths.lordXmlPath,
    enableBranchPrefix: 'enable-lord',
    enableTitle: 'Enable Lord',
    enabledAttributeName: 'is_template',
  },
};
