import { createHash } from 'node:crypto';
import type { SubscriberRow } from './subscribers';

export type SubscriptionPlatform = 'patreon' | 'afdian' | 'boosty';

export function contributorReference(platform: SubscriptionPlatform, subscriberId: string): string {
  const digest = createHash('sha256')
    .update(`subscriber-reference:v1\0${platform}\0${subscriberId}`)
    .digest('hex')
    .slice(0, 16);
  return `${platform}-${digest}`;
}

export function isContributorReference(value: unknown): value is string {
  return typeof value === 'string' && /^(patreon|afdian|boosty)-[a-f0-9]{16}$/.test(value);
}

/** The 8-hex identifier inside every character ID of a subscription (NPC, Wanderer and Lord alike). */
export function subscriberCharacterIdentifier(subscriptionId: string): string {
  const normalized = subscriptionId.toLowerCase();
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(normalized)) {
    throw new TypeError('The subscriber row ID must be a UUID.');
  }
  return normalized.slice(0, 8);
}

/**
 * The member's public reference and character identifier. The editor page, the submission check and
 * the re-enable flow all derive them here, so they always agree for the same row.
 */
export function subscriberCharacterIds(
  subscriber: Pick<SubscriberRow, 'id' | 'platform' | 'subscriber_id'>,
): { userReference: string; characterIdentifier: string } {
  return {
    userReference: contributorReference(subscriber.platform, subscriber.subscriber_id),
    characterIdentifier: subscriberCharacterIdentifier(subscriber.id),
  };
}
