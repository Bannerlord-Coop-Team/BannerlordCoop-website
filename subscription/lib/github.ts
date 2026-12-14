import { Buffer } from 'node:buffer';
import { Octokit } from '@octokit/rest';
import {
  CHARACTER_ROSTERS,
  DEFAULT_ROSTER_PATHS,
  type CharacterSubmission,
  type RosterPaths,
} from './character-rosters';
import type { EditorTab } from './editor-tabs';
import { optionalEnv, requiredEnv } from './env';
import { AppError } from './errors';
import { isContributorReference } from './identity';
import { enableNpcCharacterAttribute } from './xml-roster';

interface GitHubConfig extends RosterPaths {
  token: string;
  owner: string;
  repo: string;
  baseBranch: string;
}

interface GitHubSubmissionOptions {
  config?: GitHubConfig;
  octokit?: Octokit;
  now?: () => number;
}

interface GitHub {
  config: GitHubConfig;
  octokit: Octokit;
}

/** A file to commit: its path, the blob SHA it replaces, and the new content. */
interface RosterFile {
  path: string;
  sha: string;
  message: string;
  content: string;
}

const PATH_VARIABLES = {
  xmlPath: 'GITHUB_XML_PATH',
  wandererXmlPath: 'GITHUB_WANDERER_XML_PATH',
  wandererStringsPath: 'GITHUB_WANDERER_STRINGS_PATH',
  lordXmlPath: 'GITHUB_LORD_XML_PATH',
  minorFactionsXmlPath: 'GITHUB_MINOR_FACTIONS_XML_PATH',
} as const satisfies Record<keyof typeof DEFAULT_ROSTER_PATHS, string>;

function githubConfig(): GitHubConfig {
  const paths = {} as RosterPaths;
  for (const [key, variable] of Object.entries(PATH_VARIABLES) as [keyof typeof PATH_VARIABLES, string][]) {
    const path = optionalEnv(variable, DEFAULT_ROSTER_PATHS[key]).replace(/^\/+|\/+$/g, '');
    if (!/^[A-Za-z0-9._/-]+$/.test(path) || path.includes('..') || !path.endsWith('.xml')) {
      throw new AppError(500, 'configuration_error', `${variable} is invalid`);
    }
    paths[key] = path;
  }
  const baseBranch = optionalEnv('GITHUB_BASE_BRANCH', 'development');
  if (!/^[A-Za-z0-9._/-]+$/.test(baseBranch) || baseBranch.includes('..')) {
    throw new AppError(500, 'configuration_error', 'GITHUB_BASE_BRANCH is invalid');
  }
  return {
    token: requiredEnv('GITHUB_PAT'),
    owner: requiredEnv('GITHUB_OWNER'),
    repo: requiredEnv('GITHUB_REPO'),
    baseBranch,
    ...paths,
  };
}

function github(options: GitHubSubmissionOptions): GitHub {
  const config = options.config || githubConfig();
  const octokit = options.octokit || new Octokit({ auth: config.token, userAgent: 'subscriber-xml-studio/1.0.0' });
  return { config, octokit };
}

function status(error: unknown): number | undefined {
  return (error as { status?: number }).status;
}

/** Runs a GitHub call and returns undefined when it fails with the expected status; any other failure is rethrown. */
async function ignoreStatus<T>(expected: number, call: () => Promise<T>): Promise<T | undefined> {
  try {
    return await call();
  } catch (error) {
    if (status(error) === expected) return undefined;
    throw error;
  }
}

async function baseBranchSha({ octokit, config }: GitHub): Promise<string> {
  const { data } = await octokit.git.getRef({ owner: config.owner, repo: config.repo, ref: `heads/${config.baseBranch}` });
  return data.object.sha;
}

/**
 * Reads a roster file at a commit. A missing path or one that is not a file is a configuration
 * fault, not a player mistake, so it is a logged 500.
 */
async function readXmlRoster({ octokit, config }: GitHub, path: string, ref: string): Promise<{ content: string; sha: string }> {
  let data: Awaited<ReturnType<Octokit['repos']['getContent']>>['data'];
  try {
    ({ data } = await octokit.repos.getContent({ owner: config.owner, repo: config.repo, path, ref }));
  } catch (error) {
    if (status(error) === 404) {
      throw new AppError(500, 'configuration_error', `GitHub could not find ${path}.`, { cause: error });
    }
    throw new AppError(502, 'github_read_failed', `GitHub could not read ${path}.`, { cause: error });
  }
  if (Array.isArray(data) || data.type !== 'file' || data.encoding !== 'base64' || typeof data.content !== 'string') {
    throw new AppError(500, 'configuration_error', `The GitHub path ${path} is not a file.`);
  }
  return { content: Buffer.from(data.content.replace(/\s/g, ''), 'base64').toString('utf8'), sha: data.sha };
}

