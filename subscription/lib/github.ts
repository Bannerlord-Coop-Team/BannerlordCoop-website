import { Buffer } from 'node:buffer';
import { Octokit } from '@octokit/rest';
import {
  CHARACTER_ROSTERS,
  DEFAULT_ROSTER_PATHS,
  type CharacterRoster,
  type CharacterSubmission,
  type RosterPaths,
} from './character-rosters';
import type { EditorTab } from './editor-tabs';
import { optionalEnv, requiredEnv, type EnvSource } from './env';
import { AppError } from './errors';
import { assertCharacterInput } from './identity';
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

/**
 * Reads the GitHub settings from `env` (process.env in production). GITHUB_PAT, GITHUB_OWNER and GITHUB_REPO
 * are required; roster paths and the base branch fall back to defaults. A path that is not a plain relative
 * `.xml` path, or a branch name with `..` or other characters, throws a 500 configuration_error, so the roster
 * paths a PR touches stay server-controlled.
 */
export function githubConfigFrom(env: EnvSource): GitHubConfig {
  const paths = {} as RosterPaths;
  for (const [key, variable] of Object.entries(PATH_VARIABLES) as [keyof typeof PATH_VARIABLES, string][]) {
    const path = optionalEnv(variable, DEFAULT_ROSTER_PATHS[key], env).replace(/^\/+|\/+$/g, '');
    if (!/^[A-Za-z0-9._/-]+$/.test(path) || path.includes('..') || !path.endsWith('.xml')) {
      throw new AppError(500, 'configuration_error', `${variable} is invalid`);
    }
    paths[key] = path;
  }
  const baseBranch = optionalEnv('GITHUB_BASE_BRANCH', 'development', env);
  if (!/^[A-Za-z0-9._/-]+$/.test(baseBranch) || baseBranch.includes('..')) {
    throw new AppError(500, 'configuration_error', 'GITHUB_BASE_BRANCH is invalid');
  }
  return {
    token: requiredEnv('GITHUB_PAT', 1, env),
    owner: requiredEnv('GITHUB_OWNER', 1, env),
    repo: requiredEnv('GITHUB_REPO', 1, env),
    baseBranch,
    ...paths,
  };
}

/** The config and Octokit client to use: the injected ones when given (as tests do), otherwise built from the environment. */
function github(options: GitHubSubmissionOptions): GitHub {
  const config = options.config || githubConfigFrom(process.env);
  const octokit = options.octokit || new Octokit({ auth: config.token, userAgent: 'bannerlordcoop-subscription/1.0.0' });
  return { config, octokit };
}

/** The HTTP status Octokit attached to a failed request, or undefined when the error has none. */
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

/** The commit SHA the configured base branch points at; GitHub errors propagate unchanged. */
async function baseBranchSha({ octokit, config }: GitHub): Promise<string> {
  const { data } = await octokit.git.getRef({ owner: config.owner, repo: config.repo, ref: `heads/${config.baseBranch}` });
  return data.object.sha;
}

/**
 * Reads a roster file at a commit. A missing path or one that is not a file is a configuration
 * fault, not a player mistake, so it is a logged 500; any other GitHub error propagates for the
 * caller's catch to report.
 */
async function readXmlRoster({ octokit, config }: GitHub, path: string, ref: string): Promise<{ content: string; sha: string }> {
  let data: Awaited<ReturnType<Octokit['repos']['getContent']>>['data'];
  try {
    ({ data } = await octokit.repos.getContent({ owner: config.owner, repo: config.repo, path, ref }));
  } catch (error) {
    if (status(error) === 404) {
      throw new AppError(500, 'configuration_error', `GitHub could not find ${path}.`, { cause: error });
    }
    throw error;
  }
  if (Array.isArray(data) || data.type !== 'file' || data.encoding !== 'base64' || typeof data.content !== 'string') {
    throw new AppError(500, 'configuration_error', `The GitHub path ${path} is not a file.`);
  }
  return { content: Buffer.from(data.content.replace(/\s/g, ''), 'base64').toString('utf8'), sha: data.sha };
}

/** What a failed submission or re-enable has created on GitHub so far, so one catch can undo it. */
interface OpenedOnGitHub {
  branch: string;
  branchCreated: boolean;
  pullRequestNumber: number | null;
}

/**
 * Best-effort rollback of a failed attempt: closes the pull request it opened, then deletes the branch
 * it created. Anything already gone is fine, and any other failure is only logged, so the caller can
 * still report the original error.
 */
