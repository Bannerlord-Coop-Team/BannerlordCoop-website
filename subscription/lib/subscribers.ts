import 'server-only';
import { getDb, type SqlDatabase } from './db';
import { editorLabel, type EditorTab, type EditorTabClaims } from './editor-tabs';
import { normalizeSubscriberEmail } from './email-address';
import { AppError } from './errors';
import type { SubscriptionPlatform } from './identity';

/**
 * The app-owned state of one subscription: the UUID behind character IDs, which editors were
 * claimed, and the re-enable lifecycle of characters the old lapse sync disabled. Patreon tier
 * membership is not read from here; it comes live from the website on every request.
 */
export interface SubscriberRow {
  id: string;
  platform: SubscriptionPlatform;
  subscriber_email: string;
  subscriber_id: string;
  is_active: boolean;
  has_claimed_npc_editor: boolean;
  has_claimed_wanderer_editor: boolean;
  has_claimed_lord_editor: boolean;
  npc_disable_pr_url: string | null;
  npc_disable_processed_at: string | null;
  npc_enable_processed_at: string | null;
  wanderer_disable_pr_url: string | null;
  wanderer_disable_processed_at: string | null;
  wanderer_enable_processed_at: string | null;
  lord_disable_pr_url: string | null;
  lord_disable_processed_at: string | null;
  lord_enable_processed_at: string | null;
}

const SUBSCRIBER_COLUMNS = [
  'id', 'platform', 'subscriber_email', 'subscriber_id', 'is_active',
  'has_claimed_npc_editor', 'has_claimed_wanderer_editor', 'has_claimed_lord_editor',
  'npc_disable_pr_url', 'npc_disable_processed_at', 'npc_enable_processed_at',
  'wanderer_disable_pr_url', 'wanderer_disable_processed_at', 'wanderer_enable_processed_at',
  'lord_disable_pr_url', 'lord_disable_processed_at', 'lord_enable_processed_at',
].join(',');
export const MISSING_SUBSCRIBER_EMAIL = 'no email';

const EDITOR_CLAIM_COLUMNS = {
  npc: 'has_claimed_npc_editor',
  wanderer: 'has_claimed_wanderer_editor',
  lord: 'has_claimed_lord_editor',
} as const satisfies Record<EditorTab, keyof SubscriberRow>;

const BOOLEAN_COLUMNS = ['is_active', ...Object.values(EDITOR_CLAIM_COLUMNS)] as const;

export function subscriberEditorClaims(subscriber: SubscriberRow): EditorTabClaims {
  return {
    npc: subscriber.has_claimed_npc_editor,
    wanderer: subscriber.has_claimed_wanderer_editor,
    lord: subscriber.has_claimed_lord_editor,
  };
}

export function subscriberHasClaimedEditor(subscriber: SubscriberRow, editor: EditorTab): boolean {
  return subscriber[EDITOR_CLAIM_COLUMNS[editor]];
}

export function editorAlreadyClaimed(editor: EditorTab): AppError {
  return new AppError(
    409,
    'editor_already_claimed',
    `That membership has already been used to submit a ${editorLabel(editor)}.`,
  );
}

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

async function findByIdentity(
  db: SqlDatabase,
  platform: SubscriptionPlatform,
  subscriberId: string,
): Promise<SubscriberRow | null> {
  return queryFirst<SubscriberRow>(
    db,
    'Could not read subscriber access.',
    `SELECT ${SUBSCRIBER_COLUMNS} FROM user_subscriptions WHERE platform = ? AND subscriber_id = ?`,
    platform,
    subscriberId,
  );
}

export async function findSubscriberByIdentity(
  platform: SubscriptionPlatform,
  subscriberId: string,
  db: SqlDatabase = getDb(),
): Promise<SubscriberRow | null> {
  return findByIdentity(db, platform, subscriberId.trim());
}

/**
 * Returns the active row for a Patreon member with a current editor tier, creating it on first
 * sign-in. An existing row keyed by the same Patreon user ID keeps its UUID and claims; a row the
 * old lapse sync deactivated is reactivated. Writes only when something changes.
 */
export async function activatePatreonSubscriber(
  input: { subscriberId: string; email: string | null },
  db: SqlDatabase = getDb(),
): Promise<SubscriberRow> {
  const subscriberId = input.subscriberId.trim();
  if (subscriberId.length === 0 || subscriberId.length > 200) {
    throw new AppError(400, 'invalid_subscriber', 'A valid subscriber ID is required.');
  }
  const email = normalizeSubscriberEmail(input.email);

  const existing = await findByIdentity(db, 'patreon', subscriberId);
  if (existing) {
    if (existing.is_active && (email === null || existing.subscriber_email === email)) return existing;
    const updated = await queryFirst<SubscriberRow>(
      db,
      'Could not activate subscriber access.',
      `UPDATE user_subscriptions SET is_active = 1, subscriber_email = ? WHERE id = ? RETURNING ${SUBSCRIBER_COLUMNS}`,
      email ?? existing.subscriber_email,
      existing.id,
    );
    if (!updated) throw new AppError(500, 'database_error', 'Could not activate subscriber access.');
    return updated;
  }

  const inserted = await queryFirst<SubscriberRow>(
    db,
    'Could not create subscriber access.',
    `INSERT INTO user_subscriptions (id, platform, subscriber_email, subscriber_id, is_active)
     VALUES (?, 'patreon', ?, ?, 1)
     ON CONFLICT (platform, subscriber_id) DO NOTHING
     RETURNING ${SUBSCRIBER_COLUMNS}`,
    crypto.randomUUID(),
    email ?? MISSING_SUBSCRIBER_EMAIL,
    subscriberId,
  );
  if (inserted) return inserted;
  // Another request created the row first.
  const raced = await findByIdentity(db, 'patreon', subscriberId);
  if (raced) return raced;
  throw new AppError(500, 'database_error', 'Could not create subscriber access.');
}

/**
 * Records the re-enable PR for a character the old lapse sync disabled, once per disable, and clears
 * the disable pair. Returns false when there was nothing to record.
 */
export async function recordEnableProcessed(
  editor: EditorTab,
  id: string,
  pullRequestUrl: string | null,
  db: SqlDatabase = getDb(),
): Promise<boolean> {
  const row = await queryFirst<{ id: string }>(
    db,
    `Could not record the ${editorLabel(editor)} enable request.`,
    `UPDATE user_subscriptions
     SET ${editor}_enable_pr_url = ?, ${editor}_enable_processed_at = ?,
         ${editor}_disable_pr_url = NULL, ${editor}_disable_processed_at = NULL
     WHERE id = ? AND ${editor}_enable_processed_at IS NULL AND ${editor}_disable_processed_at IS NOT NULL
     RETURNING id`,
    pullRequestUrl,
    new Date().toISOString(),
    id,
  );
  return row !== null;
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

/**
 * Claims the editor, runs the submission, and releases the claim again if the submission fails, so
 * a GitHub error never uses up a member's one character. A failed release is logged and the
 * submission's own error is rethrown.
 */
export async function withEditorClaim<T>(
  id: string,
  editor: EditorTab,
  submit: () => Promise<T>,
  db: SqlDatabase = getDb(),
): Promise<T> {
  if (!(await claimSubscriberEditor(id, editor, db))) throw editorAlreadyClaimed(editor);
  try {
    return await submit();
  } catch (error) {
    await releaseSubscriberEditorClaim(id, editor, db).catch((releaseError: unknown) => {
      console.error('Could not release a failed subscriber editor claim.', releaseError);
    });
    throw error;
  }
}
