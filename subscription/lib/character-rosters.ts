import type { EditorTab } from './editor-tabs';
import {
  enableFixedTownNpcXml,
  enableMinorFactionLordXml,
  enableWandererXml,
  mergeFixedTownNpcXml,
  mergeMinorFactionLordXml,
  mergeMinorFactionTemplateXml,
  mergeWandererStringsXml,
  mergeWandererXml,
} from './xml-roster';

/** Where each roster lives in the mod repository; GitHubConfig fills these from the environment. */
export interface RosterPaths {
  xmlPath: string;
  wandererXmlPath?: string;
  wandererStringsPath?: string;
  lordXmlPath?: string;
  minorFactionsXmlPath?: string;
}

export const DEFAULT_ROSTER_PATHS = {
  xmlPath: 'deploy/ModuleData/coop_fixed_town_npcs.xml',
  wandererXmlPath: 'deploy/ModuleData/coop_wanderers.xml',
  wandererStringsPath: 'deploy/ModuleData/coop_wanderer_strings.xml',
  lordXmlPath: 'deploy/ModuleData/coop_minor_faction_lords.xml',
  minorFactionsXmlPath: 'deploy/ModuleData/coop_minor_factions.xml',
} as const satisfies Required<RosterPaths>;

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
  enable(roster: string, characterId: string): string;
  enabledAttribute: string;
}

const wandererPath = (paths: RosterPaths) => paths.wandererXmlPath || DEFAULT_ROSTER_PATHS.wandererXmlPath;
const lordPath = (paths: RosterPaths) => paths.lordXmlPath || DEFAULT_ROSTER_PATHS.lordXmlPath;

export const CHARACTER_ROSTERS: Record<EditorTab, CharacterRoster> = {
  npc: {
    label: 'fixed-town NPC',
    idPrefix: 'coop_fixed_npc_',
    submitBranchPrefix: 'update',
    submitTitle: 'Add fixed-town NPC',
    submitBody: 'Automated subscriber submission merged into the fixed-town NPC roster. Auto-merge is enabled and will merge this after the repository requirements pass.',
    submissionChanges: (paths, { xmlContent }, reference) => [
      { path: paths.xmlPath, message: `Add fixed-town NPC ${reference}`, update: (roster) => mergeFixedTownNpcXml(roster, xmlContent) },
    ],
    rosterPath: (paths) => paths.xmlPath,
    enableBranchPrefix: 'enable',
    enableTitle: 'Enable fixed-town NPC',
    enable: enableFixedTownNpcXml,
    enabledAttribute: 'coop_enabled="true"',
  },
  wanderer: {
    label: 'Wanderer',
    idPrefix: 'coop_wanderer_',
    submitBranchPrefix: 'wanderer',
    submitTitle: 'Add Wanderer',
    submitBody: 'Automated subscriber Wanderer submission. This adds the character template and its eight introduction strings. Auto-merge is enabled and will merge this after the repository requirements pass.',
    submissionChanges: (paths, { xmlContent, stringsContent }, reference) => [
      { path: wandererPath(paths), message: `Add Wanderer ${reference}`, update: (roster) => mergeWandererXml(roster, xmlContent) },
      {
        path: paths.wandererStringsPath || DEFAULT_ROSTER_PATHS.wandererStringsPath,
        message: `Add Wanderer dialogue ${reference}`,
        update: (strings) => mergeWandererStringsXml(strings, stringsContent ?? ''),
      },
    ],
    rosterPath: wandererPath,
    enableBranchPrefix: 'enable-wanderer',
    enableTitle: 'Enable Wanderer',
    enable: enableWandererXml,
    enabledAttribute: 'is_template="true"',
  },
  lord: {
    label: 'Coop Team Lord',
    idPrefix: 'coop_team_lord_',
    submitBranchPrefix: 'lord',
    submitTitle: 'Add Coop Team Lord',
    submitBody: 'Automated subscriber Lord submission. This adds the Lord template and registers it with the Coop Team minor faction. Auto-merge is enabled and will merge this after the repository requirements pass.',
    submissionChanges: (paths, { xmlContent, characterIdentifier }, reference) => [
      { path: lordPath(paths), message: `Add Coop Team Lord ${reference}`, update: (roster) => mergeMinorFactionLordXml(roster, xmlContent) },
      {
        path: paths.minorFactionsXmlPath || DEFAULT_ROSTER_PATHS.minorFactionsXmlPath,
        message: `Register Coop Team Lord ${reference}`,
        update: (factions) => mergeMinorFactionTemplateXml(factions, `coop_team_lord_${characterIdentifier}`),
      },
    ],
    rosterPath: lordPath,
    enableBranchPrefix: 'enable-lord',
    enableTitle: 'Enable Lord',
    enable: enableMinorFactionLordXml,
    enabledAttribute: 'is_template="true"',
  },
};
