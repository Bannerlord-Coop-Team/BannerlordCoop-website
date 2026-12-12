import 'server-only';
import { disableLordPullRequest } from './github';
import { contributorReference, subscriberNpcIdentifier } from './identity';
import {
  listPendingLordDisables,
  recordLordDisableProcessed,
  type SubscriberAccessRow,
} from './subscribers';

export interface LordDisableSummary {
  created: number;
  alreadyDisabled: number;
  failed: number;
}

interface LordDisableDependencies {
  submitDisable?: typeof disableLordPullRequest;
  recordProcessed?: typeof recordLordDisableProcessed;
  listPending?: typeof listPendingLordDisables;
}

export async function processSubscriberLordDisables(
  subscribers: SubscriberAccessRow[],
  dependencies: LordDisableDependencies = {},
): Promise<LordDisableSummary> {
  const submitDisable = dependencies.submitDisable || disableLordPullRequest;
  const recordProcessed = dependencies.recordProcessed || recordLordDisableProcessed;
  const summary: LordDisableSummary = { created: 0, alreadyDisabled: 0, failed: 0 };

  for (const subscriber of subscribers) {
    if (
      subscriber.is_active
      || !subscriber.has_claimed_lord_editor
      || subscriber.lord_disable_processed_at
      || !subscriber.subscriber_id
    ) {
      continue;
    }

    try {
      const result = await submitDisable({
        lordIdentifier: subscriberNpcIdentifier(subscriber.id),
        userReference: contributorReference(subscriber.platform, subscriber.subscriber_id),
        enablePullRequestUrl: subscriber.lord_enable_pr_url,
      });
      await recordProcessed(subscriber.id, result.pullRequestUrl);
      if (result.alreadyDisabled) summary.alreadyDisabled += 1;
      else summary.created += 1;
    } catch (error) {
      summary.failed += 1;
      console.error(`[lord-disable] Could not disable Lord for subscription ${subscriber.id}.`, error);
    }
  }

  return summary;
}

export async function processPendingLordDisables(
  dependencies: LordDisableDependencies = {},
): Promise<LordDisableSummary> {
  const listPending = dependencies.listPending || listPendingLordDisables;
  return processSubscriberLordDisables(await listPending(), dependencies);
}
