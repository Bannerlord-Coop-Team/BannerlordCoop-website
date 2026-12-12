import { Buffer } from 'node:buffer';
import { Octokit } from '@octokit/rest';
import { optionalEnv, requiredEnv } from './env';
import { AppError } from './errors';
import { isContributorReference } from './identity';
import {
  disableMinorFactionLordXml,
  disableWandererXml,
  disableFixedTownNpcXml,
  enableMinorFactionLordXml,
  enableWandererXml,
  enableFixedTownNpcXml,
  mergeFixedTownNpcXml,
  mergeMinorFactionLordXml,
  mergeMinorFactionTemplateXml,
  mergeWandererStringsXml,
  mergeWandererXml,
} from './xml-roster';

const DEFAULT_WANDERER_XML_PATH = 'deploy/ModuleData/coop_wanderers.xml';
const DEFAULT_WANDERER_STRINGS_PATH = 'deploy/ModuleData/coop_wanderer_strings.xml';
const DEFAULT_LORD_XML_PATH = 'deploy/ModuleData/coop_minor_faction_lords.xml';
const DEFAULT_MINOR_FACTIONS_XML_PATH = 'deploy/ModuleData/coop_minor_factions.xml';

interface GitHubConfig {
  token: string;
  owner: string;
  repo: string;
  baseBranch: string;
  xmlPath: string;
  wandererXmlPath?: string;
  wandererStringsPath?: string;
  lordXmlPath?: string;
  minorFactionsXmlPath?: string;
}

interface GitHubSubmissionOptions {
  config?: GitHubConfig;
  octokit?: Octokit;
  now?: () => number;
}

interface GitHubNpcStateResult {
  pullRequestUrl: string | null;
  branch: string;
  path: string;
  alreadyInRequestedState: boolean;
}

interface GitHubDisableResult extends Omit<GitHubNpcStateResult, 'alreadyInRequestedState'> {
  alreadyDisabled: boolean;
}

interface GitHubEnableResult extends Omit<GitHubNpcStateResult, 'alreadyInRequestedState'> {
  alreadyEnabled: boolean;
}

function githubConfig(): GitHubConfig {
  const xmlPath = optionalEnv(
    'GITHUB_XML_PATH',
    'deploy/ModuleData/coop_fixed_town_npcs.xml',
  ).replace(/^\/+|\/+$/g, '');
  const baseBranch = optionalEnv('GITHUB_BASE_BRANCH', 'development');
  const wandererXmlPath = optionalEnv(
    'GITHUB_WANDERER_XML_PATH',
    DEFAULT_WANDERER_XML_PATH,
  ).replace(/^\/+|\/+$/g, '');
  const wandererStringsPath = optionalEnv(
    'GITHUB_WANDERER_STRINGS_PATH',
    DEFAULT_WANDERER_STRINGS_PATH,
  ).replace(/^\/+|\/+$/g, '');
  const lordXmlPath = optionalEnv(
    'GITHUB_LORD_XML_PATH',
    DEFAULT_LORD_XML_PATH,
  ).replace(/^\/+|\/+$/g, '');
  const minorFactionsXmlPath = optionalEnv(
    'GITHUB_MINOR_FACTIONS_XML_PATH',
    DEFAULT_MINOR_FACTIONS_XML_PATH,
  ).replace(/^\/+|\/+$/g, '');
  if (!validXmlPath(xmlPath)) {
    throw new AppError(500, 'configuration_error', 'GITHUB_XML_PATH is invalid');
  }
  if (!validXmlPath(wandererXmlPath)) {
    throw new AppError(500, 'configuration_error', 'GITHUB_WANDERER_XML_PATH is invalid');
  }
  if (!validXmlPath(wandererStringsPath)) {
    throw new AppError(500, 'configuration_error', 'GITHUB_WANDERER_STRINGS_PATH is invalid');
  }
  if (!validXmlPath(lordXmlPath)) {
    throw new AppError(500, 'configuration_error', 'GITHUB_LORD_XML_PATH is invalid');
  }
  if (!validXmlPath(minorFactionsXmlPath)) {
    throw new AppError(500, 'configuration_error', 'GITHUB_MINOR_FACTIONS_XML_PATH is invalid');
  }
  if (!/^[A-Za-z0-9._/-]+$/.test(baseBranch) || baseBranch.includes('..')) {
    throw new AppError(500, 'configuration_error', 'GITHUB_BASE_BRANCH is invalid');
  }
  return {
    token: requiredEnv('GITHUB_PAT'),
    owner: requiredEnv('GITHUB_OWNER'),
    repo: requiredEnv('GITHUB_REPO'),
    baseBranch,
    xmlPath,
    wandererXmlPath,
    wandererStringsPath,
    lordXmlPath,
    minorFactionsXmlPath,
  };
}

