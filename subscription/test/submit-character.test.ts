import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PATREON_EDITOR_TIERS } from '../lib/editor-access';
import type { EditorTab } from '../lib/editor-tabs';
import { contributorReference } from '../lib/identity';
import type { SubscriberRow } from '../lib/subscribers';

vi.mock('server-only', () => ({}));

import { requireReadySession, submitCharacter, type ReadySession } from '../lib/submit-character';

const [veteran, elite, noble] = PATREON_EDITOR_TIERS;
const subscriber = {
  id: '4a76db7c-6cf6-4698-a2e5-2d2bbf758e14',
  platform: 'patreon',
  subscriber_id: '123',
  is_active: true,
  has_claimed_npc_editor: false,
  has_claimed_wanderer_editor: false,
  has_claimed_lord_editor: false,
} as SubscriberRow;
const reference = contributorReference('patreon', '123');

function setup(session: ReadySession = { state: 'ready', subscriber, editorTier: noble }) {
  const validators = {
    npc: vi.fn().mockReturnValue({ xmlContent: '<npc />', stringsContent: null }),
    wanderer: vi.fn().mockReturnValue({ xmlContent: '<wanderer />', stringsContent: '<strings />' }),
    lord: vi.fn().mockReturnValue({ xmlContent: '<lord />', stringsContent: null }),
  };
  const withClaim = vi.fn((_id: string, _editor: EditorTab, submit: () => Promise<unknown>) => submit());
  const submitPullRequest = vi.fn().mockResolvedValue({ pullRequestUrl: 'https://github.test/pull/1', branch: 'b', paths: ['p'] });
  const submit = (body: Record<string, unknown>) => submitCharacter(
    session,
    { userReference: reference, ...body },
    { validators, withClaim: withClaim as never, submitPullRequest },
  );
  return { validators, withClaim, submitPullRequest, submit };
}

describe('character submission rules', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(['npc', 'wanderer', 'lord'] as const)('validates, claims and submits a %s', async (editor) => {
    const { validators, withClaim, submitPullRequest, submit } = setup();

    await expect(submit({ editor })).resolves.toEqual({ prUrl: 'https://github.test/pull/1', branch: 'b', paths: ['p'] });
    expect(validators[editor]).toHaveBeenCalledWith(expect.objectContaining({ editor }), reference, '4a76db7c');
    expect(withClaim).toHaveBeenCalledWith(subscriber.id, editor, expect.any(Function));
    expect(submitPullRequest).toHaveBeenCalledWith(editor, {
      submission: { ...validators[editor].mock.results[0].value, characterIdentifier: '4a76db7c' },
      userReference: reference,
    });
  });

  it('treats a missing editor as the NPC editor', async () => {
    const { submitPullRequest, submit } = setup();
    await submit({});
    expect(submitPullRequest).toHaveBeenCalledWith('npc', expect.anything());
  });

  it.each([
    ['a Veteran member', veteran, 'wanderer'],
    ['a Veteran member', veteran, 'lord'],
    ['an Elite member', elite, 'lord'],
  ] as const)('stops %s from submitting a %s, before claiming', async (_label, editorTier, editor) => {
    const { withClaim, submit } = setup({ state: 'ready', subscriber, editorTier });
    await expect(submit({ editor })).rejects.toMatchObject({ status: 403, code: 'editor_locked' });
    expect(withClaim).not.toHaveBeenCalled();
  });

  it('refuses a reference that does not match the session, before claiming', async () => {
    const { withClaim, submit } = setup();
    await expect(submit({ userReference: 'patreon-ffffffffffffffff' })).rejects.toMatchObject({ status: 403, code: 'reference_mismatch' });
    expect(withClaim).not.toHaveBeenCalled();
  });

  it('refuses an editor that was already claimed, before claiming', async () => {
    const { withClaim, submit } = setup({ state: 'ready', subscriber: { ...subscriber, has_claimed_lord_editor: true }, editorTier: noble });
    await expect(submit({ editor: 'lord' })).rejects.toMatchObject({ status: 409, code: 'editor_already_claimed' });
    expect(withClaim).not.toHaveBeenCalled();
  });

  it('refuses an unknown editor', async () => {
    const { submit } = setup();
    await expect(submit({ editor: 'king' })).rejects.toMatchObject({ status: 400, code: 'invalid_editor' });
  });
});

describe('ready session requirement', () => {
  it.each([
    ['signed_out', 401, 'unauthorized'],
    ['patreon_not_linked', 401, 'unauthorized'],
    ['impersonating', 401, 'unauthorized'],
    ['unavailable', 503, 'membership_unavailable'],
  ] as const)('refuses a %s visitor', (state, status, code) => {
    expect(() => requireReadySession({ state } as never)).toThrow(expect.objectContaining({ status, code }));
  });
});
