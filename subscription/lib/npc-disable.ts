import 'server-only';
import { disableFixedTownNpcPullRequest } from './github';
import { contributorReference, subscriberNpcIdentifier } from './identity';
import {
  listPendingNpcDisables,
  recordNpcDisableProcessed,
  type SubscriberAccessRow,
} from './subscribers';

export interface NpcDisableSummary {
  created: number;
  alreadyDisabled: number;
  failed: number;
}

interface NpcDisableDependencies {
  submitDisable?: typeof disableFixedTownNpcPullRequest;
  recordProcessed?: typeof recordNpcDisableProcessed;
  listPending?: typeof listPendingNpcDisables;
}

export async function processSubscriberNpcDisables(
  subscribers: SubscriberAccessRow[],
  dependencies: NpcDisableDependencies = {},
): Promise<NpcDisableSummary> {
  const submitDisable = dependencies.submitDisable || disableFixedTownNpcPullRequest;
  const recordProcessed = dependencies.recordProcessed || recordNpcDisableProcessed;
  const summary: NpcDisableSummary = { created: 0, alreadyDisabled: 0, failed: 0 };

  for (const subscriber of subscribers) {
    if (
      subscriber.is_active
      || !subscriber.has_claimed_npc_editor
      || subscriber.npc_disable_processed_at
      || !subscriber.subscriber_id
    ) {
      continue;
    }

    try {
      const result = await submitDisable({
        npcIdentifier: subscriberNpcIdentifier(subscriber.id),
        userReference: contributorReference(subscriber.platform, subscriber.subscriber_id),
        enablePullRequestUrl: subscriber.npc_enable_pr_url,
      });
      await recordProcessed(subscriber.id, result.pullRequestUrl);
      if (result.alreadyDisabled) summary.alreadyDisabled += 1;
      else summary.created += 1;
    } catch (error) {
      summary.failed += 1;
      console.error(`[npc-disable] Could not disable NPC for subscription ${subscriber.id}.`, error);
    }
  }

  return summary;
}

export async function processPendingNpcDisables(
  dependencies: NpcDisableDependencies = {},
): Promise<NpcDisableSummary> {
  const listPending = dependencies.listPending || listPendingNpcDisables;
  return processSubscriberNpcDisables(await listPending(), dependencies);
}