function validXmlPath(path: string): boolean {
  return /^[A-Za-z0-9._/-]+$/.test(path) && !path.includes('..') && path.endsWith('.xml');
}

async function readXmlRoster(
  octokit: Octokit,
  config: GitHubConfig,
  path: string,
  ref: string,
): Promise<{ content: string; sha: string }> {
  try {
    const { data } = await octokit.repos.getContent({
      owner: config.owner,
      repo: config.repo,
      path,
      ref,
    });
    if (
      Array.isArray(data) ||
      data.type !== 'file' ||
      data.encoding !== 'base64' ||
      typeof data.content !== 'string'
    ) {
      throw new AppError(409, 'github_path_conflict', 'The target GitHub path is not a file.');
    }
    return {
      content: Buffer.from(data.content.replace(/\s/g, ''), 'base64').toString('utf8'),
      sha: data.sha,
    };
  } catch (error) {
    if ((error as { status?: number }).status === 404) {
      throw new AppError(409, 'github_roster_missing', `GitHub could not find ${path}.`, { cause: error });
    }
    if (error instanceof AppError) throw error;
    throw new AppError(502, 'github_read_failed', `GitHub could not read ${path}.`, {
      cause: error,
    });
  }
}

async function removeFailedBranch(octokit: Octokit, config: GitHubConfig, branch: string): Promise<void> {
  try {
    await octokit.git.deleteRef({
      owner: config.owner,
      repo: config.repo,
      ref: `heads/${branch}`,
    });
  } catch (error) {
    if ((error as { status?: number }).status !== 404) {
      console.error(`Could not clean up failed GitHub branch ${branch}`, error);
    }
  }
}

const ENABLE_PULL_REQUEST_AUTO_MERGE = `
  mutation EnablePullRequestAutoMerge(
    $pullRequestId: ID!
    $expectedHeadOid: GitObjectID!
    $mergeMethod: PullRequestMergeMethod!
  ) {
    enablePullRequestAutoMerge(input: {
      pullRequestId: $pullRequestId
      expectedHeadOid: $expectedHeadOid
      mergeMethod: $mergeMethod
    }) {
      pullRequest { id }
    }
  }
`;

async function enablePullRequestAutoMerge(
  octokit: Octokit,
  config: GitHubConfig,
  pullRequest: { node_id: string; number: number; head: { sha: string } },
): Promise<void> {
  try {
    await octokit.graphql(ENABLE_PULL_REQUEST_AUTO_MERGE, {
      pullRequestId: pullRequest.node_id,
      expectedHeadOid: pullRequest.head.sha,
      mergeMethod: 'MERGE',
    });
  } catch (error) {
    try {
      await octokit.pulls.update({
        owner: config.owner,
        repo: config.repo,
        pull_number: pullRequest.number,
        state: 'closed',
      });
    } catch (closeError) {
      console.error(`Could not close pull request #${pullRequest.number} after auto-merge failed`, closeError);
    }
    throw new AppError(
      502,
      'github_auto_merge_failed',
      'GitHub could not enable auto-merge for the new pull request.',
      { cause: error },
    );
  }
}

