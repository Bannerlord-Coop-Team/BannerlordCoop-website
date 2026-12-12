import 'server-only';
import { getDb, type SqlDatabase } from './db';
import { subscriberCanAccessEditor, subscriberEditorAccess } from './editor-access';
import { EDITOR_TABS, type EditorTab, type EditorTabClaims } from './editor-tabs';
import { normalizeSubscriberEmail } from './email-address';
import { AppError } from './errors';
import type { SubscriptionPlatform } from './identity';

export interface SubscriberEditorAccessRow {
  id: string;
  platform: SubscriptionPlatform;
  subscriber_email: string;
  subscriber_id: string | null;
  is_active: boolean;
  has_claimed_npc_editor: boolean;
  has_claimed_wanderer_editor: boolean;
  has_claimed_lord_editor: boolean;
  tier_id: string | null;
}

export interface SubscriberAccessRow extends SubscriberEditorAccessRow {
  npc_disable_pr_url: string | null;
  npc_disable_processed_at: string | null;
  npc_enable_pr_url: string | null;
  npc_enable_processed_at: string | null;
  wanderer_disable_pr_url: string | null;
  wanderer_disable_processed_at: string | null;
  wanderer_enable_pr_url: string | null;
  wanderer_enable_processed_at: string | null;
  lord_disable_pr_url: string | null;
  lord_disable_processed_at: string | null;
  lord_enable_pr_url: string | null;
  lord_enable_processed_at: string | null;
  tier_title: string | null;
  amount_sub: number | null;
  afdian_access_sent_at: string | null;
  created_at: string;
}

const SUBSCRIBER_COLUMNS =
  'id,platform,subscriber_email,subscriber_id,is_active,has_claimed_npc_editor,has_claimed_wanderer_editor,has_claimed_lord_editor,npc_disable_pr_url,npc_disable_processed_at,npc_enable_pr_url,npc_enable_processed_at,wanderer_disable_pr_url,wanderer_disable_processed_at,wanderer_enable_pr_url,wanderer_enable_processed_at,lord_disable_pr_url,lord_disable_processed_at,lord_enable_pr_url,lord_enable_processed_at,tier_id,tier_title,amount_sub,afdian_access_sent_at,created_at';
const EDITOR_ACCESS_COLUMNS =
  'id,platform,subscriber_email,subscriber_id,is_active,has_claimed_npc_editor,has_claimed_wanderer_editor,has_claimed_lord_editor,tier_id';
export const MISSING_SUBSCRIBER_EMAIL = 'no email';

const EDITOR_CLAIM_COLUMNS = {
  npc: 'has_claimed_npc_editor',
  wanderer: 'has_claimed_wanderer_editor',
  lord: 'has_claimed_lord_editor',
} as const satisfies Record<EditorTab, keyof SubscriberAccessRow>;

interface SubscriptionDetailsInput {
  tierId?: string | null;
  tierTitle?: string | null;
  monthlyAmount?: number | null;
}

interface SubscriberStateInput extends SubscriptionDetailsInput {
  platform: SubscriptionPlatform;
  subscriberId: string;
  email: string | null;
}

function subscriptionDetails(input: SubscriptionDetailsInput): Record<string, string | number | null> {
  const details: Record<string, string | number | null> = {};
  if (input.tierId !== undefined) details.tier_id = input.tierId;
  if (input.tierTitle !== undefined) details.tier_title = input.tierTitle;
  if (input.monthlyAmount !== undefined) details.amount_sub = input.monthlyAmount;
  return details;
}

export function subscriberMeetsEditorTier(
  subscriber: SubscriberEditorAccessRow,
  eligiblePatreonTierIds?: ReadonlySet<string>,
): boolean {
  return subscriberCanAccessEditor(subscriber, 'npc', eligiblePatreonTierIds);
}

export function subscriberEditorClaims(subscriber: SubscriberEditorAccessRow): EditorTabClaims {
  return {
    npc: subscriber.has_claimed_npc_editor,
    wanderer: subscriber.has_claimed_wanderer_editor,
    lord: subscriber.has_claimed_lord_editor,
  };
}

