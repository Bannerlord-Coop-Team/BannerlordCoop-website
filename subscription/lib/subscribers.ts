import 'server-only';
import { getDb, type SqlDatabase } from './db';
import { editorLabel, type EditorTab } from './editor-tabs';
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
  has_claimed_npc_editor: boolean;
  has_claimed_wanderer_editor: boolean;
  has_claimed_lord_editor: boolean;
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
}

const SUBSCRIBER_COLUMNS = [
  'id', 'platform', 'subscriber_email', 'subscriber_id',
  'has_claimed_npc_editor', 'has_claimed_wanderer_editor', 'has_claimed_lord_editor',
  'npc_disable_pr_url', 'npc_disable_processed_at', 'npc_enable_pr_url', 'npc_enable_processed_at',
  'wanderer_disable_pr_url', 'wanderer_disable_processed_at', 'wanderer_enable_pr_url', 'wanderer_enable_processed_at',
  'lord_disable_pr_url', 'lord_disable_processed_at', 'lord_enable_pr_url', 'lord_enable_processed_at',
].join(',');
export const MISSING_SUBSCRIBER_EMAIL = 'no email';

const EDITOR_CLAIM_COLUMNS = {
  npc: 'has_claimed_npc_editor',
  wanderer: 'has_claimed_wanderer_editor',
  lord: 'has_claimed_lord_editor',
} as const satisfies Record<EditorTab, keyof SubscriberRow>;

const BOOLEAN_COLUMNS = Object.values(EDITOR_CLAIM_COLUMNS);

/** Where one editor's character stands in the re-enable lifecycle of the old lapse sync. */
export interface EditorReenableState {
  disablePullRequestUrl: string | null;
  disabledAt: string | null;
  enablePullRequestUrl: string | null;
  enabledAt: string | null;
}

const EDITOR_REENABLE_COLUMNS = {
  npc: {
    disablePullRequestUrl: 'npc_disable_pr_url',
    disabledAt: 'npc_disable_processed_at',
    enablePullRequestUrl: 'npc_enable_pr_url',
    enabledAt: 'npc_enable_processed_at',
  },
  wanderer: {
    disablePullRequestUrl: 'wanderer_disable_pr_url',
    disabledAt: 'wanderer_disable_processed_at',
    enablePullRequestUrl: 'wanderer_enable_pr_url',
    enabledAt: 'wanderer_enable_processed_at',
  },
  lord: {
    disablePullRequestUrl: 'lord_disable_pr_url',
    disabledAt: 'lord_disable_processed_at',
    enablePullRequestUrl: 'lord_enable_pr_url',
    enabledAt: 'lord_enable_processed_at',
  },
} as const satisfies Record<EditorTab, Record<keyof EditorReenableState, keyof SubscriberRow>>;

/** Whether this subscription has already used its one submission in the editor. */
export function subscriberHasClaimedEditor(subscriber: SubscriberRow, editor: EditorTab): boolean {
  return subscriber[EDITOR_CLAIM_COLUMNS[editor]];
}

/** The editor's disable and re-enable pull request URLs and timestamps, read from its own columns of the row. */
export function editorReenableState(subscriber: SubscriberRow, editor: EditorTab): EditorReenableState {
  const columns = EDITOR_REENABLE_COLUMNS[editor];
  return {
    disablePullRequestUrl: subscriber[columns.disablePullRequestUrl],
    disabledAt: subscriber[columns.disabledAt],
    enablePullRequestUrl: subscriber[columns.enablePullRequestUrl],
    enabledAt: subscriber[columns.enabledAt],
  };
}

/** The 409 editor_already_claimed error for a membership that already submitted in this editor. */
export function editorAlreadyClaimed(editor: EditorTab): AppError {
  return new AppError(
    409,
    'editor_already_claimed',
    `That membership has already been used to submit a ${editorLabel(editor)}.`,
  );
}

type DatabaseRow = Record<string, unknown>;

/** Casts a raw row to `T`, turning the claim columns into booleans because SQLite/D1 returns them as 0/1. */
function fromDatabaseRow<T>(row: DatabaseRow): T {
  const converted: DatabaseRow = { ...row };
  for (const column of BOOLEAN_COLUMNS) {
    if (column in converted) converted[column] = Boolean(converted[column]);
  }
  return converted as T;
}

/** A 500 database_error with `message`, keeping the driver error as its cause. */
function databaseError(message: string, cause: unknown): AppError {
  return new AppError(500, 'database_error', message, { cause });
}

/**
 * Runs one statement and returns its first row converted by fromDatabaseRow, or null when there is none.
 * Any driver failure becomes a 500 database_error with `message`.
 */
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

/** The subscription row for this Patreon user ID, or null when there is none. */
async function findPatreonRow(db: SqlDatabase, subscriberId: string): Promise<SubscriberRow | null> {
  return queryFirst<SubscriberRow>(
    db,
    'Could not read subscriber access.',
    `SELECT ${SUBSCRIBER_COLUMNS} FROM user_subscriptions WHERE platform = 'patreon' AND subscriber_id = ?`,
    subscriberId,
  );
}

/**
 * Finds or creates the row for a Patreon member with a current editor tier. An existing row keyed by
 * the same Patreon user ID keeps its UUID and claims; only a changed email is written. Whether the
 * membership is current is decided live by auth.ts, never by this row.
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

  const existing = await findPatreonRow(db, subscriberId);
  if (existing) {
    if (email === null || existing.subscriber_email === email) return existing;
    const updated = await queryFirst<SubscriberRow>(
      db,
      'Could not update the subscriber email.',
      `UPDATE user_subscriptions SET subscriber_email = ? WHERE id = ? RETURNING ${SUBSCRIBER_COLUMNS}`,
      email,
      existing.id,
    );
    if (!updated) throw new AppError(500, 'database_error', 'Could not update the subscriber email.');
    return updated;
  }

  const inserted = await queryFirst<SubscriberRow>(
    db,
    'Could not create subscriber access.',
    `INSERT INTO user_subscriptions (id, platform, subscriber_email, subscriber_id)
     VALUES (?, 'patreon', ?, ?)
     ON CONFLICT (platform, subscriber_id) DO NOTHING
     RETURNING ${SUBSCRIBER_COLUMNS}`,
    crypto.randomUUID(),
    email ?? MISSING_SUBSCRIBER_EMAIL,
    subscriberId,
  );
  if (inserted) return inserted;
  // Another request created the row first.
  const raced = await findPatreonRow(db, subscriberId);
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
  now: () => Date = () => new Date(),
): Promise<boolean> {
  const columns = EDITOR_REENABLE_COLUMNS[editor];
  const row = await queryFirst<{ id: string }>(
    db,
    `Could not record the ${editorLabel(editor)} enable request.`,
    `UPDATE user_subscriptions
     SET ${columns.enablePullRequestUrl} = ?, ${columns.enabledAt} = ?,
         ${columns.disablePullRequestUrl} = NULL, ${columns.disabledAt} = NULL
     WHERE id = ? AND ${columns.enabledAt} IS NULL AND ${columns.disabledAt} IS NOT NULL
     RETURNING id`,
    pullRequestUrl,
    now().toISOString(),
    id,
  );
  return row !== null;
}

/**
 * Atomically marks the editor as claimed. False means it was already claimed (or the row does not exist);
 * the conditional UPDATE is what stops two concurrent submissions from both getting through.
 */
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
     WHERE id = ? AND ${claimColumn} = 0
     RETURNING id`,
    id,
  );
  return row !== null;
}

/** Clears the editor's claim so the member can submit again; a no-op when unclaimed. Throws a 500 database_error on failure. */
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
