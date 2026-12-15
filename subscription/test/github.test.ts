import { Buffer } from 'node:buffer';
import type { Octokit } from '@octokit/rest';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ROSTER_PATHS } from '../lib/character-rosters';
import { enableCharacterPullRequest, submitCharacterPullRequest } from '../lib/github';
import { githubConfigFrom, pullRequestNumber, type GitHubConfig } from '../lib/github-config';

const CONFIG: GitHubConfig = {
  token: 'token',
  owner: 'owner',
  repo: 'repo',
  baseBranch: 'development',
  ...DEFAULT_ROSTER_PATHS,
};
const ROSTER = `<?xml version="1.0" encoding="utf-8"?>
<NPCCharacters>
  <!-- Existing roster content stays in place. -->
  <NPCCharacter id="coop_fixed_npc_existing" />
</NPCCharacters>
`;
const CONTRIBUTION = `<NPCCharacter
  id="coop_fixed_npc_4a76db7c"
  name="{=!}New member" />
`;
const WANDERER_ROSTER = `<NPCCharacters>
  <NPCCharacter id="coop_wanderer_existing" is_template="true" />
</NPCCharacters>`;
const WANDERER_STRINGS = `<strings>
  <string id="prebackstory.coop_wanderer_existing" text="{=!}Existing" />
</strings>`;
const WANDERER_CONTRIBUTION = `<NPCCharacter
  id="coop_wanderer_4a76db7c"
  is_template="true" />`;
const WANDERER_STRING_CONTRIBUTION = `<strings>
  <string id="prebackstory.coop_wanderer_4a76db7c" text="{=!}Opening" />
</strings>`;
const npcSubmission = { xmlContent: CONTRIBUTION, characterIdentifier: '4a76db7c' };
const LORD_ROSTER = `<NPCCharacters>
  <NPCCharacter id="coop_team_lord_existing" is_template="true" />
</NPCCharacters>`;
const MINOR_FACTIONS = `<Factions>
  <Faction id="coop_team">
    <minor_faction_character_templates>
      <template id="NPCCharacter.coop_team_lord_existing" />
    </minor_faction_character_templates>
  </Faction>
</Factions>`;
const LORD_CONTRIBUTION = `<NPCCharacter
  id="coop_team_lord_4a76db7c"
  is_template="true" />`;

function octokitMock(roster = ROSTER) {
  return {
    graphql: vi.fn().mockResolvedValue({
      enablePullRequestAutoMerge: { pullRequest: { id: 'PR_node_id' } },
    }),
    git: {
      getRef: vi.fn().mockResolvedValue({ data: { object: { sha: 'base-sha' } } }),
      createRef: vi.fn().mockResolvedValue({}),
      deleteRef: vi.fn().mockResolvedValue({}),
    },
    repos: {
      getContent: vi.fn().mockResolvedValue({
        data: {
          type: 'file',
          sha: 'existing-file-sha',
          encoding: 'base64',
          content: Buffer.from(roster, 'utf8').toString('base64'),
        },
      }),
      createOrUpdateFileContents: vi.fn().mockResolvedValue({}),
    },
    pulls: {
      get: vi.fn().mockResolvedValue({ data: { state: 'closed' } }),
      update: vi.fn().mockResolvedValue({}),
      list: vi.fn().mockResolvedValue({ data: [] }),
      create: vi.fn().mockResolvedValue({
        data: {
          html_url: 'https://github.test/pull/1',
          node_id: 'PR_node_id',
          number: 1,
          head: { sha: 'pull-request-head-sha' },
        },
      }),
    },
  };
}

