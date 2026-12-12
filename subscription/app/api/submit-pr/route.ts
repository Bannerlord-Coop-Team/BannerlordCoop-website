import type { NextRequest } from 'next/server';
import { currentEditorSession } from '@/lib/auth';
import { subscriberCanAccessEditor } from '@/lib/editor-access';
import type { EditorTab } from '@/lib/editor-tabs';
import { AppError } from '@/lib/errors';
import { submitLordPullRequest, submitWandererPullRequest, submitXmlPullRequest } from '@/lib/github';
import { assertSameOrigin, json, readJson, routeError } from '@/lib/http';
import { contributorReference, subscriberNpcIdentifier } from '@/lib/identity';
import {
  claimSubscriberEditor,
  releaseSubscriberEditorClaim,
  subscriberHasClaimedEditor,
} from '@/lib/subscribers';
import {
  validateSubmittedLordXml,
  validateSubmittedWandererStrings,
  validateSubmittedWandererXml,
  validateSubmittedXml,
} from '@/lib/xml-server';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const session = await currentEditorSession();
    if (session.state !== 'ready' || !session.subscriber.subscriber_id) {
      throw new AppError(
        session.state === 'unavailable' ? 503 : 401,
        session.state === 'unavailable' ? 'membership_unavailable' : 'unauthorized',
        session.state === 'unavailable'
          ? 'Your membership could not be checked right now. Please try again in a moment.'
          : 'Sign in on bannerlordcoop.com with an account that has a qualifying Patreon membership.',
      );
    }
    const { subscriber } = session;
    const subscriberId = session.subscriber.subscriber_id;

    const { body } = await readJson<{
      editor?: unknown;
      xmlContent?: unknown;
      stringsContent?: unknown;
      userReference?: unknown;
    }>(request, 153_600);
    const editor: EditorTab = body.editor === undefined || body.editor === 'npc'
      ? 'npc'
      : body.editor === 'wanderer'
        ? 'wanderer'
        : body.editor === 'lord'
          ? 'lord'
        : (() => {
            throw new AppError(400, 'invalid_editor', 'That editor cannot submit a pull request.');
          })();
    const editorLabel = editor === 'npc' ? 'NPC' : editor === 'wanderer' ? 'Wanderer' : 'Lord';
    if (!subscriberCanAccessEditor(subscriber, editor)) {
      throw new AppError(403, 'editor_locked', `Your membership tier cannot use the ${editorLabel} editor.`);
    }
    if (subscriberHasClaimedEditor(subscriber, editor)) {
      throw new AppError(
        409,
        'editor_already_claimed',
        `That membership has already been used to submit a ${editorLabel}.`,
      );
    }

    const expectedReference = contributorReference(subscriber.platform, subscriberId);
    if (body.userReference !== expectedReference) {
      throw new AppError(403, 'reference_mismatch', 'The submission reference does not match your session.');
    }
    const npcIdentifier = subscriberNpcIdentifier(subscriber.id);
    const xmlContent = editor === 'npc'
      ? validateSubmittedXml(body.xmlContent, expectedReference, npcIdentifier)
      : editor === 'wanderer'
        ? validateSubmittedWandererXml(body.xmlContent, expectedReference, npcIdentifier)
        : validateSubmittedLordXml(body.xmlContent, expectedReference, npcIdentifier);
    const stringsContent = editor === 'wanderer'
      ? validateSubmittedWandererStrings(body.stringsContent, expectedReference, npcIdentifier)
      : null;
    const claimed = await claimSubscriberEditor(subscriber.id, editor);
    if (!claimed) {
      throw new AppError(
        409,
        'editor_already_claimed',
        `That membership has already been used to submit a ${editorLabel}.`,
      );
    }

    try {
      if (editor === 'wanderer' && stringsContent !== null) {
        const result = await submitWandererPullRequest({
          xmlContent,
          stringsContent,
          userReference: expectedReference,
        });
        return json({
          ok: true,
          prUrl: result.pullRequestUrl,
          branch: result.branch,
          paths: result.paths,
        });
      }
      if (editor === 'lord') {
        const result = await submitLordPullRequest({
          xmlContent,
          userReference: expectedReference,
          lordIdentifier: npcIdentifier,
        });
        return json({
          ok: true,
          prUrl: result.pullRequestUrl,
          branch: result.branch,
          paths: result.paths,
        });
      }
      const result = await submitXmlPullRequest({ xmlContent, userReference: expectedReference });
      return json({ ok: true, prUrl: result.pullRequestUrl, branch: result.branch, path: result.path });
    } catch (error) {
      try {
        await releaseSubscriberEditorClaim(subscriber.id, editor);
      } catch (releaseError) {
        console.error('Could not release a failed subscriber editor claim.', releaseError);
      }
      throw error;
    }
  } catch (error) {
    return routeError(error);
  }
}