function pullRequestNumber(pullRequestUrl: string | null | undefined, config: GitHubConfig): number | null {
  if (!pullRequestUrl) return null;
  try {
    const url = new URL(pullRequestUrl);
    const parts = url.pathname.split('/').filter(Boolean);
    const number = Number(parts[3]);
    if (
      url.hostname.toLowerCase() !== 'github.com'
      || parts.length !== 4
      || parts[0].toLowerCase() !== config.owner.toLowerCase()
      || parts[1].toLowerCase() !== config.repo.toLowerCase()
      || parts[2] !== 'pull'
      || !Number.isSafeInteger(number)
      || number <= 0
    ) {
      return null;
    }
    return number;
  } catch {
    return null;
  }
}

async function closeOpenPullRequest(
  octokit: Octokit,
  config: GitHubConfig,
  pullRequestUrl: string | null | undefined,
): Promise<void> {
  const pullNumber = pullRequestNumber(pullRequestUrl, config);
  if (pullNumber === null) return;
  try {
    const { data } = await octokit.pulls.get({
      owner: config.owner,
      repo: config.repo,
      pull_number: pullNumber,
    });
    if (data.state === 'open') {
      await octokit.pulls.update({
        owner: config.owner,
        repo: config.repo,
        pull_number: pullNumber,
        state: 'closed',
      });
    }
  } catch (error) {
    if ((error as { status?: number }).status !== 404) throw error;
  }
}

export async function submitXmlPullRequest(
  input: { xmlContent: string; userReference: string },
  options: GitHubSubmissionOptions = {},
): Promise<{ pullRequestUrl: string; branch: string; path: string }> {
  if (!isContributorReference(input.userReference)) {
    throw new AppError(400, 'invalid_user_reference', 'userReference is invalid.');
  }

  const config = options.config || githubConfig();
  const octokit = options.octokit || new Octokit({
    auth: config.token,
    userAgent: 'subscriber-xml-studio/1.0.0',
  });
  const now = options.now || Date.now;
  const branch = `update-${input.userReference}-${now()}`;
  const path = config.xmlPath;
  let branchCreated = false;

  try {
    const { data: baseRef } = await octokit.git.getRef({
      owner: config.owner,
      repo: config.repo,
      ref: `heads/${config.baseBranch}`,
    });
    const roster = await readXmlRoster(octokit, config, path, baseRef.object.sha);
    const mergedXml = mergeFixedTownNpcXml(roster.content, input.xmlContent);

    await octokit.git.createRef({
      owner: config.owner,
      repo: config.repo,
      ref: `refs/heads/${branch}`,
      sha: baseRef.object.sha,
    });
    branchCreated = true;

    await octokit.repos.createOrUpdateFileContents({
      owner: config.owner,
      repo: config.repo,
      path,
      branch,
      message: `Add fixed-town NPC ${input.userReference}`,
      content: Buffer.from(mergedXml, 'utf8').toString('base64'),
      sha: roster.sha,
    });

    const { data: pullRequest } = await octokit.pulls.create({
      owner: config.owner,
      repo: config.repo,
      head: branch,
      base: config.baseBranch,
      title: `Add fixed-town NPC ${input.userReference}`,
      body: 'Automated subscriber submission merged into the fixed-town NPC roster. Auto-merge is enabled and will merge this after the repository requirements pass.',
      maintainer_can_modify: true,
    });
    await enablePullRequestAutoMerge(octokit, config, pullRequest);
    return { pullRequestUrl: pullRequest.html_url, branch, path };
  } catch (error) {
    if (branchCreated) await removeFailedBranch(octokit, config, branch);
    if (error instanceof AppError) throw error;
    throw new AppError(502, 'github_submission_failed', 'GitHub could not create the pull request.', {
      cause: error,
    });
  }
}

