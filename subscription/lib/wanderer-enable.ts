import 'server-only';
import { enableWandererPullRequest } from './github';
import { contributorReference, subscriberNpcIdentifier } from './identity';
import {
  recordWandererEnableProcessed,
  type SubscriberAccessRow,
} from './subscribers';

export interface WandererEnableSummary {
  created: number;
  alreadyEnabled: number;
  failed: number;
}

interface WandererEnableDependencies {
  submitEnable?: typeof enableWandererPullRequest;
  recordProcessed?: typeof recordWandererEnableProcessed;
}

export async function processSubscriberWandererEnables(
  subscribers: SubscriberAccessRow[],
  dependencies: WandererEnableDependencies = {},
): Promise<WandererEnableSummary> {
  const submitEnable = dependencies.submitEnable || enableWandererPullRequest;
  const recordProcessed = dependencies.recordProcessed || recordWandererEnableProcessed;
  const summary: WandererEnableSummary = { created: 0, alreadyEnabled: 0, failed: 0 };

  for (const subscriber of subscribers) {
    if (
      !subscriber.is_active
      || !subscriber.has_claimed_wanderer_editor
      || !subscriber.wanderer_disable_processed_at
      || subscriber.wanderer_enable_processed_at
      || !subscriber.subscriber_id
    ) {
      continue;
    }

    try {
      const result = await submitEnable({
        wandererIdentifier: subscriberNpcIdentifier(subscriber.id),
        userReference: contributorReference(subscriber.platform, subscriber.subscriber_id),
        disablePullRequestUrl: subscriber.wanderer_disable_pr_url,
      });
      await recordProcessed(subscriber.id, result.pullRequestUrl);
      if (result.alreadyEnabled) summary.alreadyEnabled += 1;
      else summary.created += 1;
    } catch (error) {
      summary.failed += 1;
      console.error(`[wanderer-enable] Could not enable Wanderer for subscription ${subscriber.id}.`, error);
    }
  }

  return summary;
}
