import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { currentEditorSession } from '@/lib/auth';
import { reenableDisabledCharacters } from '@/lib/character-enable';
import { editorStatuses } from '@/lib/editor-access';
import { subscriberCharacterIds } from '@/lib/identity';
import { subscriberHasClaimedEditor } from '@/lib/subscribers';
import { Editor } from './editor';

export const dynamic = 'force-dynamic';

/**
 * The editor page for a member with a ready session (anyone else goes back to /). Schedules the
 * re-enable of lapsed characters after the response and renders the editors with each one's status.
 */
export default async function EditorPage() {
  const session = await currentEditorSession();
  // The landing page explains every other state (signed out, Patreon not linked, no qualifying tier...).
  if (session.state !== 'ready') redirect('/');
  const { subscriber, editorTier } = session;

  // Characters the old lapse sync disabled come back when their member returns. This runs after the
  // response so the page never waits on GitHub; a failure is logged and retried on the next visit.
  after(() => reenableDisabledCharacters(subscriber));

  const { userReference, characterIdentifier } = subscriberCharacterIds(subscriber);
  return (
    <Editor
      reference={userReference}
      characterIdentifier={characterIdentifier}
      editors={editorStatuses(editorTier, (editor) => subscriberHasClaimedEditor(subscriber, editor))}
    />
  );
}