export async function submitWandererPullRequest(
  input: {
    xmlContent: string;
    stringsContent: string;
    userReference: string;
  },
  options: GitHubSubmissionOptions = {},
): Promise<{ pullRequestUrl: string; branch: string; paths: string[] }> {
  if (!isContributorReference(input.userReference)) {
    throw new AppError(400, 'invalid_user_reference', 'userReference is invalid.');
  }

  const config = options.config || githubConfig();
  const octokit = options.octokit || new Octokit({
    auth: config.token,
    userAgent: 'subscriber-xml-studio/1.0.0',
  });
  const now = options.now || Date.now;
  const branch = `wanderer-${input.userReference}-${now()}`;
  const wandererXmlPath = config.wandererXmlPath || DEFAULT_WANDERER_XML_PATH;
  const wandererStringsPath = config.wandererStringsPath || DEFAULT_WANDERER_STRINGS_PATH;
  let branchCreated = false;

  try {
    const { data: baseRef } = await octokit.git.getRef({
      owner: config.owner,
      repo: config.repo,
      ref: `heads/${config.baseBranch}`,
    });
    const [wandererRoster, wandererStrings] = await Promise.all([
      readXmlRoster(octokit, config, wandererXmlPath, baseRef.object.sha),
      readXmlRoster(octokit, config, wandererStringsPath, baseRef.object.sha),
    ]);
    const mergedWandererXml = mergeWandererXml(wandererRoster.content, input.xmlContent);
    const mergedStringsXml = mergeWandererStringsXml(wandererStrings.content, input.stringsContent);

    await octokit.git.createRef({
      owner: config.owner,
      repo: config.repo,
      ref: `refs/heads/${branch}`,
      sha: baseRef.object.sha,
    });
    branchCreated = true;

    await octokit.repos.createOrUpdateFileContents({
      owner: config.owner,
      repo: config.repo,
      path: wandererXmlPath,
      branch,
      message: `Add Wanderer ${input.userReference}`,
      content: Buffer.from(mergedWandererXml, 'utf8').toString('base64'),
      sha: wandererRoster.sha,
    });
    await octokit.repos.createOrUpdateFileContents({
      owner: config.owner,
      repo: config.repo,
      path: wandererStringsPath,
      branch,
      message: `Add Wanderer dialogue ${input.userReference}`,
      content: Buffer.from(mergedStringsXml, 'utf8').toString('base64'),
      sha: wandererStrings.sha,
    });

    const { data: pullRequest } = await octokit.pulls.create({
      owner: config.owner,
      repo: config.repo,
      head: branch,
      base: config.baseBranch,
      title: `Add Wanderer ${input.userReference}`,
      body: 'Automated subscriber Wanderer submission. This adds the character template and its eight introduction strings. Auto-merge is enabled and will merge this after the repository requirements pass.',
      maintainer_can_modify: true,
    });
    await enablePullRequestAutoMerge(octokit, config, pullRequest);
    return {
      pullRequestUrl: pullRequest.html_url,
      branch,
      paths: [wandererXmlPath, wandererStringsPath],
    };
  } catch (error) {
    if (branchCreated) await removeFailedBranch(octokit, config, branch);
    if (error instanceof AppError) throw error;
    throw new AppError(
      502,
      'github_wanderer_submission_failed',
      'GitHub could not create the Wanderer pull request.',
      { cause: error },
    );
  }
}

