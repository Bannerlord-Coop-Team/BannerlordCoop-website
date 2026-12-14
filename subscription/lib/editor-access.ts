import { EDITOR_TABS, type EditorStatus, type EditorStatuses, type EditorTab } from './editor-tabs';
import type { PatreonEntitlement, WebsiteMember } from './website-auth';

export interface PatreonEditorTier {
  id: string;
  name: string;
  editors: readonly EditorTab[];
}

/**
 * The Bannerlord Coop Patreon tiers that open editors, lowest first. The landing page renders its
 * tier list from this table, so access and the page cannot disagree. These are the tier IDs the
 * Patreon allocation policy pins (`qualifyingTierIds` in docs/patreon-allocation-webhooks.md,
 * "Coordinated rollout"): a tier change there must update this table too.
 */
export const PATREON_EDITOR_TIERS: readonly PatreonEditorTier[] = [
  { id: '28995946', name: 'Veteran', editors: ['npc'] },
  { id: '28995952', name: 'Elite', editors: ['npc', 'wanderer'] },
  { id: '28995955', name: 'Noble', editors: ['npc', 'wanderer', 'lord'] },
];

/** The highest editor tier among a member's current Patreon tier IDs, or null when none opens an editor. */
export function bestPatreonEditorTier(tierIds: readonly string[]): PatreonEditorTier | null {
  return [...PATREON_EDITOR_TIERS].reverse().find(({ id }) => tierIds.includes(id)) ?? null;
}

/** Each editor's status for a member: locked above their tier, claimed once submitted, otherwise open. */
export function editorStatuses(tier: PatreonEditorTier, claimed: (editor: EditorTab) => boolean): EditorStatuses {
  const status = (editor: EditorTab): EditorStatus => {
    if (!tier.editors.includes(editor)) return 'locked';
    return claimed(editor) ? 'claimed' : 'open';
  };
  return Object.fromEntries(EDITOR_TABS.map(({ id }) => [id, status(id)])) as EditorStatuses;
}

/** A qualifying, still-valid, linked Patreon membership. Tier IDs then decide which editors open. */
export function patreonEntitlementIsCurrent(patreon: PatreonEntitlement, now = Date.now()): boolean {
  return patreon.linked
    && patreon.verification === 'qualifying'
    && patreon.validUntil !== null
    && Date.parse(patreon.validUntil) > now;
}

/** Every state that keeps a member out of the editors, or who to let in and at which tier. */
export type EditorAccess =
  | { state: 'signed_out' }
  | { state: 'impersonating' }
  | { state: 'unavailable' }
  | { state: 'patreon_not_linked' }
  | { state: 'no_qualifying_membership' }
  | { state: 'granted'; patreonUserId: string; email: string | null; editorTier: PatreonEditorTier };

/**
 * Decides editor access from the live website member. The tier comes from the Patreon entitlement on
 * every request and is never stored, so a lapsed or downgraded membership loses editor access on its
 * next request; characters it already submitted stay enabled.
 */
export function editorAccess(member: WebsiteMember, now = Date.now()): EditorAccess {
  if (member.state !== 'signed_in') return member;
  const { patreon } = member;
  if (!patreon.linked) return { state: 'patreon_not_linked' };

  const editorTier = bestPatreonEditorTier(patreon.tierIds);
  if (!patreonEntitlementIsCurrent(patreon, now) || !editorTier) return { state: 'no_qualifying_membership' };
  return { state: 'granted', patreonUserId: patreon.patreonUserId, email: member.email, editorTier };
}
