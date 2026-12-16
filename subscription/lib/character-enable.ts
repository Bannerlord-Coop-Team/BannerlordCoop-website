import 'server-only';
import { EDITOR_TABS, type EditorTab } from './editor-tabs';
import { enableCharacterPullRequest } from './github';
import { subscriberCharacterIds } from './identity';
import {
  editorReenableState,
  recordEnableProcessed,
  subscriberHasClaimedEditor,
  type EditorReenableState,
  type SubscriberRow,
} from './subscribers';

export interface CharacterEnableDependencies {
  submitEnable?: typeof enableCharacterPullRequest;
  recordProcessed?: typeof recordEnableProcessed;
}

/** A claimed character the old lapse sync disabled and that has not been re-enabled since. */
function needsEnable(subscriber: SubscriberRow, editor: EditorTab, { disabledAt, enabledAt }: EditorReenableState): boolean {
  return subscriberHasClaimedEditor(subscriber, editor) && disabledAt !== null && enabledAt === null;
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
    const state = editorReenableState(subscriber, editor);
    if (!needsEnable(subscriber, editor, state)) continue;
    try {
      const { pullRequestUrl } = await submitEnable(editor, {
        ...subscriberCharacterIds(subscriber),
        disablePullRequestUrl: state.disablePullRequestUrl,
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