export async function submitLordPullRequest(
  input: {
    xmlContent: string;
    userReference: string;
    lordIdentifier: string;
  },
  options: GitHubSubmissionOptions = {},
): Promise<{ pullRequestUrl: string; branch: string; paths: string[] }> {
  if (!isContributorReference(input.userReference)) {
    throw new AppError(400, 'invalid_user_reference', 'userReference is invalid.');
  }
  if (!/^[a-f0-9]{8}$/.test(input.lordIdentifier)) {
    throw new AppError(400, 'invalid_lord_identifier', 'The subscriber Lord identifier is invalid.');
  }

  const config = options.config || githubConfig();
  const octokit = options.octokit || new Octokit({
    auth: config.token,
    userAgent: 'subscriber-xml-studio/1.0.0',
  });
  const now = options.now || Date.now;
  const branch = `lord-${input.userReference}-${now()}`;
  const lordXmlPath = config.lordXmlPath || DEFAULT_LORD_XML_PATH;
  const minorFactionsXmlPath = config.minorFactionsXmlPath || DEFAULT_MINOR_FACTIONS_XML_PATH;
  const lordId = `coop_team_lord_${input.lordIdentifier}`;
  let branchCreated = false;

  try {
    const { data: baseRef } = await octokit.git.getRef({
      owner: config.owner,
      repo: config.repo,
      ref: `heads/${config.baseBranch}`,
    });
    const [lordRoster, minorFactions] = await Promise.all([
      readXmlRoster(octokit, config, lordXmlPath, baseRef.object.sha),
      readXmlRoster(octokit, config, minorFactionsXmlPath, baseRef.object.sha),
    ]);
    const mergedLordsXml = mergeMinorFactionLordXml(lordRoster.content, input.xmlContent);
    const mergedFactionsXml = mergeMinorFactionTemplateXml(minorFactions.content, lordId);

    await octokit.git.createRef({
      owner: config.owner,
      repo: config.repo,
      ref: `refs/heads/${branch}`,
      sha: baseRef.object.sha,
    });
    branchCreated = true;

    await octokit.repos.createOrUpdateFileContents({
      owner: config.owner,
      repo: config.repo,
      path: lordXmlPath,
      branch,
      message: `Add Coop Team Lord ${input.userReference}`,
      content: Buffer.from(mergedLordsXml, 'utf8').toString('base64'),
      sha: lordRoster.sha,
    });
    await octokit.repos.createOrUpdateFileContents({
      owner: config.owner,
      repo: config.repo,
      path: minorFactionsXmlPath,
      branch,
      message: `Register Coop Team Lord ${input.userReference}`,
      content: Buffer.from(mergedFactionsXml, 'utf8').toString('base64'),
      sha: minorFactions.sha,
    });

    const { data: pullRequest } = await octokit.pulls.create({
      owner: config.owner,
      repo: config.repo,
      head: branch,
      base: config.baseBranch,
      title: `Add Coop Team Lord ${input.userReference}`,
      body: 'Automated subscriber Lord submission. This adds the Lord template and registers it with the Coop Team minor faction. Auto-merge is enabled and will merge this after the repository requirements pass.',
      maintainer_can_modify: true,
    });
    await enablePullRequestAutoMerge(octokit, config, pullRequest);
    return {
      pullRequestUrl: pullRequest.html_url,
      branch,
      paths: [lordXmlPath, minorFactionsXmlPath],
    };
  } catch (error) {
    if (branchCreated) await removeFailedBranch(octokit, config, branch);
    if (error instanceof AppError) throw error;
    throw new AppError(
      502,
      'github_lord_submission_failed',
      'GitHub could not create the Lord pull request.',
      { cause: error },
    );
  }
}

