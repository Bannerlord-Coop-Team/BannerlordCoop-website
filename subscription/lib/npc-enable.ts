import 'server-only';
import { enableFixedTownNpcPullRequest } from './github';
import { contributorReference, subscriberNpcIdentifier } from './identity';
import {
  recordNpcEnableProcessed,
  type SubscriberAccessRow,
} from './subscribers';

export interface NpcEnableSummary {
  created: number;
  alreadyEnabled: number;
  failed: number;
}

interface NpcEnableDependencies {
  submitEnable?: typeof enableFixedTownNpcPullRequest;
  recordProcessed?: typeof recordNpcEnableProcessed;
}

export async function processSubscriberNpcEnables(
  subscribers: SubscriberAccessRow[],
  dependencies: NpcEnableDependencies = {},
): Promise<NpcEnableSummary> {
  const submitEnable = dependencies.submitEnable || enableFixedTownNpcPullRequest;
  const recordProcessed = dependencies.recordProcessed || recordNpcEnableProcessed;
  const summary: NpcEnableSummary = { created: 0, alreadyEnabled: 0, failed: 0 };

  for (const subscriber of subscribers) {
    if (
      !subscriber.is_active
      || !subscriber.has_claimed_npc_editor
      || !subscriber.npc_disable_processed_at
      || subscriber.npc_enable_processed_at
      || !subscriber.subscriber_id
    ) {
      continue;
    }

    try {
      const result = await submitEnable({
        npcIdentifier: subscriberNpcIdentifier(subscriber.id),
        userReference: contributorReference(subscriber.platform, subscriber.subscriber_id),
        disablePullRequestUrl: subscriber.npc_disable_pr_url,
      });
      await recordProcessed(subscriber.id, result.pullRequestUrl);
      if (result.alreadyEnabled) summary.alreadyEnabled += 1;
      else summary.created += 1;
    } catch (error) {
      summary.failed += 1;
      console.error(`[npc-enable] Could not enable NPC for subscription ${subscriber.id}.`, error);
    }
  }

  return summary;
}
