import { Buffer } from 'node:buffer';
import type { Octokit } from '@octokit/rest';
import { describe, expect, it, vi } from 'vitest';
import {
  disableFixedTownNpcPullRequest,
  disableLordPullRequest,
  disableWandererPullRequest,
  enableFixedTownNpcPullRequest,
  enableLordPullRequest,
  enableWandererPullRequest,
  submitLordPullRequest,
  submitWandererPullRequest,
  submitXmlPullRequest,
  type GitHubConfig,
} from '../lib/github';

const CONFIG: GitHubConfig = {
  token: 'token',
  owner: 'owner',
  repo: 'repo',
  baseBranch: 'development',
  xmlPath: 'deploy/ModuleData/coop_fixed_town_npcs.xml',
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
    const result = await submitXmlPullRequest(
      { xmlContent: CONTRIBUTION, userReference: 'patreon-0123456789abcdef' },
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
      path: 'deploy/ModuleData/coop_fixed_town_npcs.xml',
    }));
  });

  it('fails safely when the shared roster is missing', async () => {
    const octokit = octokitMock();
    octokit.repos.getContent.mockRejectedValueOnce({ status: 404 });

    await expect(
      submitXmlPullRequest(
        { xmlContent: CONTRIBUTION, userReference: 'afdian-0123456789abcdef' },
        { config: CONFIG, octokit: octokit as unknown as Octokit, now: () => 1 },
      ),
    ).rejects.toThrow(/could not find/i);
    expect(octokit.git.createRef).not.toHaveBeenCalled();
  });

  it('removes its new branch if pull request creation fails', async () => {
    const octokit = octokitMock();
    octokit.pulls.create.mockRejectedValueOnce(new Error('GitHub unavailable'));
    await expect(
      submitXmlPullRequest(
        { xmlContent: CONTRIBUTION, userReference: 'boosty-0123456789abcdef' },
        { config: CONFIG, octokit: octokit as unknown as Octokit, now: () => 1 },
      ),
    ).rejects.toThrow(/GitHub/i);
    expect(octokit.git.deleteRef).toHaveBeenCalledWith(expect.objectContaining({
      ref: 'heads/update-boosty-0123456789abcdef-1',
    }));
  });

  it('closes the PR and removes its branch if auto-merge cannot be enabled', async () => {
    const octokit = octokitMock();
    octokit.graphql.mockRejectedValueOnce(new Error('Auto-merge is disabled'));

    await expect(
      submitXmlPullRequest(
        { xmlContent: CONTRIBUTION, userReference: 'boosty-0123456789abcdef' },
        { config: CONFIG, octokit: octokit as unknown as Octokit, now: () => 2 },
      ),
    ).rejects.toMatchObject({ code: 'github_auto_merge_failed' });
    expect(octokit.pulls.update).toHaveBeenCalledWith(expect.objectContaining({
      pull_number: 1,
      state: 'closed',
    }));
    expect(octokit.git.deleteRef).toHaveBeenCalledWith(expect.objectContaining({
      ref: 'heads/update-boosty-0123456789abcdef-2',
    }));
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

    const result = await submitWandererPullRequest(
      {
        xmlContent: WANDERER_CONTRIBUTION,
        stringsContent: WANDERER_STRING_CONTRIBUTION,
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

    const result = await submitLordPullRequest(
      {
        xmlContent: LORD_CONTRIBUTION,
        userReference: 'patreon-0123456789abcdef',
        lordIdentifier: '4a76db7c',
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

  it('opens a development PR that disables the subscriber NPC in the shared roster', async () => {
    const roster = `<?xml version="1.0" encoding="utf-8"?>
<NPCCharacters>
  <NPCCharacter id="coop_fixed_npc_4a76db7c" coop_enabled="true" />
</NPCCharacters>
`;
    const octokit = octokitMock(roster);

    const result = await disableFixedTownNpcPullRequest(
      {
        npcIdentifier: '4a76db7c',
        userReference: 'patreon-0123456789abcdef',
      },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    );

    expect(octokit.git.createRef).toHaveBeenCalledWith(expect.objectContaining({
      ref: 'refs/heads/disable-patreon-0123456789abcdef-base-sha',
    }));
    const commit = octokit.repos.createOrUpdateFileContents.mock.calls[0][0];
    const disabled = Buffer.from(commit.content, 'base64').toString('utf8');
    expect(disabled).toContain('id="coop_fixed_npc_4a76db7c" coop_enabled="false"');
    expect(octokit.pulls.create).toHaveBeenCalledWith(expect.objectContaining({
      base: 'development',
      head: 'disable-patreon-0123456789abcdef-base-sha',
      title: 'Disable fixed-town NPC patreon-0123456789abcdef',
    }));
    expect(octokit.graphql).toHaveBeenCalledOnce();
    expect(result.pullRequestUrl).toBe('https://github.test/pull/1');
  });

  it('reuses an existing open disable PR instead of creating a duplicate', async () => {
    const octokit = octokitMock();
    octokit.pulls.list.mockResolvedValueOnce({
      data: [{
        html_url: 'https://github.test/pull/existing',
        node_id: 'PR_existing_node_id',
        number: 2,
        head: { sha: 'existing-head-sha' },
        auto_merge: null,
      }],
    });

    const result = await disableFixedTownNpcPullRequest(
      {
        npcIdentifier: '4a76db7c',
        userReference: 'patreon-0123456789abcdef',
      },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    );

    expect(result.pullRequestUrl).toBe('https://github.test/pull/existing');
    expect(octokit.graphql).toHaveBeenCalledWith(
      expect.stringContaining('enablePullRequestAutoMerge'),
      expect.objectContaining({ pullRequestId: 'PR_existing_node_id' }),
    );
    expect(octokit.git.createRef).not.toHaveBeenCalled();
    expect(octokit.pulls.create).not.toHaveBeenCalled();
  });

  it('opens a development PR that re-enables a reactivated subscriber NPC', async () => {
    const roster = `<?xml version="1.0" encoding="utf-8"?>
<NPCCharacters>
  <NPCCharacter id="coop_fixed_npc_4a76db7c" coop_enabled="false" />
</NPCCharacters>
`;
    const octokit = octokitMock(roster);

    const result = await enableFixedTownNpcPullRequest(
      {
        npcIdentifier: '4a76db7c',
        userReference: 'boosty-0123456789abcdef',
      },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    );

    expect(octokit.git.createRef).toHaveBeenCalledWith(expect.objectContaining({
      ref: 'refs/heads/enable-boosty-0123456789abcdef-base-sha',
    }));
    const commit = octokit.repos.createOrUpdateFileContents.mock.calls[0][0];
    const enabled = Buffer.from(commit.content, 'base64').toString('utf8');
    expect(enabled).toContain('id="coop_fixed_npc_4a76db7c" coop_enabled="true"');
    expect(octokit.pulls.create).toHaveBeenCalledWith(expect.objectContaining({
      base: 'development',
      head: 'enable-boosty-0123456789abcdef-base-sha',
      title: 'Enable fixed-town NPC boosty-0123456789abcdef',
    }));
    expect(result).toMatchObject({
      pullRequestUrl: 'https://github.test/pull/1',
      alreadyEnabled: false,
    });
  });

  it('closes an unmerged disable PR when the reactivated NPC is still enabled', async () => {
    const roster = `<NPCCharacters>
  <NPCCharacter id="coop_fixed_npc_4a76db7c" coop_enabled="true" />
</NPCCharacters>`;
    const octokit = octokitMock(roster);
    octokit.pulls.get.mockResolvedValueOnce({ data: { state: 'open' } });

    const result = await enableFixedTownNpcPullRequest(
      {
        npcIdentifier: '4a76db7c',
        userReference: 'afdian-0123456789abcdef',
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

  it('closes an unmerged enable PR when the subscriber lapses again', async () => {
    const roster = `<NPCCharacters>
  <NPCCharacter id="coop_fixed_npc_4a76db7c" coop_enabled="false" />
</NPCCharacters>`;
    const octokit = octokitMock(roster);
    octokit.pulls.get.mockResolvedValueOnce({ data: { state: 'open' } });

    const result = await disableFixedTownNpcPullRequest(
      {
        npcIdentifier: '4a76db7c',
        userReference: 'patreon-0123456789abcdef',
        enablePullRequestUrl: 'https://github.com/owner/repo/pull/43',
      },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    );

    expect(octokit.pulls.update).toHaveBeenCalledWith(expect.objectContaining({
      pull_number: 43,
      state: 'closed',
    }));
    expect(result).toMatchObject({ pullRequestUrl: null, alreadyDisabled: true });
    expect(octokit.pulls.create).not.toHaveBeenCalled();
  });

  it('disables and re-enables a claimed Wanderer by changing is_template', async () => {
    const octokit = octokitMock(`<NPCCharacters>
  <NPCCharacter id="coop_wanderer_4a76db7c" is_template="true" />
</NPCCharacters>`);

    const disabled = await disableWandererPullRequest(
      {
        wandererIdentifier: '4a76db7c',
        userReference: 'boosty-0123456789abcdef',
      },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    );

    const commit = octokit.repos.createOrUpdateFileContents.mock.calls[0][0];
    expect(commit.path).toBe('deploy/ModuleData/coop_wanderers.xml');
    expect(Buffer.from(commit.content, 'base64').toString('utf8'))
      .toContain('id="coop_wanderer_4a76db7c" is_template="false"');
    expect(octokit.graphql).toHaveBeenCalledOnce();
    expect(disabled.alreadyDisabled).toBe(false);

    const enableOctokit = octokitMock(`<NPCCharacters>
  <NPCCharacter id="coop_wanderer_4a76db7c" is_template="false" />
</NPCCharacters>`);
    const enabled = await enableWandererPullRequest(
      {
        wandererIdentifier: '4a76db7c',
        userReference: 'boosty-0123456789abcdef',
      },
      { config: CONFIG, octokit: enableOctokit as unknown as Octokit },
    );
    const enableCommit = enableOctokit.repos.createOrUpdateFileContents.mock.calls[0][0];
    expect(Buffer.from(enableCommit.content, 'base64').toString('utf8'))
      .toContain('id="coop_wanderer_4a76db7c" is_template="true"');
    expect(enableOctokit.graphql).toHaveBeenCalledOnce();
    expect(enabled.alreadyEnabled).toBe(false);
  });

  it('disables and re-enables a claimed Lord by changing is_template', async () => {
    const octokit = octokitMock(`<NPCCharacters>
  <NPCCharacter id="coop_team_lord_4a76db7c" is_template="true" />
</NPCCharacters>`);

    const disabled = await disableLordPullRequest(
      {
        lordIdentifier: '4a76db7c',
        userReference: 'afdian-0123456789abcdef',
      },
      { config: CONFIG, octokit: octokit as unknown as Octokit },
    );
    const disableCommit = octokit.repos.createOrUpdateFileContents.mock.calls[0][0];
    expect(disableCommit.path).toBe('deploy/ModuleData/coop_minor_faction_lords.xml');
    expect(Buffer.from(disableCommit.content, 'base64').toString('utf8'))
      .toContain('id="coop_team_lord_4a76db7c" is_template="false"');
    expect(octokit.graphql).toHaveBeenCalledOnce();
    expect(disabled.alreadyDisabled).toBe(false);

    const enableOctokit = octokitMock(`<NPCCharacters>
  <NPCCharacter id="coop_team_lord_4a76db7c" is_template="false" />
</NPCCharacters>`);
    const enabled = await enableLordPullRequest(
      {
        lordIdentifier: '4a76db7c',
        userReference: 'afdian-0123456789abcdef',
      },
      { config: CONFIG, octokit: enableOctokit as unknown as Octokit },
    );
    const enableCommit = enableOctokit.repos.createOrUpdateFileContents.mock.calls[0][0];
    expect(Buffer.from(enableCommit.content, 'base64').toString('utf8'))
      .toContain('id="coop_team_lord_4a76db7c" is_template="true"');
    expect(enableOctokit.graphql).toHaveBeenCalledOnce();
    expect(enabled.alreadyEnabled).toBe(false);
  });
});