async function setFixedTownNpcEnabledPullRequest(
  input: {
    npcIdentifier: string;
    userReference: string;
    oppositePullRequestUrl?: string | null;
  },
  isEnabled: boolean,
  options: GitHubSubmissionOptions = {},
): Promise<GitHubNpcStateResult> {
  if (!isContributorReference(input.userReference)) {
    throw new AppError(400, 'invalid_user_reference', 'userReference is invalid.');
  }
  if (!/^[a-f0-9]{8}$/.test(input.npcIdentifier)) {
    throw new AppError(400, 'invalid_npc_identifier', 'The subscriber NPC identifier is invalid.');
  }

  const config = options.config || githubConfig();
  const octokit = options.octokit || new Octokit({
    auth: config.token,
    userAgent: 'subscriber-xml-studio/1.0.0',
  });
  const path = config.xmlPath;
  const action = isEnabled ? 'Enable' : 'Disable';
  const actionLower = action.toLowerCase();
  let branch = '';
  let branchCreated = false;

  try {
    await closeOpenPullRequest(octokit, config, input.oppositePullRequestUrl);
    const { data: baseRef } = await octokit.git.getRef({
      owner: config.owner,
      repo: config.repo,
      ref: `heads/${config.baseBranch}`,
    });
    branch = `${actionLower}-${input.userReference}-${baseRef.object.sha.slice(0, 8)}`;

    const { data: existingPulls } = await octokit.pulls.list({
      owner: config.owner,
      repo: config.repo,
      head: `${config.owner}:${branch}`,
      base: config.baseBranch,
      state: 'open',
      per_page: 1,
    });
    if (existingPulls[0]) {
      if (!existingPulls[0].auto_merge) {
        await enablePullRequestAutoMerge(octokit, config, existingPulls[0]);
      }
      return {
        pullRequestUrl: existingPulls[0].html_url,
        branch,
        path,
        alreadyInRequestedState: false,
      };
    }

    const baseRoster = await readXmlRoster(octokit, config, path, baseRef.object.sha);
    const npcId = `coop_fixed_npc_${input.npcIdentifier}`;
    const updateNpc = isEnabled ? enableFixedTownNpcXml : disableFixedTownNpcXml;
    const updatedBaseXml = updateNpc(baseRoster.content, npcId);
    if (updatedBaseXml === baseRoster.content) {
      return { pullRequestUrl: null, branch, path, alreadyInRequestedState: true };
    }

    let branchRoster = baseRoster;
    let updatedXml = updatedBaseXml;
    try {
      await octokit.git.createRef({
        owner: config.owner,
        repo: config.repo,
        ref: `refs/heads/${branch}`,
        sha: baseRef.object.sha,
      });
      branchCreated = true;
    } catch (error) {
      if ((error as { status?: number }).status !== 422) throw error;
      const { data: existingBranch } = await octokit.git.getRef({
        owner: config.owner,
        repo: config.repo,
        ref: `heads/${branch}`,
      });
      branchRoster = await readXmlRoster(octokit, config, path, existingBranch.object.sha);
      updatedXml = updateNpc(branchRoster.content, npcId);
    }

    if (updatedXml !== branchRoster.content) {
      await octokit.repos.createOrUpdateFileContents({
        owner: config.owner,
        repo: config.repo,
        path,
        branch,
        message: `${action} fixed-town NPC ${input.userReference}`,
        content: Buffer.from(updatedXml, 'utf8').toString('base64'),
        sha: branchRoster.sha,
      });
    }

    const { data: pullRequest } = await octokit.pulls.create({
      owner: config.owner,
      repo: config.repo,
      head: branch,
      base: config.baseBranch,
      title: `${action} fixed-town NPC ${input.userReference}`,
      body: isEnabled
        ? `Automated subscriber-reactivation update. This changes only ${npcId} to coop_enabled="true" in the fixed-town NPC roster. Auto-merge will merge this after the repository requirements pass.`
        : `Automated subscriber-expiry update. This changes only ${npcId} to coop_enabled="false" in the fixed-town NPC roster. Auto-merge will merge this after the repository requirements pass.`,
      maintainer_can_modify: true,
    });
    await enablePullRequestAutoMerge(octokit, config, pullRequest);
    return {
      pullRequestUrl: pullRequest.html_url,
      branch,
      path,
      alreadyInRequestedState: false,
    };
  } catch (error) {
    if (branchCreated && branch) await removeFailedBranch(octokit, config, branch);
    if (error instanceof AppError) throw error;
    throw new AppError(
      502,
      isEnabled ? 'github_enable_failed' : 'github_disable_failed',
      `GitHub could not create the NPC ${actionLower} pull request.`,
      {
        cause: error,
      },
    );
  }
}

export async function disableFixedTownNpcPullRequest(
  input: {
    npcIdentifier: string;
    userReference: string;
    enablePullRequestUrl?: string | null;
  },
  options: GitHubSubmissionOptions = {},
): Promise<GitHubDisableResult> {
  const result = await setFixedTownNpcEnabledPullRequest(
    {
      npcIdentifier: input.npcIdentifier,
      userReference: input.userReference,
      oppositePullRequestUrl: input.enablePullRequestUrl,
    },
    false,
    options,
  );
  const { alreadyInRequestedState, ...rest } = result;
  return { ...rest, alreadyDisabled: alreadyInRequestedState };
}

export async function enableFixedTownNpcPullRequest(
  input: {
    npcIdentifier: string;
    userReference: string;
    disablePullRequestUrl?: string | null;
  },
  options: GitHubSubmissionOptions = {},
): Promise<GitHubEnableResult> {
  const result = await setFixedTownNpcEnabledPullRequest(
    {
      npcIdentifier: input.npcIdentifier,
      userReference: input.userReference,
      oppositePullRequestUrl: input.disablePullRequestUrl,
    },
    true,
    options,
  );
  const { alreadyInRequestedState, ...rest } = result;
  return { ...rest, alreadyEnabled: alreadyInRequestedState };
}

