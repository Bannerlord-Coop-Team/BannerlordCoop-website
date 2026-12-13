import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SqlDatabase } from '../lib/db';
import { AppError } from '../lib/errors';
import {
  activatePatreonSubscriber,
  claimSubscriberEditor,
  findSubscriberByIdentity,
  MISSING_SUBSCRIBER_EMAIL,
  recordEnableProcessed,
  releaseSubscriberEditorClaim,
  type SubscriberRow,
  withEditorClaim,
} from '../lib/subscribers';
import { createTestDatabase, type TestDatabase } from './helpers/sqlite-d1';

vi.mock('server-only', () => ({}));
vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: () => {
    throw new Error('Tests must pass an explicit database instead of the Cloudflare binding.');
  },
}));

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

type StoredRow = Record<string, string | number | null>;

let db: TestDatabase;

beforeEach(() => {
  db = createTestDatabase();
});

let seedCounter = 0;

/** Inserts a row directly through SQLite and returns its id. */
function seed(values: StoredRow = {}): string {
  seedCounter += 1;
  const row: StoredRow = {
    id: crypto.randomUUID(),
    platform: 'patreon',
    subscriber_email: `member${seedCounter}@example.com`,
    subscriber_id: `patron-${seedCounter}`,
    is_active: 1,
    created_at: `2026-08-11T00:00:${String(seedCounter % 60).padStart(2, '0')}.000Z`,
    ...values,
  };
  const columns = Object.keys(row);
  db.raw
    .prepare(`INSERT INTO user_subscriptions (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...Object.values(row));
  return row.id as string;
}

function stored(id: string): StoredRow {
  const row = db.raw.prepare('SELECT * FROM user_subscriptions WHERE id = ?').get(id);
  if (!row) throw new Error(`No row with id ${id}`);
  return { ...row } as StoredRow;
}

function rowCount(): number {
  return Number((db.raw.prepare('SELECT COUNT(*) AS count FROM user_subscriptions').get() as { count: number }).count);
}

function expectRealBooleans(row: SubscriberRow) {
  for (const column of ['is_active', 'has_claimed_npc_editor', 'has_claimed_wanderer_editor', 'has_claimed_lord_editor'] as const) {
    expect(typeof row[column], column).toBe('boolean');
  }
}

async function expectAppError(promise: Promise<unknown>, code: string, status?: number) {
  const error = await promise.then(
    () => {
      throw new Error(`Expected AppError ${code}`);
    },
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
  if (status !== undefined) expect((error as AppError).status).toBe(status);
  return error as AppError;
}

describe('activatePatreonSubscriber', () => {
  it('creates a first-time Patreon row with a fresh UUID and the normalized email', async () => {
    const row = await activatePatreonSubscriber({ subscriberId: ' patron-1 ', email: ' Member@Example.com ' }, db);

    expect(row).toMatchObject({
      platform: 'patreon',
      subscriber_id: 'patron-1',
      subscriber_email: 'member@example.com',
      is_active: true,
      has_claimed_npc_editor: false,
    });
    expect(row.id).toMatch(UUID_PATTERN);
    expect(stored(row.id).created_at).toMatch(ISO_TIMESTAMP_PATTERN);
    expectRealBooleans(row);
  });

  it('stores the no-email marker when the account has no email', async () => {
    const row = await activatePatreonSubscriber({ subscriberId: 'patron-1', email: null }, db);
    expect(row.subscriber_email).toBe(MISSING_SUBSCRIBER_EMAIL);
  });

  it('returns an active row unchanged, keeping its UUID and claims, without writing', async () => {
    const id = seed({ subscriber_id: 'patron-1', subscriber_email: 'member@example.com', has_claimed_npc_editor: 1 });
    const before = stored(id);

    const row = await activatePatreonSubscriber({ subscriberId: 'patron-1', email: 'member@example.com' }, db);

    expect(row).toMatchObject({ id, has_claimed_npc_editor: true });
    expect(stored(id)).toEqual(before);
    expect(rowCount()).toBe(1);
  });

  it('reactivates a row the old lapse sync deactivated and records a changed email', async () => {
    const id = seed({ subscriber_id: 'patron-1', subscriber_email: 'old@example.com', is_active: 0 });

    const row = await activatePatreonSubscriber({ subscriberId: 'patron-1', email: 'new@example.com' }, db);

    expect(row).toMatchObject({ id, is_active: true, subscriber_email: 'new@example.com' });
    expect(stored(id)).toMatchObject({ is_active: 1, subscriber_email: 'new@example.com' });
  });

  it('keeps the stored email when the account has none', async () => {
    const id = seed({ subscriber_id: 'patron-1', subscriber_email: 'member@example.com', is_active: 0 });
    await expect(activatePatreonSubscriber({ subscriberId: 'patron-1', email: null }, db))
      .resolves.toMatchObject({ id, subscriber_email: 'member@example.com', is_active: true });
  });

  it('never matches a Boosty or Afdian row with the same subscriber ID', async () => {
    const boosty = seed({ platform: 'boosty', subscriber_id: 'patron-1' });
    const row = await activatePatreonSubscriber({ subscriberId: 'patron-1', email: null }, db);
    expect(row.id).not.toBe(boosty);
    expect(rowCount()).toBe(2);
  });

  it('returns the row another request created between the lookup and the insert', async () => {
    let racedId = '';
    const racingDb: SqlDatabase = {
      prepare(query) {
        if (query.includes('INSERT INTO user_subscriptions') && !racedId) racedId = seed({ subscriber_id: 'patron-1' });
        return db.prepare(query);
      },
    };

    const row = await activatePatreonSubscriber({ subscriberId: 'patron-1', email: null }, racingDb);
    expect(row.id).toBe(racedId);
    expect(rowCount()).toBe(1);
  });

  it('rejects an empty subscriber ID', async () => {
    await expectAppError(activatePatreonSubscriber({ subscriberId: '  ', email: null }, db), 'invalid_subscriber', 400);
  });
});

describe('recordEnableProcessed', () => {
  it('records a re-enable once, only after a disable, and clears the disable pair', async () => {
    const id = seed({ npc_disable_pr_url: 'https://github.com/o/r/pull/1', npc_disable_processed_at: '2026-08-12T00:00:00.000Z' });
    const neverDisabled = seed();

    await expect(recordEnableProcessed('npc', neverDisabled, 'https://github.com/o/r/pull/2', db)).resolves.toBe(false);
    await expect(recordEnableProcessed('npc', id, 'https://github.com/o/r/pull/2', db)).resolves.toBe(true);
    expect(stored(id)).toMatchObject({
      npc_enable_pr_url: 'https://github.com/o/r/pull/2',
      npc_disable_pr_url: null,
      npc_disable_processed_at: null,
    });
    expect(stored(id).npc_enable_processed_at).toMatch(ISO_TIMESTAMP_PATTERN);
    await expect(recordEnableProcessed('npc', id, 'https://github.com/o/r/pull/3', db)).resolves.toBe(false);
  });

  it('tracks each editor separately', async () => {
    const id = seed({ lord_disable_processed_at: '2026-08-12T00:00:00.000Z' });
    await expect(recordEnableProcessed('wanderer', id, null, db)).resolves.toBe(false);
    await expect(recordEnableProcessed('lord', id, null, db)).resolves.toBe(true);
  });
});

describe('editor claims', () => {
  it('atomically claims an active, unclaimed subscription once', async () => {
    const id = seed();

    await expect(claimSubscriberEditor(id, 'wanderer', db)).resolves.toBe(true);
    expect(stored(id)).toMatchObject({
      has_claimed_npc_editor: 0,
      has_claimed_wanderer_editor: 1,
      has_claimed_lord_editor: 0,
    });

    await expect(claimSubscriberEditor(id, 'wanderer', db)).resolves.toBe(false);
    await expect(claimSubscriberEditor(id, 'lord', db)).resolves.toBe(true);
    expect(stored(id).has_claimed_lord_editor).toBe(1);
  });

  it('does not claim for an inactive or unknown subscription', async () => {
    const inactive = seed({ is_active: 0 });

    await expect(claimSubscriberEditor(inactive, 'npc', db)).resolves.toBe(false);
    expect(stored(inactive).has_claimed_npc_editor).toBe(0);
    await expect(claimSubscriberEditor(crypto.randomUUID(), 'npc', db)).resolves.toBe(false);
  });

  it('releases the claim when submission fails', async () => {
    const id = seed({ has_claimed_wanderer_editor: 1, has_claimed_npc_editor: 1 });

    await expect(releaseSubscriberEditorClaim(id, 'wanderer', db)).resolves.toBeUndefined();
    expect(stored(id)).toMatchObject({ has_claimed_wanderer_editor: 0, has_claimed_npc_editor: 1 });

    // Releasing an unclaimed editor is a harmless no-op.
    await expect(releaseSubscriberEditorClaim(id, 'wanderer', db)).resolves.toBeUndefined();
    await expect(claimSubscriberEditor(id, 'wanderer', db)).resolves.toBe(true);
  });
});

describe('withEditorClaim', () => {
  it('claims before submitting and keeps the claim when the submission succeeds', async () => {
    const id = seed();
    const submit = vi.fn(async () => {
      expect(stored(id).has_claimed_lord_editor).toBe(1);
      return 'pull request';
    });

    await expect(withEditorClaim(id, 'lord', submit, db)).resolves.toBe('pull request');
    expect(stored(id).has_claimed_lord_editor).toBe(1);
  });

  it('refuses without submitting when the claim is already taken', async () => {
    const id = seed({ has_claimed_npc_editor: 1 });
    const submit = vi.fn();

    await expectAppError(withEditorClaim(id, 'npc', submit, db), 'editor_already_claimed', 409);
    expect(submit).not.toHaveBeenCalled();
  });

  it('releases the claim and rethrows the submission error when the submission fails', async () => {
    const id = seed();
    const failure = new Error('GitHub failed');

    await expect(withEditorClaim(id, 'wanderer', () => Promise.reject(failure), db)).rejects.toBe(failure);
    expect(stored(id).has_claimed_wanderer_editor).toBe(0);
  });

  it('still rethrows the submission error when releasing the claim fails too', async () => {
    const id = seed();
    const failure = new Error('GitHub failed');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const releaseFails: SqlDatabase = {
      prepare: (query) => (query.startsWith('UPDATE user_subscriptions SET has_claimed_npc_editor = 0')
        ? { bind: () => ({ run: () => Promise.reject(new Error('D1 down')) }) } as unknown as ReturnType<SqlDatabase['prepare']>
        : db.prepare(query)),
    };
    try {
      await expect(withEditorClaim(id, 'npc', () => Promise.reject(failure), releaseFails)).rejects.toBe(failure);
      expect(consoleError).toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe('subscriber lookups', () => {
  it('finds a Patreon row by trimmed user ID whether or not it is active, with real booleans, and keeps platforms apart', async () => {
    const inactive = seed({ subscriber_id: 'patron-1', is_active: 0, has_claimed_npc_editor: 1 });
    seed({ platform: 'boosty', subscriber_id: 'patron-2' });

    const row = await findSubscriberByIdentity('patreon', ' patron-1 ', db);
    expect(row).toMatchObject({ id: inactive, is_active: false, has_claimed_npc_editor: true });
    expectRealBooleans(row!);
    await expect(findSubscriberByIdentity('patreon', 'patron-2', db)).resolves.toBeNull();
    await expect(findSubscriberByIdentity('patreon', 'nobody', db)).resolves.toBeNull();
  });
});

describe('database errors', () => {
  const failure = new Error('D1 is unavailable');
  const throwingDb: SqlDatabase = {
    prepare() {
      throw failure;
    },
  };
  const rejectingDb: SqlDatabase = {
    prepare() {
      const statement = {
        bind: () => statement,
        first: () => Promise.reject(failure),
        all: () => Promise.reject(failure),
        run: () => Promise.reject(failure),
      };
      return statement;
    },
  };

  const operations: Array<[string, (database: SqlDatabase) => Promise<unknown>]> = [
    ['activatePatreonSubscriber', (database) => activatePatreonSubscriber({ subscriberId: 'p', email: null }, database)],
    ['recordEnableProcessed', (database) => recordEnableProcessed('npc', 'id', null, database)],
    ['findSubscriberByIdentity', (database) => findSubscriberByIdentity('patreon', 'p', database)],
    ['claimSubscriberEditor', (database) => claimSubscriberEditor('id', 'npc', database)],
    ['releaseSubscriberEditorClaim', (database) => releaseSubscriberEditorClaim('id', 'npc', database)],
  ];

  it.each(operations)('wraps failures from %s in a database_error', async (_name, operation) => {
    for (const database of [throwingDb, rejectingDb]) {
      const error = await expectAppError(operation(database), 'database_error', 500);
      expect(error.cause).toBe(failure);
    }
  });

  it('wraps SQL errors from the real database', async () => {
    const brokenDb: SqlDatabase = {
      prepare: (query) => db.prepare(query.replace('FROM user_subscriptions', 'FROM missing_table')),
    };

    const error = await expectAppError(findSubscriberByIdentity('patreon', 'p', brokenDb), 'database_error', 500);
    expect(String((error.cause as Error).message)).toMatch(/missing_table/);
  });
});