/** Best-effort cleanup: a branch that is already gone is fine, and any other failure is only logged. */
async function removeFailedBranch({ octokit, config }: GitHub, branch: string): Promise<void> {
  await ignoreStatus(404, () => octokit.git.deleteRef({ owner: config.owner, repo: config.repo, ref: `heads/${branch}` }))
    .catch((error: unknown) => console.error(`Could not clean up failed GitHub branch ${branch}`, error));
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

/** Enables auto-merge, or closes the pull request when GitHub refuses, so nothing waits for a manual merge. */
async function enablePullRequestAutoMerge(
  { octokit, config }: GitHub,
  pullRequest: { node_id: string; number: number; head: { sha: string } },
): Promise<void> {
  try {
    await octokit.graphql(ENABLE_PULL_REQUEST_AUTO_MERGE, {
      pullRequestId: pullRequest.node_id,
      expectedHeadOid: pullRequest.head.sha,
      mergeMethod: 'MERGE',
    });
  } catch (error) {
    await octokit.pulls
      .update({ owner: config.owner, repo: config.repo, pull_number: pullRequest.number, state: 'closed' })
      .catch((closeError: unknown) => {
        console.error(`Could not close pull request #${pullRequest.number} after auto-merge failed`, closeError);
      });
    throw new AppError(502, 'github_auto_merge_failed', 'GitHub could not enable auto-merge for the new pull request.', {
      cause: error,
    });
  }
}

/** Commits each changed file to the branch, opens the pull request against the base branch and enables auto-merge. */
async function commitAndOpenPullRequest(
  client: GitHub,
  request: { branch: string; files: RosterFile[]; title: string; body: string },
): Promise<string> {
  const { octokit, config } = client;
  for (const file of request.files) {
    await octokit.repos.createOrUpdateFileContents({
      owner: config.owner,
      repo: config.repo,
      path: file.path,
      branch: request.branch,
      message: file.message,
      content: Buffer.from(file.content, 'utf8').toString('base64'),
      sha: file.sha,
    });
  }
  const { data: pullRequest } = await octokit.pulls.create({
    owner: config.owner,
    repo: config.repo,
    head: request.branch,
    base: config.baseBranch,
    title: request.title,
    body: request.body,
    maintainer_can_modify: true,
  });
  await enablePullRequestAutoMerge(client, pullRequest);
  return pullRequest.html_url;
}

/** Turns anything that is not already an AppError into a 502 naming what GitHub failed to do. */
function githubFailure(error: unknown, code: string, message: string): AppError {
  return error instanceof AppError ? error : new AppError(502, code, message, { cause: error });
}

function assertCharacterInput(userReference: string, characterIdentifier: string): void {
  if (!isContributorReference(userReference)) {
    throw new AppError(400, 'invalid_user_reference', 'userReference is invalid.');
  }
  if (!/^[a-f0-9]{8}$/.test(characterIdentifier)) {
    throw new AppError(400, 'invalid_character_identifier', 'The subscriber character identifier is invalid.');
  }
}

/**
 * Opens one auto-merging pull request that adds a submitted character: it reads every roster the
 * editor touches from the base branch, applies the editor's changes, and commits them to a new
 * branch. The branch is deleted again if anything after its creation fails.
 */
export async function submitCharacterPullRequest(
  editor: EditorTab,
  input: { submission: CharacterSubmission; userReference: string },
  options: GitHubSubmissionOptions = {},
): Promise<{ pullRequestUrl: string; branch: string; paths: string[] }> {
  const { submission, userReference } = input;
  assertCharacterInput(userReference, submission.characterIdentifier);
  const roster = CHARACTER_ROSTERS[editor];
  const client = github(options);
  const { octokit, config } = client;
  const branch = `${roster.submitBranchPrefix}-${userReference}-${(options.now || Date.now)()}`;
  const changes = roster.submissionChanges(config, submission, userReference);
  let branchCreated = false;

  try {
    const baseSha = await baseBranchSha(client);
    const files = await Promise.all(changes.map(async ({ path, message, update }) => {
      const current = await readXmlRoster(client, path, baseSha);
      return { path, message, sha: current.sha, content: update(current.content) };
    }));
    await octokit.git.createRef({ owner: config.owner, repo: config.repo, ref: `refs/heads/${branch}`, sha: baseSha });
    branchCreated = true;
    const pullRequestUrl = await commitAndOpenPullRequest(client, {
      branch,
      files,
      title: `${roster.submitTitle} ${userReference}`,
      body: roster.submitBody,
    });
    return { pullRequestUrl, branch, paths: changes.map(({ path }) => path) };
  } catch (error) {
    if (branchCreated) await removeFailedBranch(client, branch);
    throw githubFailure(error, 'github_submission_failed', `GitHub could not create the ${roster.label} pull request.`);
  }
}

function pullRequestNumber(pullRequestUrl: string | null | undefined, config: GitHubConfig): number | null {
  if (!pullRequestUrl || !URL.canParse(pullRequestUrl)) return null;
  const url = new URL(pullRequestUrl);
  const parts = url.pathname.split('/').filter(Boolean);
  const number = Number(parts[3]);
  const matches = url.hostname.toLowerCase() === 'github.com'
    && parts.length === 4
    && parts[0].toLowerCase() === config.owner.toLowerCase()
    && parts[1].toLowerCase() === config.repo.toLowerCase()
    && parts[2] === 'pull'
    && Number.isSafeInteger(number)
    && number > 0;
  return matches ? number : null;
}

async function closeOpenPullRequest({ octokit, config }: GitHub, pullRequestUrl: string | null | undefined): Promise<void> {
  const pullNumber = pullRequestNumber(pullRequestUrl, config);
  if (pullNumber === null) return;
  const pullRequest = await ignoreStatus(404, () => octokit.pulls.get({ owner: config.owner, repo: config.repo, pull_number: pullNumber }));
  if (pullRequest?.data.state !== 'open') return;
  await ignoreStatus(404, () => octokit.pulls.update({ owner: config.owner, repo: config.repo, pull_number: pullNumber, state: 'closed' }));
}

/** The open re-enable pull request an earlier attempt opened from this branch, if any. */
async function findOpenEnablePullRequest({ octokit, config }: GitHub, branch: string) {
  const { data: [pullRequest] } = await octokit.pulls.list({
    owner: config.owner,
    repo: config.repo,
    head: `${config.owner}:${branch}`,
    base: config.baseBranch,
    state: 'open',
    per_page: 1,
  });
  return pullRequest;
}

/**
 * Creates the re-enable branch at the base commit, or, when an earlier attempt already created it
 * (GitHub answers 422), continues from the roster on that branch. `created` says whether a failure
 * later on should delete the branch again.
 */
async function prepareEnableBranch(
  client: GitHub,
  branch: string,
  baseSha: string,
  path: string,
  base: { content: string; sha: string },
): Promise<{ current: { content: string; sha: string }; created: boolean }> {
  const { octokit, config } = client;
  const created = await ignoreStatus(422, () => octokit.git.createRef({ owner: config.owner, repo: config.repo, ref: `refs/heads/${branch}`, sha: baseSha }));
  if (created !== undefined) return { current: base, created: true };
  const { data: existingBranch } = await octokit.git.getRef({ owner: config.owner, repo: config.repo, ref: `heads/${branch}` });
  return { current: await readXmlRoster(client, path, existingBranch.object.sha), created: false };
}

/**
 * Re-enables a character the old lapse sync disabled. The branch name depends only on the member and
 * the base commit, so a retry reuses an open pull request or an existing branch instead of opening a
 * duplicate, and a character that is already enabled on the base branch needs no pull request at all.
 * An unmerged disable pull request is closed first.
 */
export async function enableCharacterPullRequest(
  editor: EditorTab,
  input: { characterIdentifier: string; userReference: string; disablePullRequestUrl?: string | null },
  options: GitHubSubmissionOptions = {},
): Promise<{ pullRequestUrl: string | null; branch: string; path: string; alreadyEnabled: boolean }> {
  assertCharacterInput(input.userReference, input.characterIdentifier);
  const roster = CHARACTER_ROSTERS[editor];
  const client = github(options);
  const path = roster.rosterPath(client.config);
  const characterId = `${roster.idPrefix}${input.characterIdentifier}`;
  const enable = (xml: string) => enableNpcCharacterAttribute(xml, characterId, roster.enabledAttributeName, `${roster.label} roster`);
  let branch = '';
  let branchCreated = false;

  try {
    await closeOpenPullRequest(client, input.disablePullRequestUrl);
    const baseSha = await baseBranchSha(client);
    branch = `${roster.enableBranchPrefix}-${input.userReference}-${baseSha.slice(0, 8)}`;

    const openPullRequest = await findOpenEnablePullRequest(client, branch);
    if (openPullRequest) {
      if (!openPullRequest.auto_merge) await enablePullRequestAutoMerge(client, openPullRequest);
      return { pullRequestUrl: openPullRequest.html_url, branch, path, alreadyEnabled: false };
    }

    const base = await readXmlRoster(client, path, baseSha);
    if (enable(base.content) === base.content) return { pullRequestUrl: null, branch, path, alreadyEnabled: true };

    const { current, created } = await prepareEnableBranch(client, branch, baseSha, path, base);
    branchCreated = created;
    const enabled = enable(current.content);
    // A leftover branch may already carry the change; then the PR opens without a new commit.
    const files = enabled === current.content
      ? []
      : [{ path, sha: current.sha, message: `${roster.enableTitle} ${input.userReference}`, content: enabled }];
    const pullRequestUrl = await commitAndOpenPullRequest(client, {
      branch,
      files,
      title: `${roster.enableTitle} ${input.userReference}`,
      body: `Automated subscriber-reactivation update. This changes only ${characterId} to ${roster.enabledAttributeName}="true" in ${path}. Auto-merge will merge this after the repository requirements pass.`,
    });
    return { pullRequestUrl, branch, path, alreadyEnabled: false };
  } catch (error) {
    if (branchCreated) await removeFailedBranch(client, branch);
    throw githubFailure(error, 'github_enable_failed', `GitHub could not create the ${roster.label} enable pull request.`);
  }
}

export type { GitHubConfig };
