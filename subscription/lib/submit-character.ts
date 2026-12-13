import 'server-only';
import type { EditorSession } from './auth';
import type { CharacterSubmission } from './character-rosters';
import { editorLabel, isEditorTab, type EditorTab } from './editor-tabs';
import { AppError } from './errors';
import { submitCharacterPullRequest } from './github';
import { contributorReference, subscriberNpcIdentifier } from './identity';
import { editorAlreadyClaimed, subscriberHasClaimedEditor, withEditorClaim } from './subscribers';
import {
  validateSubmittedLordXml,
  validateSubmittedWandererStrings,
  validateSubmittedWandererXml,
  validateSubmittedXml,
} from './xml-server';

export type ReadySession = Extract<EditorSession, { state: 'ready' }>;

export interface SubmissionBody {
  editor?: unknown;
  xmlContent?: unknown;
  stringsContent?: unknown;
  userReference?: unknown;
}

type Validator = (body: SubmissionBody, reference: string, identifier: string) => Omit<CharacterSubmission, 'characterIdentifier'>;

/** Each editor's server-side check of what the browser sent. */
export const SUBMISSION_VALIDATORS: Record<EditorTab, Validator> = {
  npc: (body, reference, identifier) => ({
    xmlContent: validateSubmittedXml(body.xmlContent, reference, identifier),
    stringsContent: null,
  }),
  wanderer: (body, reference, identifier) => ({
    xmlContent: validateSubmittedWandererXml(body.xmlContent, reference, identifier),
    stringsContent: validateSubmittedWandererStrings(body.stringsContent, reference, identifier),
  }),
  lord: (body, reference, identifier) => ({
    xmlContent: validateSubmittedLordXml(body.xmlContent, reference, identifier),
    stringsContent: null,
  }),
};

export interface SubmitCharacterDependencies {
  validators?: Record<EditorTab, Validator>;
  withClaim?: typeof withEditorClaim;
  submitPullRequest?: typeof submitCharacterPullRequest;
}

/** Only a ready session may submit; an unavailable membership check is a 503 so the player retries. */
export function requireReadySession(session: EditorSession): ReadySession {
  if (session.state === 'ready') return session;
  if (session.state === 'unavailable') {
    throw new AppError(503, 'membership_unavailable', 'Your membership could not be checked right now. Please try again in a moment.');
  }
  throw new AppError(401, 'unauthorized', 'Sign in on bannerlordcoop.com with an account that has a qualifying Patreon membership.');
}

/**
 * The submission rules: the editor must be one the member's live tier opens and not yet claimed, the
 * reference must be the one derived from the session, and the content must pass the editor's
 * validator. The editor is then claimed and the pull request opened; a failed pull request releases
 * the claim again.
 */
export async function submitCharacter(
  { subscriber, editorTier }: ReadySession,
  body: SubmissionBody,
  dependencies: SubmitCharacterDependencies = {},
): Promise<{ prUrl: string; branch: string; paths: string[] }> {
  const {
    validators = SUBMISSION_VALIDATORS,
    withClaim = withEditorClaim,
    submitPullRequest = submitCharacterPullRequest,
  } = dependencies;

  const editor = body.editor ?? 'npc';
  if (!isEditorTab(editor)) throw new AppError(400, 'invalid_editor', 'That editor cannot submit a pull request.');
  if (!editorTier.editors.includes(editor)) {
    throw new AppError(403, 'editor_locked', `Your membership tier cannot use the ${editorLabel(editor)} editor.`);
  }
  if (subscriberHasClaimedEditor(subscriber, editor)) throw editorAlreadyClaimed(editor);

  const userReference = contributorReference(subscriber.platform, subscriber.subscriber_id);
  if (body.userReference !== userReference) {
    throw new AppError(403, 'reference_mismatch', 'The submission reference does not match your session.');
  }
  const characterIdentifier = subscriberNpcIdentifier(subscriber.id);
  const content = validators[editor](body, userReference, characterIdentifier);

  const result = await withClaim(subscriber.id, editor, () => submitPullRequest(editor, {
    submission: { ...content, characterIdentifier },
    userReference,
  }));
  return { prUrl: result.pullRequestUrl, branch: result.branch, paths: result.paths };
}
