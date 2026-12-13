import 'server-only';
import { bestPatreonEditorTier, type PatreonEditorTier } from './editor-access';
import { activatePatreonSubscriber, type SubscriberRow } from './subscribers';
import { currentWebsiteMember, patreonEntitlementIsCurrent, type PatreonEntitlement } from './website-auth';

export type EditorSession =
  | { state: 'signed_out' }
  | { state: 'impersonating' }
  | { state: 'unavailable' }
  | { state: 'patreon_not_linked' }
  | { state: 'no_qualifying_membership'; patreon: PatreonEntitlement }
  | { state: 'ready'; subscriber: SubscriberRow; editorTier: PatreonEditorTier };

/**
 * Resolves the signed-in bannerlordcoop.com member to their subscription row and current editor
 * tier. The tier comes from the live Patreon entitlement on every request and is never stored, so a
 * lapsed or downgraded membership loses editor access on its next request; characters it already
 * submitted stay enabled. The row is keyed by Patreon user ID, so editor claims and character IDs
 * recorded before this sign-in method still apply.
 */
export async function currentEditorSession(): Promise<EditorSession> {
  const member = await currentWebsiteMember();
  if (member.state !== 'signed_in') return member;
  const { patreon } = member;
  if (!patreon.linked || !patreon.patreonUserId) return { state: 'patreon_not_linked' };

  const editorTier = bestPatreonEditorTier(patreon.tierIds);
  if (!patreonEntitlementIsCurrent(patreon) || !editorTier) return { state: 'no_qualifying_membership', patreon };

  const subscriber = await activatePatreonSubscriber({ subscriberId: patreon.patreonUserId, email: member.email });
  return { state: 'ready', subscriber, editorTier };
}