describe('GitHub pull request submission', () => {
  it('merges the NPC into the shared roster and opens a development PR', async () => {
    const octokit = octokitMock();
    const result = await submitCharacterPullRequest(
      'npc',
      { submission: npcSubmission, userReference: 'patreon-0123456789abcdef' },
      { config: CONFIG, octokit: octokit as unknown as Octokit, now: () => 123_456 },
    );

    expect(octokit.repos.getContent).toHaveBeenCalledWith(expect.objectContaining({
      path: 'deploy/ModuleData/coop_fixed_town_npcs.xml',
      ref: 'base-sha',
    }));
    expect(octokit.git.createRef).toHaveBeenCalledWith(expect.objectContaining({
      ref: 'refs/heads/update-patreon-0123456789abcdef-123456',
      sha: 'base-sha',
    }));
    expect(octokit.repos.createOrUpdateFileContents).toHaveBeenCalledWith(expect.objectContaining({
      path: 'deploy/ModuleData/coop_fixed_town_npcs.xml',
      sha: 'existing-file-sha',
      branch: 'update-patreon-0123456789abcdef-123456',
    }));
    const commit = octokit.repos.createOrUpdateFileContents.mock.calls[0][0];
    const merged = Buffer.from(commit.content, 'base64').toString('utf8');
    expect(merged).toContain('id="coop_fixed_npc_existing"');
    expect(merged).toContain('id="coop_fixed_npc_4a76db7c"');
    expect(merged.indexOf('coop_fixed_npc_4a76db7c')).toBeLessThan(merged.indexOf('</NPCCharacters>'));
    expect(octokit.pulls.create).toHaveBeenCalledWith(expect.objectContaining({ base: 'development' }));
    expect(octokit.graphql).toHaveBeenCalledWith(
      expect.stringContaining('enablePullRequestAutoMerge'),
      {
        pullRequestId: 'PR_node_id',
        expectedHeadOid: 'pull-request-head-sha',
        mergeMethod: 'MERGE',
      },
    );
    expect(result).toEqual(expect.objectContaining({
      pullRequestUrl: 'https://github.test/pull/1',
      paths: ['deploy/ModuleData/coop_fixed_town_npcs.xml'],
    }));
  });

  it('reports a missing roster as a logged configuration fault, before creating a branch', async () => {
    const octokit = octokitMock();
    octokit.repos.getContent.mockRejectedValueOnce({ status: 404 });

    await expect(
      submitCharacterPullRequest(
        'npc',
        { submission: npcSubmission, userReference: 'patreon-0123456789abcdef' },
        { config: CONFIG, octokit: octokit as unknown as Octokit, now: () => 1 },
      ),
    ).rejects.toMatchObject({ status: 500, code: 'configuration_error' });
    expect(octokit.git.createRef).not.toHaveBeenCalled();
  });

  it('removes its new branch if pull request creation fails', async () => {
    const octokit = octokitMock();
    octokit.pulls.create.mockRejectedValueOnce(new Error('GitHub unavailable'));
    await expect(
      submitCharacterPullRequest(
        'npc',
        { submission: npcSubmission, userReference: 'patreon-0123456789abcdef' },
        { config: CONFIG, octokit: octokit as unknown as Octokit, now: () => 1 },
      ),
    ).rejects.toThrow(/GitHub/i);
    expect(octokit.git.deleteRef).toHaveBeenCalledWith(expect.objectContaining({
      ref: 'heads/update-patreon-0123456789abcdef-1',
    }));
  });

  it('closes the PR and removes its branch if auto-merge cannot be enabled', async () => {
    const octokit = octokitMock();
    octokit.graphql.mockRejectedValueOnce(new Error('Auto-merge is disabled'));

    await expect(
      submitCharacterPullRequest(
        'npc',
        { submission: npcSubmission, userReference: 'patreon-0123456789abcdef' },
        { config: CONFIG, octokit: octokit as unknown as Octokit, now: () => 2 },
      ),
    ).rejects.toMatchObject({ code: 'github_submission_failed' });
    expect(octokit.pulls.update).toHaveBeenCalledWith(expect.objectContaining({
      pull_number: 1,
      state: 'closed',
    }));
    expect(octokit.git.deleteRef).toHaveBeenCalledWith(expect.objectContaining({
      ref: 'heads/update-patreon-0123456789abcdef-2',
    }));
  });

  it('still reports the auto-merge failure when closing the PR and deleting the branch both fail', async () => {
    const octokit = octokitMock();
    octokit.graphql.mockRejectedValueOnce(new Error('Auto-merge is disabled'));
    octokit.pulls.update.mockRejectedValueOnce(new Error('GitHub unavailable'));
    octokit.git.deleteRef.mockRejectedValueOnce(new Error('GitHub unavailable'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await expect(
        submitCharacterPullRequest(
          'npc',
          { submission: npcSubmission, userReference: 'patreon-0123456789abcdef' },
          { config: CONFIG, octokit: octokit as unknown as Octokit, now: () => 3 },
        ),
      ).rejects.toMatchObject({ code: 'github_submission_failed' });
      expect(octokit.pulls.update).toHaveBeenCalledWith(expect.objectContaining({ pull_number: 1, state: 'closed' }));
      expect(octokit.git.deleteRef).toHaveBeenCalledWith(expect.objectContaining({
        ref: 'heads/update-patreon-0123456789abcdef-3',
      }));
      expect(consoleError).toHaveBeenCalledTimes(2);
    } finally {
      consoleError.mockRestore();
    }
  });

  it('updates the Wanderer roster and strings together on one development PR', async () => {
    const octokit = octokitMock();
    octokit.repos.getContent
      .mockResolvedValueOnce({
        data: {
          type: 'file',
          sha: 'wanderer-sha',
          encoding: 'base64',
          content: Buffer.from(WANDERER_ROSTER, 'utf8').toString('base64'),
        },
      })
      .mockResolvedValueOnce({
        data: {
          type: 'file',
          sha: 'strings-sha',
          encoding: 'base64',
          content: Buffer.from(WANDERER_STRINGS, 'utf8').toString('base64'),
        },
      });

    const result = await submitCharacterPullRequest(
      'wanderer',
      {
        submission: { xmlContent: WANDERER_CONTRIBUTION, stringsContent: WANDERER_STRING_CONTRIBUTION, characterIdentifier: '4a76db7c' },
        userReference: 'patreon-0123456789abcdef',
      },
      { config: CONFIG, octokit: octokit as unknown as Octokit, now: () => 123_456 },
    );

    expect(octokit.repos.getContent).toHaveBeenNthCalledWith(1, expect.objectContaining({
      path: 'deploy/ModuleData/coop_wanderers.xml',
    }));
    expect(octokit.repos.getContent).toHaveBeenNthCalledWith(2, expect.objectContaining({
      path: 'deploy/ModuleData/coop_wanderer_strings.xml',
    }));
    expect(octokit.repos.createOrUpdateFileContents).toHaveBeenCalledTimes(2);
    const paths = octokit.repos.createOrUpdateFileContents.mock.calls.map(([commit]) => commit.path);
    expect(paths).toEqual([
      'deploy/ModuleData/coop_wanderers.xml',
      'deploy/ModuleData/coop_wanderer_strings.xml',
    ]);
    expect(octokit.pulls.create).toHaveBeenCalledWith(expect.objectContaining({
      base: 'development',
      head: 'wanderer-patreon-0123456789abcdef-123456',
    }));
    expect(octokit.graphql).toHaveBeenCalledOnce();
    expect(result.paths).toEqual(paths);
  });

  it('updates the Lord roster and Coop Team faction together on one development PR', async () => {
    const octokit = octokitMock();
    octokit.repos.getContent
      .mockResolvedValueOnce({
        data: {
          type: 'file',
          sha: 'lord-sha',
          encoding: 'base64',
          content: Buffer.from(LORD_ROSTER, 'utf8').toString('base64'),
        },
      })
      .mockResolvedValueOnce({
        data: {
          type: 'file',
          sha: 'faction-sha',
          encoding: 'base64',
          content: Buffer.from(MINOR_FACTIONS, 'utf8').toString('base64'),
        },
      });

    const result = await submitCharacterPullRequest(
      'lord',
      {
        submission: { xmlContent: LORD_CONTRIBUTION, characterIdentifier: '4a76db7c' },
        userReference: 'patreon-0123456789abcdef',
      },
      { config: CONFIG, octokit: octokit as unknown as Octokit, now: () => 123_456 },
    );

    expect(octokit.repos.createOrUpdateFileContents).toHaveBeenCalledTimes(2);
    const commits = octokit.repos.createOrUpdateFileContents.mock.calls.map(([commit]) => commit);
    expect(commits.map(({ path }) => path)).toEqual([
      'deploy/ModuleData/coop_minor_faction_lords.xml',
      'deploy/ModuleData/coop_minor_factions.xml',
    ]);
    expect(Buffer.from(commits[0].content, 'base64').toString('utf8'))
      .toContain('id="coop_team_lord_4a76db7c"');
    expect(Buffer.from(commits[1].content, 'base64').toString('utf8'))
      .toContain('id="NPCCharacter.coop_team_lord_4a76db7c"');
    expect(octokit.pulls.create).toHaveBeenCalledWith(expect.objectContaining({
      base: 'development',
      head: 'lord-patreon-0123456789abcdef-123456',
    }));
    expect(octokit.graphql).toHaveBeenCalledOnce();
    expect(result.paths).toEqual(commits.map(({ path }) => path));
  });

  it.each([
    ['npc', 'coop_fixed_npc_4a76db7c', 'coop_enabled', CONFIG.xmlPath, 'enable', 'Enable fixed-town NPC'],
    ['wanderer', 'coop_wanderer_4a76db7c', 'is_template', CONFIG.wandererXmlPath, 'enable-wanderer', 'Enable Wanderer'],
    ['lord', 'coop_team_lord_4a76db7c', 'is_template', CONFIG.lordXmlPath, 'enable-lord', 'Enable Lord'],
  ] as const)('opens an auto-merging PR that re-enables a disabled %s', async (editor, characterId, attribute, path, branchPrefix, title) => {
    const octokit = octokitMock(`<NPCCharacters>
  <NPCCharacter id="${characterId}" ${attribute}="false" />
</NPCCharacters>`);

    const result = await enableCharacterPullRequest(
      editor,
      { characterIdentifier: '4a76db7c', userReference: 'patreon-0123456789abcdef' },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    );

    const branch = `${branchPrefix}-patreon-0123456789abcdef-base-sha`;
    expect(octokit.git.createRef).toHaveBeenCalledWith(expect.objectContaining({ ref: `refs/heads/${branch}`, sha: 'base-sha' }));
    const commit = octokit.repos.createOrUpdateFileContents.mock.calls[0][0];
    expect(commit.path).toBe(path);
    expect(Buffer.from(commit.content, 'base64').toString('utf8')).toContain(`id="${characterId}" ${attribute}="true"`);
    expect(octokit.pulls.create).toHaveBeenCalledWith(expect.objectContaining({
      base: 'development',
      head: branch,
      title: `${title} patreon-0123456789abcdef`,
    }));
    expect(octokit.graphql).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ pullRequestUrl: 'https://github.test/pull/1', alreadyEnabled: false });
  });

  it('closes an unmerged disable PR when the reactivated NPC is still enabled', async () => {
    const roster = `<NPCCharacters>
  <NPCCharacter id="coop_fixed_npc_4a76db7c" coop_enabled="true" />
</NPCCharacters>`;
    const octokit = octokitMock(roster);
    octokit.pulls.get.mockResolvedValueOnce({ data: { state: 'open' } });

    const result = await enableCharacterPullRequest(
      'npc',
      {
        characterIdentifier: '4a76db7c',
        userReference: 'patreon-0123456789abcdef',
        disablePullRequestUrl: 'https://github.com/owner/repo/pull/42',
      },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    );

    expect(octokit.pulls.update).toHaveBeenCalledWith({
      owner: 'owner',
      repo: 'repo',
      pull_number: 42,
      state: 'closed',
    });
    expect(result).toMatchObject({ pullRequestUrl: null, alreadyEnabled: true });
    expect(octokit.git.createRef).not.toHaveBeenCalled();
    expect(octokit.pulls.create).not.toHaveBeenCalled();
  });

  it('never touches a stored disable PR URL in another repository', async () => {
    const octokit = octokitMock(`<NPCCharacters>
  <NPCCharacter id="coop_fixed_npc_4a76db7c" coop_enabled="true" />
</NPCCharacters>`);

    await enableCharacterPullRequest(
      'npc',
      {
        characterIdentifier: '4a76db7c',
        userReference: 'patreon-0123456789abcdef',
        disablePullRequestUrl: 'https://github.com/other/repo/pull/42',
      },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    );

    expect(octokit.pulls.get).not.toHaveBeenCalled();
    expect(octokit.pulls.update).not.toHaveBeenCalled();
  });

  it('reuses the open enable PR on retry and turns its auto-merge back on', async () => {
    const octokit = octokitMock(`<NPCCharacters>
  <NPCCharacter id="coop_fixed_npc_4a76db7c" coop_enabled="false" />
</NPCCharacters>`);
    octokit.pulls.list.mockResolvedValueOnce({
      data: [{ html_url: 'https://github.test/pull/7', node_id: 'PR_open', number: 7, head: { sha: 'open-head' }, auto_merge: null }],
    });

    const result = await enableCharacterPullRequest(
      'npc',
      { characterIdentifier: '4a76db7c', userReference: 'patreon-0123456789abcdef' },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    );

    expect(octokit.pulls.list).toHaveBeenCalledWith(expect.objectContaining({
      head: 'owner:enable-patreon-0123456789abcdef-base-sha',
      state: 'open',
    }));
    expect(octokit.graphql).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ pullRequestId: 'PR_open' }));
    expect(octokit.git.createRef).not.toHaveBeenCalled();
    expect(octokit.pulls.create).not.toHaveBeenCalled();
    expect(result).toMatchObject({ pullRequestUrl: 'https://github.test/pull/7', alreadyEnabled: false });
  });

  it('closes a reused enable PR whose auto-merge fails, but keeps the branch an earlier attempt created', async () => {
    const octokit = octokitMock();
    octokit.pulls.list.mockResolvedValueOnce({
      data: [{ html_url: 'https://github.test/pull/7', node_id: 'PR_open', number: 7, head: { sha: 'open-head' }, auto_merge: null }],
    });
    octokit.graphql.mockRejectedValueOnce(new Error('Auto-merge is disabled'));

    await expect(enableCharacterPullRequest(
      'npc',
      { characterIdentifier: '4a76db7c', userReference: 'patreon-0123456789abcdef' },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    )).rejects.toMatchObject({ code: 'github_enable_failed' });

    expect(octokit.pulls.update).toHaveBeenCalledWith(expect.objectContaining({ pull_number: 7, state: 'closed' }));
    expect(octokit.git.deleteRef).not.toHaveBeenCalled();
  });

  it('leaves an open enable PR that already auto-merges alone', async () => {
    const octokit = octokitMock();
    octokit.pulls.list.mockResolvedValueOnce({
      data: [{ html_url: 'https://github.test/pull/7', node_id: 'PR_open', number: 7, head: { sha: 'open-head' }, auto_merge: { merge_method: 'merge' } }],
    });

    await enableCharacterPullRequest(
      'npc',
      { characterIdentifier: '4a76db7c', userReference: 'patreon-0123456789abcdef' },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    );

    expect(octokit.graphql).not.toHaveBeenCalled();
  });

  it('continues an enable branch left by an earlier attempt', async () => {
    const disabled = `<NPCCharacters>
  <NPCCharacter id="coop_fixed_npc_4a76db7c" coop_enabled="false" />
</NPCCharacters>`;
    const octokit = octokitMock(disabled);
    octokit.git.createRef.mockRejectedValueOnce(Object.assign(new Error('Reference already exists'), { status: 422 }));
    octokit.git.getRef
      .mockResolvedValueOnce({ data: { object: { sha: 'base-sha' } } })
      .mockResolvedValueOnce({ data: { object: { sha: 'leftover-sha' } } });

    const result = await enableCharacterPullRequest(
      'npc',
      { characterIdentifier: '4a76db7c', userReference: 'patreon-0123456789abcdef' },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    );

    expect(octokit.git.getRef).toHaveBeenLastCalledWith(expect.objectContaining({ ref: 'heads/enable-patreon-0123456789abcdef-base-sha' }));
    expect(octokit.repos.getContent).toHaveBeenLastCalledWith(expect.objectContaining({ ref: 'leftover-sha' }));
    expect(octokit.repos.createOrUpdateFileContents).toHaveBeenCalledWith(expect.objectContaining({
      branch: 'enable-patreon-0123456789abcdef-base-sha',
    }));
    expect(octokit.git.deleteRef).not.toHaveBeenCalled();
    expect(result.pullRequestUrl).toBe('https://github.test/pull/1');
  });

  it('opens the PR without a new commit when the leftover branch already enables the character', async () => {
    const octokit = octokitMock();
    const disabledBase = Buffer.from(`<NPCCharacters>
  <NPCCharacter id="coop_fixed_npc_4a76db7c" coop_enabled="false" />
</NPCCharacters>`).toString('base64');
    const enabledBranch = Buffer.from(`<NPCCharacters>
  <NPCCharacter id="coop_fixed_npc_4a76db7c" coop_enabled="true" />
</NPCCharacters>`).toString('base64');
    octokit.repos.getContent
      .mockResolvedValueOnce({ data: { type: 'file', sha: 'base-file', encoding: 'base64', content: disabledBase } })
      .mockResolvedValueOnce({ data: { type: 'file', sha: 'branch-file', encoding: 'base64', content: enabledBranch } });
    octokit.git.createRef.mockRejectedValueOnce(Object.assign(new Error('Reference already exists'), { status: 422 }));

    await enableCharacterPullRequest(
      'npc',
      { characterIdentifier: '4a76db7c', userReference: 'patreon-0123456789abcdef' },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    );

    expect(octokit.repos.createOrUpdateFileContents).not.toHaveBeenCalled();
    expect(octokit.pulls.create).toHaveBeenCalledOnce();
  });

  it('removes the enable branch it created when opening the PR fails', async () => {
    const octokit = octokitMock(`<NPCCharacters>
  <NPCCharacter id="coop_fixed_npc_4a76db7c" coop_enabled="false" />
</NPCCharacters>`);
    octokit.pulls.create.mockRejectedValueOnce(new Error('GitHub unavailable'));

    await expect(enableCharacterPullRequest(
      'npc',
      { characterIdentifier: '4a76db7c', userReference: 'patreon-0123456789abcdef' },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    )).rejects.toMatchObject({ code: 'github_enable_failed' });
    expect(octokit.git.deleteRef).toHaveBeenCalledWith(expect.objectContaining({
      ref: 'heads/enable-patreon-0123456789abcdef-base-sha',
    }));
  });

  it('fails the enable when creating the branch fails for another reason', async () => {
    const octokit = octokitMock(`<NPCCharacters>
  <NPCCharacter id="coop_fixed_npc_4a76db7c" coop_enabled="false" />
</NPCCharacters>`);
    octokit.git.createRef.mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { status: 403 }));

    await expect(enableCharacterPullRequest(
      'npc',
      { characterIdentifier: '4a76db7c', userReference: 'patreon-0123456789abcdef' },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    )).rejects.toMatchObject({ status: 502, code: 'github_enable_failed' });
    expect(octokit.git.deleteRef).not.toHaveBeenCalled();
  });
});