export function subscriberHasClaimedEditor(
  subscriber: SubscriberEditorAccessRow,
  editor: EditorTab,
): boolean {
  return subscriber[EDITOR_CLAIM_COLUMNS[editor]] as boolean;
}

export function subscriberHasAvailableEditor(subscriber: SubscriberEditorAccessRow): boolean {
  const access = subscriberEditorAccess(subscriber);
  return EDITOR_TABS.some(
    ({ id }) => access[id] && !subscriberHasClaimedEditor(subscriber, id),
  );
}

function validSubscriberId(value: string): boolean {
  return value.length > 0 && value.length <= 200;
}

const BOOLEAN_COLUMNS = [
  'is_active',
  'has_claimed_npc_editor',
  'has_claimed_wanderer_editor',
  'has_claimed_lord_editor',
] as const;

type DatabaseRow = Record<string, unknown>;

function fromDatabaseRow<T>(row: DatabaseRow): T {
  const converted: DatabaseRow = { ...row };
  for (const column of BOOLEAN_COLUMNS) {
    if (column in converted) converted[column] = Boolean(converted[column]);
  }
  return converted as T;
}

function databaseError(message: string, cause: unknown): AppError {
  return new AppError(500, 'database_error', message, { cause });
}

async function queryFirst<T>(
  db: SqlDatabase,
  message: string,
  sql: string,
  ...values: unknown[]
): Promise<T | null> {
  try {
    const row = await db.prepare(sql).bind(...values).first<DatabaseRow>();
    return row ? fromDatabaseRow<T>(row) : null;
  } catch (error) {
    throw databaseError(message, error);
  }
}

async function queryAll<T>(
  db: SqlDatabase,
  message: string,
  sql: string,
  ...values: unknown[]
): Promise<T[]> {
  try {
    const { results } = await db.prepare(sql).bind(...values).all<DatabaseRow>();
    return (results || []).map((row) => fromDatabaseRow<T>(row));
  } catch (error) {
    throw databaseError(message, error);
  }
}

function assignments(values: Record<string, unknown>): { sql: string; params: unknown[] } {
  const entries = Object.entries(values);
  return {
    sql: entries.map(([column]) => `${column} = ?`).join(', '),
    params: entries.map(([, value]) => (typeof value === 'boolean' ? Number(value) : value)),
  };
}

function now(): string {
  return new Date().toISOString();
}

async function findByIdentity(
  db: SqlDatabase,
  platform: SubscriptionPlatform,
  subscriberId: string,
): Promise<SubscriberAccessRow | null> {
  return queryFirst<SubscriberAccessRow>(
    db,
    'Could not read subscriber access.',
    `SELECT ${SUBSCRIBER_COLUMNS} FROM user_subscriptions WHERE platform = ? AND subscriber_id = ?`,
    platform,
    subscriberId,
  );
}

export async function activateSubscriber(
  input: SubscriberStateInput,
  db: SqlDatabase = getDb(),
): Promise<SubscriberAccessRow> {
  const subscriberId = input.subscriberId.trim();
  if (!validSubscriberId(subscriberId)) {
    throw new AppError(400, 'invalid_subscriber', 'A valid subscriber ID is required.');
  }

  const existing = await findByIdentity(db, input.platform, subscriberId);
  const email = normalizeSubscriberEmail(input.email)
    || normalizeSubscriberEmail(existing?.subscriber_email)
    || MISSING_SUBSCRIBER_EMAIL;
  if (existing) {
    const update = assignments({
      subscriber_email: email,
      is_active: true,
      ...subscriptionDetails(input),
    });
    const updated = await queryFirst<SubscriberAccessRow>(
      db,
      'Could not activate subscriber access.',
      `UPDATE user_subscriptions SET ${update.sql} WHERE id = ? RETURNING ${SUBSCRIBER_COLUMNS}`,
      ...update.params,
      existing.id,
    );
    if (!updated) throw new AppError(500, 'database_error', 'Could not activate subscriber access.');
    return updated;
  }

  const inserted = await queryFirst<SubscriberAccessRow>(
    db,
    'Could not create subscriber access.',
    `INSERT INTO user_subscriptions
       (id, platform, subscriber_email, subscriber_id, is_active, tier_id, tier_title, amount_sub)
     VALUES (?, ?, ?, ?, 1, ?, ?, ?)
     ON CONFLICT (platform, subscriber_id) DO NOTHING
     RETURNING ${SUBSCRIBER_COLUMNS}`,
    crypto.randomUUID(),
    input.platform,
    email,
    subscriberId,
    input.tierId ?? null,
    input.tierTitle ?? null,
    input.monthlyAmount ?? null,
  );
  if (inserted) return inserted;
  // Another request created the row first.
  const raced = await findByIdentity(db, input.platform, subscriberId);
  if (raced) return raced;
  throw new AppError(500, 'database_error', 'Could not create subscriber access.');
}