async function rollBackFailedAttempt({ octokit, config }: GitHub, opened: OpenedOnGitHub): Promise<void> {
  const { branch, branchCreated, pullRequestNumber } = opened;
  if (pullRequestNumber !== null) {
    await ignoreStatus(404, () => octokit.pulls.update({ owner: config.owner, repo: config.repo, pull_number: pullRequestNumber, state: 'closed' }))
      .catch((error: unknown) => console.error(`Could not close failed pull request #${pullRequestNumber}`, error));
  }
  if (branchCreated) {
    await ignoreStatus(404, () => octokit.git.deleteRef({ owner: config.owner, repo: config.repo, ref: `heads/${branch}` }))
      .catch((error: unknown) => console.error(`Could not clean up failed GitHub branch ${branch}`, error));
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

interface OpenedPullRequest {
  node_id: string;
  number: number;
  html_url: string;
  head: { sha: string };
}

/**
 * Enables auto-merge so nothing waits for a manual merge. A refusal becomes github_auto_merge_failed;
 * the caller's rollback then closes the pull request.
 */
async function enablePullRequestAutoMerge({ octokit }: GitHub, pullRequest: OpenedPullRequest): Promise<void> {
  try {
    await octokit.graphql(ENABLE_PULL_REQUEST_AUTO_MERGE, {
      pullRequestId: pullRequest.node_id,
      expectedHeadOid: pullRequest.head.sha,
      mergeMethod: 'MERGE',
    });
  } catch (error) {
    throw new AppError(502, 'github_auto_merge_failed', 'GitHub could not enable auto-merge for the new pull request.', {
      cause: error,
    });
  }
}

/** Commits each changed file to the branch and opens the pull request against the base branch. */
async function commitAndOpenPullRequest(
  { octokit, config }: GitHub,
  request: { branch: string; files: RosterFile[]; title: string; body: string },
): Promise<OpenedPullRequest> {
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
  return pullRequest;
}

/** Turns anything that is not already an AppError into a 502 naming what GitHub failed to do. */
function githubFailure(error: unknown, code: string, message: string): AppError {
  return error instanceof AppError ? error : new AppError(502, code, message, { cause: error });
}

/**
 * Opens one auto-merging pull request that adds a submitted character: it reads every roster the
 * editor touches from the base branch, applies the editor's changes, and commits them to a new
 * branch. If anything after the branch is created fails, it closes the pull request it opened and
 * deletes the branch it created.
 */
export async function submitCharacterPullRequest<E extends EditorTab>(
  editor: E,
  input: { submission: CharacterSubmission<E>; userReference: string },
  options: GitHubSubmissionOptions = {},
): Promise<{ pullRequestUrl: string; branch: string; paths: string[] }> {
  const { submission, userReference } = input;
  assertCharacterInput(userReference, submission.characterIdentifier);
  const roster: CharacterRoster<E> = CHARACTER_ROSTERS[editor];
  const client = github(options);
  const { octokit, config } = client;
  const branch = `${roster.submitBranchPrefix}-${userReference}-${(options.now || Date.now)()}`;
  const changes = roster.submissionChanges(config, submission, userReference);
  const opened: OpenedOnGitHub = { branch, branchCreated: false, pullRequestNumber: null };

  try {
    const baseSha = await baseBranchSha(client);
    const files = await Promise.all(changes.map(async ({ path, message, update }) => {
      const current = await readXmlRoster(client, path, baseSha);
      return { path, message, sha: current.sha, content: update(current.content) };
    }));
    await octokit.git.createRef({ owner: config.owner, repo: config.repo, ref: `refs/heads/${branch}`, sha: baseSha });
    opened.branchCreated = true;
    const pullRequest = await commitAndOpenPullRequest(client, {
      branch,
      files,
      title: `${roster.submitTitle} ${userReference}`,
      body: roster.submitBody,
    });
    opened.pullRequestNumber = pullRequest.number;
    await enablePullRequestAutoMerge(client, pullRequest);
    return { pullRequestUrl: pullRequest.html_url, branch, paths: changes.map(({ path }) => path) };
  } catch (error) {
    await rollBackFailedAttempt(client, opened);
    throw githubFailure(error, 'github_submission_failed', `GitHub could not create the ${roster.label} pull request.`);
  }
}

/**
 * The number from a `https://github.com/<owner>/<repo>/pull/<n>` URL of the configured repository, or null
 * for anything else, so a stored URL can never make us close a pull request in another repository.
 */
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

/**
 * Closes the pull request at `pullRequestUrl` if it is still open. Does nothing for a missing or foreign URL,
 * or a pull request that is gone (404), merged or already closed; other GitHub errors propagate.
 */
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
  const opened: OpenedOnGitHub = { branch: '', branchCreated: false, pullRequestNumber: null };

  try {
    await closeOpenPullRequest(client, input.disablePullRequestUrl);
    const baseSha = await baseBranchSha(client);
    opened.branch = `${roster.enableBranchPrefix}-${input.userReference}-${baseSha.slice(0, 8)}`;
    const { branch } = opened;

    const openPullRequest = await findOpenEnablePullRequest(client, branch);
    if (openPullRequest) {
      // An open PR that cannot auto-merge is closed by the rollback, as a new one would be.
      opened.pullRequestNumber = openPullRequest.number;
      if (!openPullRequest.auto_merge) await enablePullRequestAutoMerge(client, openPullRequest);
      return { pullRequestUrl: openPullRequest.html_url, branch, path, alreadyEnabled: false };
    }

    const base = await readXmlRoster(client, path, baseSha);
    if (enable(base.content) === base.content) return { pullRequestUrl: null, branch, path, alreadyEnabled: true };

    const { current, created } = await prepareEnableBranch(client, branch, baseSha, path, base);
    opened.branchCreated = created;
    const enabled = enable(current.content);
    // A leftover branch may already carry the change; then the PR opens without a new commit.
    const files = enabled === current.content
      ? []
      : [{ path, sha: current.sha, message: `${roster.enableTitle} ${input.userReference}`, content: enabled }];
    const pullRequest = await commitAndOpenPullRequest(client, {
      branch,
      files,
      title: `${roster.enableTitle} ${input.userReference}`,
      body: `Automated subscriber-reactivation update. This changes only ${characterId} to ${roster.enabledAttributeName}="true" in ${path}. Auto-merge will merge this after the repository requirements pass.`,
    });
    opened.pullRequestNumber = pullRequest.number;
    await enablePullRequestAutoMerge(client, pullRequest);
    return { pullRequestUrl: pullRequest.html_url, branch, path, alreadyEnabled: false };
  } catch (error) {
    await rollBackFailedAttempt(client, opened);
    throw githubFailure(error, 'github_enable_failed', `GitHub could not create the ${roster.label} enable pull request.`);
  }
}

export type { GitHubConfig };
