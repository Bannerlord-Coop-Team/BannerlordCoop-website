import 'server-only';
import type { EditorSession } from './auth';
import type { CharacterSubmission } from './character-rosters';
import { editorLabel, isEditorTab, type EditorTab } from './editor-tabs';
import { AppError } from './errors';
import type { RouteErrorBody } from './http';
import { submitCharacterPullRequest } from './github';
import { subscriberCharacterIds } from './identity';
import { editorAlreadyClaimed, subscriberHasClaimedEditor, withEditorClaim } from './subscribers';
import {
  validateSubmittedLordXml,
  validateSubmittedWandererStrings,
  validateSubmittedWandererXml,
  validateSubmittedXml,
} from './xml-server';

export type ReadySession = Extract<EditorSession, { state: 'ready' }>;

/** What the editor posts to /api/submit-pr; `stringsContent` is the Wanderer's dialogue strings. */
export interface SubmitPrRequest {
  editor: EditorTab;
  xmlContent: string;
  stringsContent?: string;
  userReference: string;
}

/** What /api/submit-pr answers: the pull request on success, otherwise routeError's body. */
export type SubmitPrResponse = { ok: true; prUrl: string } | RouteErrorBody;

/** The parsed request body before validation: any field may be missing or of the wrong type. */
export interface SubmissionBody {
  editor?: unknown;
  xmlContent?: unknown;
  stringsContent?: unknown;
  userReference?: unknown;
}

type Validator<E extends EditorTab = EditorTab> = (
  body: SubmissionBody,
  reference: string,
  identifier: string,
) => Omit<CharacterSubmission<E>, 'characterIdentifier'>;

/** Each editor's server-side check of what the browser sent. */
export const SUBMISSION_VALIDATORS: { readonly [E in EditorTab]: Validator<E> } = {
  npc: (body, reference, identifier) => ({
    xmlContent: validateSubmittedXml(body.xmlContent, reference, identifier),
  }),
  wanderer: (body, reference, identifier) => ({
    xmlContent: validateSubmittedWandererXml(body.xmlContent, reference, identifier),
    stringsContent: validateSubmittedWandererStrings(body.stringsContent, reference, identifier),
  }),
  lord: (body, reference, identifier) => ({
    xmlContent: validateSubmittedLordXml(body.xmlContent, reference, identifier),
  }),
};

export interface SubmitCharacterDependencies {
  validators?: { readonly [E in EditorTab]: Validator<E> };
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
): Promise<{ prUrl: string }> {
  const {
    validators = SUBMISSION_VALIDATORS,
    withClaim = withEditorClaim,
    submitPullRequest = submitCharacterPullRequest,
  } = dependencies;

  const { editor } = body;
  if (!isEditorTab(editor)) throw new AppError(400, 'invalid_editor', 'That editor cannot submit a pull request.');
  if (!editorTier.editors.includes(editor)) {
    throw new AppError(403, 'editor_locked', `Your membership tier cannot use the ${editorLabel(editor)} editor.`);
  }
  if (subscriberHasClaimedEditor(subscriber, editor)) throw editorAlreadyClaimed(editor);

  const { userReference, characterIdentifier } = subscriberCharacterIds(subscriber);
  if (body.userReference !== userReference) {
    throw new AppError(403, 'reference_mismatch', 'The submission reference does not match your session.');
  }
  const content = validators[editor](body, userReference, characterIdentifier);

  const result = await withClaim(subscriber.id, editor, () => submitPullRequest(editor, {
    submission: { ...content, characterIdentifier },
    userReference,
  }));
  return { prUrl: result.pullRequestUrl };
}