export async function deactivateSubscriber(
  input: SubscriptionDetailsInput & {
    platform: SubscriptionPlatform;
    subscriberId?: string | null;
    email?: string | null;
  },
  db: SqlDatabase = getDb(),
): Promise<SubscriberAccessRow[]> {
  const subscriberId = input.subscriberId?.trim();
  const email = normalizeSubscriberEmail(input.email);
  if (!subscriberId && !email) {
    throw new AppError(400, 'invalid_subscriber', 'A subscriber ID or email is required.');
  }

  const update = assignments({ is_active: false, ...subscriptionDetails(input) });
  const identityColumn = subscriberId ? 'subscriber_id' : 'subscriber_email';
  return queryAll<SubscriberAccessRow>(
    db,
    'Could not deactivate subscriber access.',
    `UPDATE user_subscriptions SET ${update.sql}
     WHERE platform = ? AND ${identityColumn} = ?
     RETURNING ${SUBSCRIBER_COLUMNS}`,
    ...update.params,
    input.platform,
    subscriberId || email,
  );
}

type LifecycleEditor = 'npc' | 'wanderer' | 'lord';

const LIFECYCLE_LABELS: Record<LifecycleEditor, string> = {
  npc: 'NPC',
  wanderer: 'Wanderer',
  lord: 'Lord',
};

async function listPendingDisables(db: SqlDatabase, editor: LifecycleEditor): Promise<SubscriberAccessRow[]> {
  const rows = await queryAll<SubscriberAccessRow>(
    db,
    `Could not list pending ${LIFECYCLE_LABELS[editor]} disables.`,
    `SELECT ${SUBSCRIBER_COLUMNS} FROM user_subscriptions
     WHERE is_active = 0 AND has_claimed_${editor}_editor = 1 AND ${editor}_disable_processed_at IS NULL`,
  );
  return rows.filter(({ subscriber_id }) => Boolean(subscriber_id));
}

async function recordDisableProcessed(
  db: SqlDatabase,
  editor: LifecycleEditor,
  id: string,
  pullRequestUrl: string | null,
): Promise<boolean> {
  const row = await queryFirst<{ id: string }>(
    db,
    `Could not record the ${LIFECYCLE_LABELS[editor]} disable request.`,
    `UPDATE user_subscriptions
     SET ${editor}_disable_pr_url = ?, ${editor}_disable_processed_at = ?,
         ${editor}_enable_pr_url = NULL, ${editor}_enable_processed_at = NULL
     WHERE id = ? AND ${editor}_disable_processed_at IS NULL
     RETURNING id`,
    pullRequestUrl,
    now(),
    id,
  );
  return row !== null;
}

async function recordEnableProcessed(
  db: SqlDatabase,
  editor: LifecycleEditor,
  id: string,
  pullRequestUrl: string | null,
): Promise<boolean> {
  const row = await queryFirst<{ id: string }>(
    db,
    `Could not record the ${LIFECYCLE_LABELS[editor]} enable request.`,
    `UPDATE user_subscriptions
     SET ${editor}_enable_pr_url = ?, ${editor}_enable_processed_at = ?,
         ${editor}_disable_pr_url = NULL, ${editor}_disable_processed_at = NULL
     WHERE id = ? AND ${editor}_enable_processed_at IS NULL AND ${editor}_disable_processed_at IS NOT NULL
     RETURNING id`,
    pullRequestUrl,
    now(),
    id,
  );
  return row !== null;
}

