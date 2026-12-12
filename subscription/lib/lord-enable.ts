import 'server-only';
import { enableLordPullRequest } from './github';
import { contributorReference, subscriberNpcIdentifier } from './identity';
import {
  recordLordEnableProcessed,
  type SubscriberAccessRow,
} from './subscribers';

export interface LordEnableSummary {
  created: number;
  alreadyEnabled: number;
  failed: number;
}

interface LordEnableDependencies {
  submitEnable?: typeof enableLordPullRequest;
  recordProcessed?: typeof recordLordEnableProcessed;
}

export async function processSubscriberLordEnables(
  subscribers: SubscriberAccessRow[],
  dependencies: LordEnableDependencies = {},
): Promise<LordEnableSummary> {
  const submitEnable = dependencies.submitEnable || enableLordPullRequest;
  const recordProcessed = dependencies.recordProcessed || recordLordEnableProcessed;
  const summary: LordEnableSummary = { created: 0, alreadyEnabled: 0, failed: 0 };

  for (const subscriber of subscribers) {
    if (
      !subscriber.is_active
      || !subscriber.has_claimed_lord_editor
      || !subscriber.lord_disable_processed_at
      || subscriber.lord_enable_processed_at
      || !subscriber.subscriber_id
    ) {
      continue;
    }

    try {
      const result = await submitEnable({
        lordIdentifier: subscriberNpcIdentifier(subscriber.id),
        userReference: contributorReference(subscriber.platform, subscriber.subscriber_id),
        disablePullRequestUrl: subscriber.lord_disable_pr_url,
      });
      await recordProcessed(subscriber.id, result.pullRequestUrl);
      if (result.alreadyEnabled) summary.alreadyEnabled += 1;
      else summary.created += 1;
    } catch (error) {
      summary.failed += 1;
      console.error(`[lord-enable] Could not enable Lord for subscription ${subscriber.id}.`, error);
    }
  }

  return summary;
}
