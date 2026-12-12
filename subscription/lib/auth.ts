import 'server-only';
import { bestPatreonEditorTier } from './editor-access';
import { normalizeSubscriberEmail } from './email-address';
import { findSubscriberByIdentity, type SubscriberEditorAccessRow } from './subscribers';
import { applySubscriptionEvent } from './webhooks/persist';
import { currentWebsiteMember, patreonEntitlementIsCurrent, type PatreonEntitlement } from './website-auth';

export type EditorSession =
  | { state: 'signed_out' }
  | { state: 'impersonating' }
  | { state: 'unavailable' }
  | { state: 'patreon_not_linked' }
  | { state: 'no_qualifying_membership'; patreon: PatreonEntitlement }
  | { state: 'ready'; subscriber: SubscriberEditorAccessRow };

/**
 * Resolves the signed-in bannerlordcoop.com member to their Patreon subscription row. The row is keyed
 * by Patreon user ID, so editor claims and character IDs recorded before this sign-in method still apply.
 * A current membership activates or updates the row (which also re-enables previously disabled
 * characters); a lapsed one is left to the daily Patreon reconciliation, which disables characters.
 */
export async function currentEditorSession(): Promise<EditorSession> {
  const member = await currentWebsiteMember();
  if (member.state !== 'signed_in') return member;
  const { patreon } = member;
  if (!patreon.linked || !patreon.patreonUserId) return { state: 'patreon_not_linked' };

  const tierId = bestPatreonEditorTier(patreon.tierIds);
  if (!patreonEntitlementIsCurrent(patreon) || !tierId) return { state: 'no_qualifying_membership', patreon };

  const email = normalizeSubscriberEmail(member.email);
  let subscriber = await findSubscriberByIdentity('patreon', patreon.patreonUserId);
  if (
    !subscriber
    || !subscriber.is_active
    || subscriber.tier_id !== tierId
    || (email !== null && subscriber.subscriber_email !== email)
  ) {
    await applySubscriptionEvent({
      platform: 'patreon',
      subscriberId: patreon.patreonUserId,
      subscriberEmail: email,
      active: true,
      tierId,
    });
    subscriber = await findSubscriberByIdentity('patreon', patreon.patreonUserId);
  }
  if (!subscriber?.is_active) return { state: 'unavailable' };
  return { state: 'ready', subscriber };
}
