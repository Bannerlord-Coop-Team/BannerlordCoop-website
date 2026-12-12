import 'server-only';
import { processSubscriberNpcDisables, type NpcDisableSummary } from '../npc-disable';
import { processSubscriberNpcEnables } from '../npc-enable';
import { processSubscriberLordDisables, type LordDisableSummary } from '../lord-disable';
import { processSubscriberLordEnables } from '../lord-enable';
import { activateSubscriber, deactivateSubscriber } from '../subscribers';
import {
  processSubscriberWandererDisables,
  type WandererDisableSummary,
} from '../wanderer-disable';
import { processSubscriberWandererEnables } from '../wanderer-enable';
import type { NormalizedSubscriptionEvent } from './types';

export async function applySubscriptionEvent(
  event: NormalizedSubscriptionEvent,
): Promise<
  { state: 'active' }
  | {
      state: 'inactive';
      deactivated: number;
      npcDisables: NpcDisableSummary;
      wandererDisables: WandererDisableSummary;
      lordDisables: LordDisableSummary;
    }
> {
  if (event.active) {
    const subscriber = await activateSubscriber({
      platform: event.platform,
      subscriberId: event.subscriberId,
      email: event.subscriberEmail,
      tierId: event.tierId,
      tierTitle: event.tierTitle,
      // undefined leaves the stored amount alone (the website login sync does not know it).
      monthlyAmount: event.monthlyAmount,
    });
    await processSubscriberNpcEnables([subscriber]);
    await processSubscriberWandererEnables([subscriber]);
    await processSubscriberLordEnables([subscriber]);
    return { state: 'active' };
  }

  const deactivated = await deactivateSubscriber({
    platform: event.platform,
    subscriberId: event.subscriberId,
    email: event.subscriberEmail,
    tierId: event.tierId,
    tierTitle: event.tierTitle,
    monthlyAmount: null,
  });
  const npcDisables = await processSubscriberNpcDisables(deactivated);
  const wandererDisables = await processSubscriberWandererDisables(deactivated);
  const lordDisables = await processSubscriberLordDisables(deactivated);
  return {
    state: 'inactive',
    deactivated: deactivated.length,
    npcDisables,
    wandererDisables,
    lordDisables,
  };
}
