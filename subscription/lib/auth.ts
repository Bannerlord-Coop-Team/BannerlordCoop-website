import 'server-only';
import { bestPatreonEditorTier, type PatreonEditorTier } from './editor-access';
import { activatePatreonSubscriber, type SubscriberRow } from './subscribers';
import { currentWebsiteMember, patreonEntitlementIsCurrent, type PatreonEntitlement, type WebsiteMember } from './website-auth';

export type EditorSession =
  | { state: 'signed_out' }
  | { state: 'impersonating' }
  | { state: 'unavailable' }
  | { state: 'patreon_not_linked' }
  | { state: 'no_qualifying_membership'; patreon: PatreonEntitlement }
  | { state: 'ready'; subscriber: SubscriberRow; editorTier: PatreonEditorTier };

/** The access decision before the database: every non-ready session state, or who to let in and at which tier. */
export type EditorAccess =
  | Exclude<EditorSession, { state: 'ready' }>
  | { state: 'granted'; patreonUserId: string; email: string | null; editorTier: PatreonEditorTier };

/**
 * Decides editor access from the live website member. The tier comes from the Patreon entitlement on
 * every request and is never stored, so a lapsed or downgraded membership loses editor access on its
 * next request; characters it already submitted stay enabled.
 */
export function editorAccess(member: WebsiteMember, now = Date.now()): EditorAccess {
  if (member.state !== 'signed_in') return member;
  const { patreon } = member;
  if (!patreon.linked || !patreon.patreonUserId) return { state: 'patreon_not_linked' };

  const editorTier = bestPatreonEditorTier(patreon.tierIds);
  if (!patreonEntitlementIsCurrent(patreon, now) || !editorTier) return { state: 'no_qualifying_membership', patreon };
  return { state: 'granted', patreonUserId: patreon.patreonUserId, email: member.email, editorTier };
}

export interface EditorSessionDependencies {
  lookupMember?: typeof currentWebsiteMember;
  activate?: typeof activatePatreonSubscriber;
}

/**
 * Resolves the signed-in bannerlordcoop.com member to their subscription row and current editor
 * tier. The row is keyed by Patreon user ID, so editor claims and character IDs recorded before this
 * sign-in method still apply.
 */
export async function currentEditorSession(dependencies: EditorSessionDependencies = {}): Promise<EditorSession> {
  const { lookupMember = currentWebsiteMember, activate = activatePatreonSubscriber } = dependencies;
  const access = editorAccess(await lookupMember());
  if (access.state !== 'granted') return access;
  const subscriber = await activate({ subscriberId: access.patreonUserId, email: access.email });
  return { state: 'ready', subscriber, editorTier: access.editorTier };
}