describe('GitHub settings', () => {
  const REQUIRED = { GITHUB_PAT: 'token', GITHUB_OWNER: 'owner', GITHUB_REPO: 'repo' };

  it('uses the default roster paths and base branch when only the required settings are given', () => {
    expect(githubConfigFrom(REQUIRED)).toEqual({ token: 'token', owner: 'owner', repo: 'repo', baseBranch: 'development', ...DEFAULT_ROSTER_PATHS });
  });

  it('accepts a configured roster path, trimming its slashes', () => {
    expect(githubConfigFrom({ ...REQUIRED, GITHUB_XML_PATH: '/Mod/ModuleData/npcs.xml/' }).xmlPath).toBe('Mod/ModuleData/npcs.xml');
  });

  it.each([
    ['a missing token', { GITHUB_PAT: '' }, 'GITHUB_PAT is not configured'],
    ['a roster path that climbs out of the repository', { GITHUB_XML_PATH: 'ModuleData/../../secrets.xml' }, 'GITHUB_XML_PATH is invalid'],
    ['a roster path that is not XML', { GITHUB_LORD_XML_PATH: 'ModuleData/lords.json' }, 'GITHUB_LORD_XML_PATH is invalid'],
    ['a roster path with other characters', { GITHUB_WANDERER_XML_PATH: 'ModuleData/wanderers?.xml' }, 'GITHUB_WANDERER_XML_PATH is invalid'],
    ['a base branch with ..', { GITHUB_BASE_BRANCH: 'main..dev' }, 'GITHUB_BASE_BRANCH is invalid'],
    ['a base branch with other characters', { GITHUB_BASE_BRANCH: 'main dev' }, 'GITHUB_BASE_BRANCH is invalid'],
  ])('rejects %s as a configuration error', (_label, change, message) => {
    expect(() => githubConfigFrom({ ...REQUIRED, ...change })).toThrow(expect.objectContaining({ status: 500, code: 'configuration_error', message }));
  });
});

describe('stored pull request URLs', () => {
  it.each([
    ['the configured repository', 'https://github.com/owner/repo/pull/42', 42],
    ['the configured repository in another letter case', 'https://GitHub.com/Owner/Repo/pull/7', 7],
    ['another repository', 'https://github.com/other/repo/pull/42', null],
    ['another owner', 'https://github.com/owner2/repo/pull/42', null],
    ['another host', 'https://gitlab.com/owner/repo/pull/42', null],
    ['a longer path', 'https://github.com/owner/repo/pull/42/files', null],
    ['an issue instead of a pull request', 'https://github.com/owner/repo/issues/42', null],
    ['a zero pull number', 'https://github.com/owner/repo/pull/0', null],
    ['a negative pull number', 'https://github.com/owner/repo/pull/-3', null],
    ['a pull number that is not an integer', 'https://github.com/owner/repo/pull/4.5', null],
    ['text that is not a URL', 'not a url', null],
    ['no URL', null, null],
  ] as const)('reads %s as %s', (_label, url, expected) => {
    expect(pullRequestNumber(url, CONFIG)).toBe(expected);
  });
});
