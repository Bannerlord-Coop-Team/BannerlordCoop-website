import 'server-only';
import { optionalEnv } from './env';
import { EDITOR_TABS, type EditorTab, type EditorTabAccess } from './editor-tabs';
import type { SubscriptionPlatform } from './identity';

// Veteran (28995946), Elite (28995952) and Noble (28995955) on the Bannerlord Coop Patreon campaign.
const DEFAULT_PATREON_TIER_IDS: Record<EditorTab, readonly string[]> = {
  npc: ['28995946', '28995952', '28995955'],
  wanderer: ['28995952', '28995955'],
  lord: ['28995955'],
};

const TIER_ENVIRONMENT_VARIABLES: Record<EditorTab, string> = {
  npc: 'PATREON_EDITOR_TIER_IDS',
  wanderer: 'PATREON_WANDERER_EDITOR_TIER_IDS',
  lord: 'PATREON_LORD_EDITOR_TIER_IDS',
};

interface EditorAccessSubscriber {
  platform: SubscriptionPlatform;
  tier_id: string | null;
}

export function configuredPatreonTierIds(editor: EditorTab): Set<string> {
  return new Set(
    optionalEnv(
      TIER_ENVIRONMENT_VARIABLES[editor],
      DEFAULT_PATREON_TIER_IDS[editor].join(','),
    )
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

/** Only Patreon memberships grant editor access; Boosty and Afdian rows are kept for history only. */
export function subscriberCanAccessEditor(
  subscriber: EditorAccessSubscriber,
  editor: EditorTab,
  eligiblePatreonTierIds: ReadonlySet<string> = configuredPatreonTierIds(editor),
): boolean {
  return subscriber.platform === 'patreon'
    && subscriber.tier_id !== null
    && eligiblePatreonTierIds.has(subscriber.tier_id);
}

export function subscriberEditorAccess(subscriber: EditorAccessSubscriber): EditorTabAccess {
  return {
    npc: subscriberCanAccessEditor(subscriber, 'npc'),
    wanderer: subscriberCanAccessEditor(subscriber, 'wanderer'),
    lord: subscriberCanAccessEditor(subscriber, 'lord'),
  };
}

/**
 * Picks the tier that opens the most editors from a member's current Patreon tier IDs, so a member
 * entitled to several tiers is stored with the highest one. Returns null when none opens an editor.
 */
export function bestPatreonEditorTier(tierIds: readonly string[]): string | null {
  for (const editor of [...EDITOR_TABS].reverse().map(({ id }) => id)) {
    const eligible = configuredPatreonTierIds(editor);
    const match = tierIds.find((tierId) => eligible.has(tierId));
    if (match) return match;
  }
  return null;
}
