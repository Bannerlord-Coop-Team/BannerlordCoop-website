import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  currentEditorSession: vi.fn(),
  assertSameOrigin: vi.fn(),
  claimSubscriberEditor: vi.fn(),
  readJson: vi.fn(),
  releaseSubscriberEditorClaim: vi.fn(),
  subscriberHasClaimedEditor: vi.fn(),
  submitXmlPullRequest: vi.fn(),
  submitWandererPullRequest: vi.fn(),
  submitLordPullRequest: vi.fn(),
  validateSubmittedXml: vi.fn(),
  validateSubmittedLordXml: vi.fn(),
  validateSubmittedWandererXml: vi.fn(),
  validateSubmittedWandererStrings: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ currentEditorSession: mocks.currentEditorSession }));
vi.mock('@/lib/errors', () => ({
  AppError: class MockAppError extends Error {
    constructor(
      public readonly status: number,
      public readonly code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));
vi.mock('@/lib/editor-access', () => ({ subscriberCanAccessEditor: () => true }));
vi.mock('@/lib/github', () => ({
  submitLordPullRequest: mocks.submitLordPullRequest,
  submitXmlPullRequest: mocks.submitXmlPullRequest,
  submitWandererPullRequest: mocks.submitWandererPullRequest,
}));
vi.mock('@/lib/http', () => ({
  assertSameOrigin: mocks.assertSameOrigin,
  json: (data: unknown, status = 200) => ({ status, json: async () => data }),
  readJson: mocks.readJson,
  routeError: (error: unknown) => {
    throw error;
  },
}));
vi.mock('@/lib/identity', () => ({
  contributorReference: () => 'patreon-0123456789abcdef',
  subscriberNpcIdentifier: () => '4a76db7c',
}));
vi.mock('@/lib/subscribers', () => ({
  claimSubscriberEditor: mocks.claimSubscriberEditor,
  releaseSubscriberEditorClaim: mocks.releaseSubscriberEditorClaim,
  subscriberHasClaimedEditor: mocks.subscriberHasClaimedEditor,
}));
vi.mock('@/lib/xml-server', () => ({
  validateSubmittedLordXml: mocks.validateSubmittedLordXml,
  validateSubmittedXml: mocks.validateSubmittedXml,
  validateSubmittedWandererXml: mocks.validateSubmittedWandererXml,
  validateSubmittedWandererStrings: mocks.validateSubmittedWandererStrings,
}));

import { POST } from '../app/api/submit-pr/route';

const subscriber = {
  id: '4a76db7c-6cf6-4698-a2e5-2d2bbf758e14',
  platform: 'patreon' as const,
  subscriber_email: 'member@example.com',
  subscriber_id: 'patron-1',
  is_active: true,
  has_claimed_npc_editor: false,
  has_claimed_wanderer_editor: false,
  has_claimed_lord_editor: false,
  tier_id: 'tier-1',
  tier_title: 'Banner Knight',
  created_at: '2026-08-11T00:00:00.000Z',
};

function request(): NextRequest {
  return new Request('http://localhost/api/submit-pr', { method: 'POST' }) as NextRequest;
}

describe('pull request submission redemption', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentEditorSession.mockResolvedValue({ state: 'ready', subscriber });
    mocks.readJson.mockResolvedValue({
      raw: '',
      body: { xmlContent: '<NPCCharacter />', userReference: 'patreon-0123456789abcdef' },
    });
    mocks.validateSubmittedXml.mockReturnValue('<NPCCharacter />');
    mocks.validateSubmittedLordXml.mockReturnValue('<NPCCharacter />');
    mocks.validateSubmittedWandererXml.mockReturnValue('<NPCCharacter />');
    mocks.validateSubmittedWandererStrings.mockReturnValue('<strings />');
    mocks.subscriberHasClaimedEditor.mockReturnValue(false);
    mocks.claimSubscriberEditor.mockResolvedValue(true);
    mocks.releaseSubscriberEditorClaim.mockResolvedValue(undefined);
    mocks.submitXmlPullRequest.mockResolvedValue({
      pullRequestUrl: 'https://github.com/example/repo/pull/1',
      branch: 'update-member-1',
      path: 'deploy/ModuleData/coop_fixed_town_npcs.xml',
    });
    mocks.submitWandererPullRequest.mockResolvedValue({
      pullRequestUrl: 'https://github.com/example/repo/pull/2',
      branch: 'wanderer-member-1',
      paths: [
        'deploy/ModuleData/coop_wanderers.xml',
        'deploy/ModuleData/coop_wanderer_strings.xml',
      ],
    });
    mocks.submitLordPullRequest.mockResolvedValue({
      pullRequestUrl: 'https://github.com/example/repo/pull/3',
      branch: 'lord-member-1',
      paths: [
        'deploy/ModuleData/coop_minor_faction_lords.xml',
        'deploy/ModuleData/coop_minor_factions.xml',
      ],
    });
  });

  it('claims the subscription before creating its first pull request', async () => {
    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.subscriberHasClaimedEditor).toHaveBeenCalledWith(subscriber, 'npc');
    expect(mocks.claimSubscriberEditor).toHaveBeenCalledWith(subscriber.id, 'npc');
    expect(mocks.submitXmlPullRequest).toHaveBeenCalledOnce();
    expect(mocks.claimSubscriberEditor.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.submitXmlPullRequest.mock.invocationCallOrder[0]);
    expect(mocks.releaseSubscriberEditorClaim).not.toHaveBeenCalled();
  });

  it('rejects a subscription that is already redeemed', async () => {
    mocks.currentEditorSession.mockResolvedValue({ state: 'ready', subscriber: { ...subscriber, has_claimed_npc_editor: true } });
    mocks.subscriberHasClaimedEditor.mockReturnValue(true);

    await expect(POST(request())).rejects.toThrow(/already been used/i);
    expect(mocks.claimSubscriberEditor).not.toHaveBeenCalled();
    expect(mocks.submitXmlPullRequest).not.toHaveBeenCalled();
  });

  it('rejects a simultaneous request that loses the atomic claim', async () => {
    mocks.claimSubscriberEditor.mockResolvedValue(false);

    await expect(POST(request())).rejects.toThrow(/already been used/i);
    expect(mocks.submitXmlPullRequest).not.toHaveBeenCalled();
  });

  it('releases the claim when GitHub submission fails', async () => {
    mocks.submitXmlPullRequest.mockRejectedValue(new Error('GitHub failed'));

    await expect(POST(request())).rejects.toThrow('GitHub failed');
    expect(mocks.releaseSubscriberEditorClaim).toHaveBeenCalledWith(subscriber.id, 'npc');
  });

  it('validates, claims, and submits the Wanderer editor independently', async () => {
    mocks.readJson.mockResolvedValue({
      raw: '',
      body: {
        editor: 'wanderer',
        xmlContent: '<NPCCharacter />',
        stringsContent: '<strings />',
        userReference: 'patreon-0123456789abcdef',
      },
    });

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.subscriberHasClaimedEditor).toHaveBeenCalledWith(subscriber, 'wanderer');
    expect(mocks.validateSubmittedWandererXml).toHaveBeenCalledWith(
      '<NPCCharacter />',
      'patreon-0123456789abcdef',
      '4a76db7c',
    );
    expect(mocks.validateSubmittedWandererStrings).toHaveBeenCalledWith(
      '<strings />',
      'patreon-0123456789abcdef',
      '4a76db7c',
    );
    expect(mocks.claimSubscriberEditor).toHaveBeenCalledWith(subscriber.id, 'wanderer');
    expect(mocks.submitWandererPullRequest).toHaveBeenCalledWith({
      xmlContent: '<NPCCharacter />',
      stringsContent: '<strings />',
      userReference: 'patreon-0123456789abcdef',
    });
    expect(mocks.submitXmlPullRequest).not.toHaveBeenCalled();
  });

  it('validates, claims, and submits the Lord editor independently', async () => {
    mocks.readJson.mockResolvedValue({
      raw: '',
      body: {
        editor: 'lord',
        xmlContent: '<NPCCharacter />',
        userReference: 'patreon-0123456789abcdef',
      },
    });

    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.subscriberHasClaimedEditor).toHaveBeenCalledWith(subscriber, 'lord');
    expect(mocks.validateSubmittedLordXml).toHaveBeenCalledWith(
      '<NPCCharacter />',
      'patreon-0123456789abcdef',
      '4a76db7c',
    );
    expect(mocks.claimSubscriberEditor).toHaveBeenCalledWith(subscriber.id, 'lord');
    expect(mocks.submitLordPullRequest).toHaveBeenCalledWith({
      xmlContent: '<NPCCharacter />',
      userReference: 'patreon-0123456789abcdef',
      lordIdentifier: '4a76db7c',
    });
    expect(mocks.submitXmlPullRequest).not.toHaveBeenCalled();
    expect(mocks.submitWandererPullRequest).not.toHaveBeenCalled();
  });
  it.each([
    ['signed_out', 401, 'unauthorized'],
    ['patreon_not_linked', 401, 'unauthorized'],
    ['impersonating', 401, 'unauthorized'],
    ['unavailable', 503, 'membership_unavailable'],
  ] as const)('refuses a %s visitor before reading the submission', async (state, status, code) => {
    mocks.currentEditorSession.mockResolvedValue({ state });
    await expect(POST(request())).rejects.toMatchObject({ status, code });
    expect(mocks.readJson).not.toHaveBeenCalled();
    expect(mocks.claimSubscriberEditor).not.toHaveBeenCalled();
  });
});