async function setTemplateCharacterPullRequest(
  input: {
    characterIdentifier: string;
    userReference: string;
    oppositePullRequestUrl?: string | null;
  },
  characterKind: 'wanderer' | 'lord',
  isEnabled: boolean,
  options: GitHubSubmissionOptions = {},
): Promise<GitHubNpcStateResult> {
  if (!isContributorReference(input.userReference)) {
    throw new AppError(400, 'invalid_user_reference', 'userReference is invalid.');
  }
  const label = characterKind === 'wanderer' ? 'Wanderer' : 'Lord';
  if (!/^[a-f0-9]{8}$/.test(input.characterIdentifier)) {
    throw new AppError(
      400,
      characterKind === 'wanderer' ? 'invalid_wanderer_identifier' : 'invalid_lord_identifier',
      `The subscriber ${label} identifier is invalid.`,
    );
  }

  const config = options.config || githubConfig();
  const octokit = options.octokit || new Octokit({
    auth: config.token,
    userAgent: 'subscriber-xml-studio/1.0.0',
  });
  const path = characterKind === 'wanderer'
    ? config.wandererXmlPath || DEFAULT_WANDERER_XML_PATH
    : config.lordXmlPath || DEFAULT_LORD_XML_PATH;
  const action = isEnabled ? 'Enable' : 'Disable';
  const actionLower = action.toLowerCase();
  let branch = '';
  let branchCreated = false;

  try {
    await closeOpenPullRequest(octokit, config, input.oppositePullRequestUrl);
    const { data: baseRef } = await octokit.git.getRef({
      owner: config.owner,
      repo: config.repo,
      ref: `heads/${config.baseBranch}`,
    });
    branch = `${actionLower}-${characterKind}-${input.userReference}-${baseRef.object.sha.slice(0, 8)}`;

    const { data: existingPulls } = await octokit.pulls.list({
      owner: config.owner,
      repo: config.repo,
      head: `${config.owner}:${branch}`,
      base: config.baseBranch,
      state: 'open',
      per_page: 1,
    });
    if (existingPulls[0]) {
      if (!existingPulls[0].auto_merge) {
        await enablePullRequestAutoMerge(octokit, config, existingPulls[0]);
      }
      return {
        pullRequestUrl: existingPulls[0].html_url,
        branch,
        path,
        alreadyInRequestedState: false,
      };
    }

    const baseRoster = await readXmlRoster(octokit, config, path, baseRef.object.sha);
    const characterId = characterKind === 'wanderer'
      ? `coop_wanderer_${input.characterIdentifier}`
      : `coop_team_lord_${input.characterIdentifier}`;
    const updateCharacter = characterKind === 'wanderer'
      ? isEnabled ? enableWandererXml : disableWandererXml
      : isEnabled ? enableMinorFactionLordXml : disableMinorFactionLordXml;
    const updatedBaseXml = updateCharacter(baseRoster.content, characterId);
    if (updatedBaseXml === baseRoster.content) {
      return { pullRequestUrl: null, branch, path, alreadyInRequestedState: true };
    }

    let branchRoster = baseRoster;
    let updatedXml = updatedBaseXml;
    try {
      await octokit.git.createRef({
        owner: config.owner,
        repo: config.repo,
        ref: `refs/heads/${branch}`,
        sha: baseRef.object.sha,
      });
      branchCreated = true;
    } catch (error) {
      if ((error as { status?: number }).status !== 422) throw error;
      const { data: existingBranch } = await octokit.git.getRef({
        owner: config.owner,
        repo: config.repo,
        ref: `heads/${branch}`,
      });
      branchRoster = await readXmlRoster(octokit, config, path, existingBranch.object.sha);
      updatedXml = updateCharacter(branchRoster.content, characterId);
    }

    if (updatedXml !== branchRoster.content) {
      await octokit.repos.createOrUpdateFileContents({
        owner: config.owner,
        repo: config.repo,
        path,
        branch,
        message: `${action} ${label} ${input.userReference}`,
        content: Buffer.from(updatedXml, 'utf8').toString('base64'),
        sha: branchRoster.sha,
      });
    }

    const { data: pullRequest } = await octokit.pulls.create({
      owner: config.owner,
      repo: config.repo,
      head: branch,
      base: config.baseBranch,
      title: `${action} ${label} ${input.userReference}`,
      body: isEnabled
        ? `Automated subscriber-reactivation update. This changes only ${characterId} to is_template="true" in the ${label} roster. Auto-merge will merge this after the repository requirements pass.`
        : `Automated subscriber-expiry update. This changes only ${characterId} to is_template="false" in the ${label} roster. Auto-merge will merge this after the repository requirements pass.`,
      maintainer_can_modify: true,
    });
    await enablePullRequestAutoMerge(octokit, config, pullRequest);
    return {
      pullRequestUrl: pullRequest.html_url,
      branch,
      path,
      alreadyInRequestedState: false,
    };
  } catch (error) {
    if (branchCreated && branch) await removeFailedBranch(octokit, config, branch);
    if (error instanceof AppError) throw error;
    throw new AppError(
      502,
      `github_${characterKind}_${isEnabled ? 'enable' : 'disable'}_failed`,
      `GitHub could not create the ${label} ${actionLower} pull request.`,
      { cause: error },
    );
  }
}

