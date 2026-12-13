import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { currentEditorSession } from '@/lib/auth';
import { reenableDisabledCharacters } from '@/lib/character-enable';
import { editorTierAccess } from '@/lib/editor-access';
import { contributorReference, subscriberNpcIdentifier } from '@/lib/identity';
import { subscriberEditorClaims } from '@/lib/subscribers';
import { Editor } from './editor';

export const dynamic = 'force-dynamic';

export default async function EditorPage() {
  const session = await currentEditorSession();
  // The landing page explains every other state (signed out, Patreon not linked, no qualifying tier...).
  if (session.state !== 'ready') redirect('/');
  const { subscriber, editorTier } = session;

  // Characters the old lapse sync disabled come back when their member returns. This runs after the
  // response so the page never waits on GitHub; a failure is logged and retried on the next visit.
  after(() => reenableDisabledCharacters(subscriber));

  return (
    <Editor
      reference={contributorReference(subscriber.platform, subscriber.subscriber_id)}
      npcIdentifier={subscriberNpcIdentifier(subscriber.id)}
      access={editorTierAccess(editorTier)}
      claimed={subscriberEditorClaims(subscriber)}
    />
  );
}
