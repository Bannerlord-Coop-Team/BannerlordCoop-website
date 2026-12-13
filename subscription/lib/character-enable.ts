import 'server-only';
import { EDITOR_TABS, type EditorTab } from './editor-tabs';
import { enableCharacterPullRequest } from './github';
import { contributorReference, subscriberNpcIdentifier } from './identity';
import { recordEnableProcessed, type SubscriberRow } from './subscribers';

export interface CharacterEnableDependencies {
  submitEnable?: typeof enableCharacterPullRequest;
  recordProcessed?: typeof recordEnableProcessed;
}

/** A claimed character the old lapse sync disabled and that has not been re-enabled since. */
function needsEnable(subscriber: SubscriberRow, editor: EditorTab): boolean {
  return subscriber.is_active
    && subscriber[`has_claimed_${editor}_editor`]
    && subscriber[`${editor}_disable_processed_at`] !== null
    && subscriber[`${editor}_enable_processed_at`] === null;
}

/**
 * Opens a re-enable pull request for each of the member's characters that the old lapse sync
 * disabled. Rows without such a character return at once without calling GitHub. A failed enable is
 * logged and stays pending for the member's next visit to the editor.
 */
export async function reenableDisabledCharacters(
  subscriber: SubscriberRow,
  dependencies: CharacterEnableDependencies = {},
): Promise<{ enabled: EditorTab[]; failed: EditorTab[] }> {
  const submitEnable = dependencies.submitEnable || enableCharacterPullRequest;
  const recordProcessed = dependencies.recordProcessed || recordEnableProcessed;
  const result = { enabled: [] as EditorTab[], failed: [] as EditorTab[] };

  for (const { id: editor } of EDITOR_TABS) {
    if (!needsEnable(subscriber, editor)) continue;
    try {
      const { pullRequestUrl } = await submitEnable(editor, {
        characterIdentifier: subscriberNpcIdentifier(subscriber.id),
        userReference: contributorReference(subscriber.platform, subscriber.subscriber_id),
        disablePullRequestUrl: subscriber[`${editor}_disable_pr_url`],
      });
      await recordProcessed(editor, subscriber.id, pullRequestUrl);
      result.enabled.push(editor);
    } catch (error) {
      result.failed.push(editor);
      console.error(`[character-enable] Could not enable the ${editor} for subscription ${subscriber.id}.`, error);
    }
  }
  return result;
}