export async function disableWandererPullRequest(
  input: {
    wandererIdentifier: string;
    userReference: string;
    enablePullRequestUrl?: string | null;
  },
  options: GitHubSubmissionOptions = {},
): Promise<GitHubDisableResult> {
  const result = await setTemplateCharacterPullRequest(
    {
      characterIdentifier: input.wandererIdentifier,
      userReference: input.userReference,
      oppositePullRequestUrl: input.enablePullRequestUrl,
    },
    'wanderer',
    false,
    options,
  );
  const { alreadyInRequestedState, ...rest } = result;
  return { ...rest, alreadyDisabled: alreadyInRequestedState };
}

export async function enableWandererPullRequest(
  input: {
    wandererIdentifier: string;
    userReference: string;
    disablePullRequestUrl?: string | null;
  },
  options: GitHubSubmissionOptions = {},
): Promise<GitHubEnableResult> {
  const result = await setTemplateCharacterPullRequest(
    {
      characterIdentifier: input.wandererIdentifier,
      userReference: input.userReference,
      oppositePullRequestUrl: input.disablePullRequestUrl,
    },
    'wanderer',
    true,
    options,
  );
  const { alreadyInRequestedState, ...rest } = result;
  return { ...rest, alreadyEnabled: alreadyInRequestedState };
}

export async function disableLordPullRequest(
  input: {
    lordIdentifier: string;
    userReference: string;
    enablePullRequestUrl?: string | null;
  },
  options: GitHubSubmissionOptions = {},
): Promise<GitHubDisableResult> {
  const result = await setTemplateCharacterPullRequest(
    {
      characterIdentifier: input.lordIdentifier,
      userReference: input.userReference,
      oppositePullRequestUrl: input.enablePullRequestUrl,
    },
    'lord',
    false,
    options,
  );
  const { alreadyInRequestedState, ...rest } = result;
  return { ...rest, alreadyDisabled: alreadyInRequestedState };
}

export async function enableLordPullRequest(
  input: {
    lordIdentifier: string;
    userReference: string;
    disablePullRequestUrl?: string | null;
  },
  options: GitHubSubmissionOptions = {},
): Promise<GitHubEnableResult> {
  const result = await setTemplateCharacterPullRequest(
    {
      characterIdentifier: input.lordIdentifier,
      userReference: input.userReference,
      oppositePullRequestUrl: input.disablePullRequestUrl,
    },
    'lord',
    true,
    options,
  );
  const { alreadyInRequestedState, ...rest } = result;
  return { ...rest, alreadyEnabled: alreadyInRequestedState };
}

export const githubInternals = { readXmlRoster };
export type { GitHubConfig };
