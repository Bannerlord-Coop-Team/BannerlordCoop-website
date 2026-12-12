import { redirect } from 'next/navigation';
import { currentEditorSession } from '@/lib/auth';
import { subscriberEditorAccess } from '@/lib/editor-access';
import { contributorReference, subscriberNpcIdentifier } from '@/lib/identity';
import { subscriberEditorClaims } from '@/lib/subscribers';
import { Editor } from './editor';

export const dynamic = 'force-dynamic';

export default async function EditorPage() {
  const session = await currentEditorSession();
  // The landing page explains every other state (signed out, Patreon not linked, no qualifying tier...).
  if (session.state !== 'ready' || !session.subscriber.subscriber_id) redirect('/');
  const { subscriber } = session;
  const subscriberId = session.subscriber.subscriber_id;

  const reference = contributorReference(subscriber.platform, subscriberId);
  const npcIdentifier = subscriberNpcIdentifier(subscriber.id);
  const access = subscriberEditorAccess(subscriber);
  return (
    <Editor
      platform={subscriber.platform}
      reference={reference}
      npcIdentifier={npcIdentifier}
      access={access}
      claimed={subscriberEditorClaims(subscriber)}
    />
  );
}
