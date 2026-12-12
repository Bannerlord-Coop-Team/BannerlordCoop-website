import type { SubscriptionPlatform } from '../identity';

export interface NormalizedSubscriptionEvent {
  platform: SubscriptionPlatform;
  subscriberId: string;
  providerUserId?: string;
  subscriberEmail: string | null;
  active: boolean;
  tierId?: string | null;
  tierTitle?: string | null;
  monthlyAmount?: number | null;
  eventId?: string;
}
