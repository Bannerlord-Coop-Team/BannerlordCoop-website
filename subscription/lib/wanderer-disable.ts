import 'server-only';
import { disableWandererPullRequest } from './github';
import { contributorReference, subscriberNpcIdentifier } from './identity';
import {
  listPendingWandererDisables,
  recordWandererDisableProcessed,
  type SubscriberAccessRow,
} from './subscribers';

export interface WandererDisableSummary {
  created: number;
  alreadyDisabled: number;
  failed: number;
}

interface WandererDisableDependencies {
  submitDisable?: typeof disableWandererPullRequest;
  recordProcessed?: typeof recordWandererDisableProcessed;
  listPending?: typeof listPendingWandererDisables;
}

export async function processSubscriberWandererDisables(
  subscribers: SubscriberAccessRow[],
  dependencies: WandererDisableDependencies = {},
): Promise<WandererDisableSummary> {
  const submitDisable = dependencies.submitDisable || disableWandererPullRequest;
  const recordProcessed = dependencies.recordProcessed || recordWandererDisableProcessed;
  const summary: WandererDisableSummary = { created: 0, alreadyDisabled: 0, failed: 0 };

  for (const subscriber of subscribers) {
    if (
      subscriber.is_active
      || !subscriber.has_claimed_wanderer_editor
      || subscriber.wanderer_disable_processed_at
      || !subscriber.subscriber_id
    ) {
      continue;
    }

    try {
      const result = await submitDisable({
        wandererIdentifier: subscriberNpcIdentifier(subscriber.id),
        userReference: contributorReference(subscriber.platform, subscriber.subscriber_id),
        enablePullRequestUrl: subscriber.wanderer_enable_pr_url,
      });
      await recordProcessed(subscriber.id, result.pullRequestUrl);
      if (result.alreadyDisabled) summary.alreadyDisabled += 1;
      else summary.created += 1;
    } catch (error) {
      summary.failed += 1;
      console.error(`[wanderer-disable] Could not disable Wanderer for subscription ${subscriber.id}.`, error);
    }
  }

  return summary;
}

export async function processPendingWandererDisables(
  dependencies: WandererDisableDependencies = {},
): Promise<WandererDisableSummary> {
  const listPending = dependencies.listPending || listPendingWandererDisables;
  return processSubscriberWandererDisables(await listPending(), dependencies);
}
