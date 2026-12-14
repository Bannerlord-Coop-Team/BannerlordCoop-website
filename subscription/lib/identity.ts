import { createHash } from 'node:crypto';
import { AppError } from './errors';
import type { SubscriberRow } from './subscribers';

/** The 8 lowercase hex characters subscriberCharacterIdentifier takes from the row UUID. */
const CHARACTER_IDENTIFIER = /^[a-f0-9]{8}$/;

export type SubscriptionPlatform = 'patreon' | 'afdian' | 'boosty';

/**
 * The public reference for a subscriber: `<platform>-` plus the first 16 hex characters of a SHA-256 over
 * a versioned prefix, the platform and the subscriber ID. It appears in branch names and PR titles, so it
 * is hashed rather than exposing the platform's own ID; the `v1` prefix means changing the scheme changes
 * every reference, so it must stay fixed for existing members.
 */
export function contributorReference(platform: SubscriptionPlatform, subscriberId: string): string {
  const digest = createHash('sha256')
    .update(`subscriber-reference:v1\0${platform}\0${subscriberId}`)
    .digest('hex')
    .slice(0, 16);
  return `${platform}-${digest}`;
}

/** Whether `value` has the exact shape contributorReference produces: a known platform, a dash and 16 lowercase hex. */
export function isContributorReference(value: unknown): value is string {
  return typeof value === 'string' && /^(patreon|afdian|boosty)-[a-f0-9]{16}$/.test(value);
}

/** Rejects a character identifier that is not the 8 lowercase hex characters this module derives. */
export function assertCharacterIdentifier(characterIdentifier: unknown): asserts characterIdentifier is string {
  if (typeof characterIdentifier !== 'string' || !CHARACTER_IDENTIFIER.test(characterIdentifier)) {
    throw new AppError(400, 'invalid_character_identifier', 'The subscriber character identifier is invalid.');
  }
}

/**
 * Rejects a contributor reference or character identifier that is not in the format this module
 * derives. Every path that builds a character ID or a branch name from them checks here first.
 */
export function assertCharacterInput(userReference: unknown, characterIdentifier: unknown): void {
  if (!isContributorReference(userReference)) {
    throw new AppError(400, 'invalid_user_reference', 'userReference is invalid.');
  }
  assertCharacterIdentifier(characterIdentifier);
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