export async function listPendingNpcDisables(db: SqlDatabase = getDb()): Promise<SubscriberAccessRow[]> {
  return listPendingDisables(db, 'npc');
}

export async function recordNpcDisableProcessed(
  id: string,
  pullRequestUrl: string | null,
  db: SqlDatabase = getDb(),
): Promise<boolean> {
  return recordDisableProcessed(db, 'npc', id, pullRequestUrl);
}

export async function recordNpcEnableProcessed(
  id: string,
  pullRequestUrl: string | null,
  db: SqlDatabase = getDb(),
): Promise<boolean> {
  return recordEnableProcessed(db, 'npc', id, pullRequestUrl);
}

export async function listPendingWandererDisables(db: SqlDatabase = getDb()): Promise<SubscriberAccessRow[]> {
  return listPendingDisables(db, 'wanderer');
}

export async function recordWandererDisableProcessed(
  id: string,
  pullRequestUrl: string | null,
  db: SqlDatabase = getDb(),
): Promise<boolean> {
  return recordDisableProcessed(db, 'wanderer', id, pullRequestUrl);
}

export async function recordWandererEnableProcessed(
  id: string,
  pullRequestUrl: string | null,
  db: SqlDatabase = getDb(),
): Promise<boolean> {
  return recordEnableProcessed(db, 'wanderer', id, pullRequestUrl);
}

export async function listPendingLordDisables(db: SqlDatabase = getDb()): Promise<SubscriberAccessRow[]> {
  return listPendingDisables(db, 'lord');
}

export async function recordLordDisableProcessed(
  id: string,
  pullRequestUrl: string | null,
  db: SqlDatabase = getDb(),
): Promise<boolean> {
  return recordDisableProcessed(db, 'lord', id, pullRequestUrl);
}

export async function recordLordEnableProcessed(
  id: string,
  pullRequestUrl: string | null,
  db: SqlDatabase = getDb(),
): Promise<boolean> {
  return recordEnableProcessed(db, 'lord', id, pullRequestUrl);
}

export async function claimSubscriberEditor(
  id: string,
  editor: EditorTab,
  db: SqlDatabase = getDb(),
): Promise<boolean> {
  const claimColumn = EDITOR_CLAIM_COLUMNS[editor];
  const row = await queryFirst<{ id: string }>(
    db,
    'Could not record the editor claim.',
    `UPDATE user_subscriptions SET ${claimColumn} = 1
     WHERE id = ? AND is_active = 1 AND ${claimColumn} = 0
     RETURNING id`,
    id,
  );
  return row !== null;
}

export async function releaseSubscriberEditorClaim(
  id: string,
  editor: EditorTab,
  db: SqlDatabase = getDb(),
): Promise<void> {
  const claimColumn = EDITOR_CLAIM_COLUMNS[editor];
  try {
    await db
      .prepare(`UPDATE user_subscriptions SET ${claimColumn} = 0 WHERE id = ? AND ${claimColumn} = 1`)
      .bind(id)
      .run();
  } catch (error) {
    throw databaseError('Could not release the editor claim.', error);
  }
}

export async function findActiveSubscriberById(
  id: string,
  db: SqlDatabase = getDb(),
): Promise<SubscriberEditorAccessRow | null> {
  return queryFirst<SubscriberEditorAccessRow>(
    db,
    'Could not verify subscriber access.',
    `SELECT ${EDITOR_ACCESS_COLUMNS} FROM user_subscriptions WHERE id = ? AND is_active = 1`,
    id,
  );
}

export async function findSubscriberByIdentity(
  platform: SubscriptionPlatform,
  subscriberId: string,
  db: SqlDatabase = getDb(),
): Promise<SubscriberAccessRow | null> {
  return findByIdentity(db, platform, subscriberId.trim());
}
