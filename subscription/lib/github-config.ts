import { DEFAULT_ROSTER_PATHS, type RosterPaths } from './character-rosters';
import { optionalEnv, requiredEnv, type EnvSource } from './env';
import { AppError } from './errors';

/** The GitHub settings: the token, the target repository and base branch, and the roster paths. */
export interface GitHubConfig extends RosterPaths {
  token: string;
  owner: string;
  repo: string;
  baseBranch: string;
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

/**
 * The number from a `https://github.com/<owner>/<repo>/pull/<n>` URL of the configured repository, or null
 * for anything else, so a stored URL can never make us close a pull request in another repository.
 */
export function pullRequestNumber(pullRequestUrl: string | null | undefined, config: GitHubConfig): number | null {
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
