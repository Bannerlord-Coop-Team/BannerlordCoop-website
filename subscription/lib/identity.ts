import { createHash } from 'node:crypto';

export type SubscriptionPlatform = 'patreon' | 'afdian' | 'boosty';

export function isSubscriptionPlatform(value: unknown): value is SubscriptionPlatform {
  return value === 'patreon' || value === 'afdian' || value === 'boosty';
}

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

export function subscriberNpcIdentifier(subscriptionId: string): string {
  const normalized = subscriptionId.toLowerCase();
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(normalized)) {
    throw new TypeError('The subscriber row ID must be a UUID.');
  }
  return normalized.slice(0, 8);
}
