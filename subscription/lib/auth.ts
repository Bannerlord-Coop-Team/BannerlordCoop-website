import 'server-only';
import { editorAccess, type EditorAccess, type PatreonEditorTier } from './editor-access';
import { findOrCreatePatreonSubscriber, type SubscriberRow } from './subscribers';
import { currentWebsiteMember } from './website-auth';

/** Editor access after the database: the member's subscription row once access is granted. */
export type EditorSession =
  | Exclude<EditorAccess, { state: 'granted' }>
  | { state: 'ready'; subscriber: SubscriberRow; editorTier: PatreonEditorTier };

export interface EditorSessionDependencies {
  lookupMember?: typeof currentWebsiteMember;
  findOrCreate?: typeof findOrCreatePatreonSubscriber;
  /** The clock the membership's `validUntil` is checked against. */
  now?: () => number;
}

/**
 * Resolves the signed-in bannerlordcoop.com member to their subscription row and current editor
 * tier. The row is keyed by Patreon user ID, so editor claims and character IDs recorded before this
 * sign-in method still apply.
 */
export async function currentEditorSession(dependencies: EditorSessionDependencies = {}): Promise<EditorSession> {
  const { lookupMember = currentWebsiteMember, findOrCreate = findOrCreatePatreonSubscriber, now = Date.now } = dependencies;
  const access = editorAccess(await lookupMember(), now());
  if (access.state !== 'granted') return access;
  const subscriber = await findOrCreate({ subscriberId: access.patreonUserId, email: access.email });
  return { state: 'ready', subscriber, editorTier: access.editorTier };
}
