import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SqlDatabase } from '../lib/db';
import { AppError } from '../lib/errors';
import {
  activateSubscriber,
  claimSubscriberEditor,
  deactivateSubscriber,
  findActiveSubscriberById,
  findSubscriberByIdentity,
  listPendingLordDisables,
  listPendingNpcDisables,
  listPendingWandererDisables,
  MISSING_SUBSCRIBER_EMAIL,
  recordLordDisableProcessed,
  recordLordEnableProcessed,
  recordNpcDisableProcessed,
  recordNpcEnableProcessed,
  recordWandererDisableProcessed,
  recordWandererEnableProcessed,
  releaseSubscriberEditorClaim,
  type SubscriberAccessRow,
  type SubscriberEditorAccessRow,
  subscriberHasAvailableEditor,
  subscriberMeetsEditorTier,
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

function expectRealBooleans(row: SubscriberEditorAccessRow) {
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

const subscriberFixture: SubscriberAccessRow = {
  id: 'subscriber-id',
  platform: 'patreon',
  subscriber_email: 'member@example.com',
  subscriber_id: 'patron-1',
  is_active: true,
  has_claimed_npc_editor: false,
  has_claimed_wanderer_editor: false,
  has_claimed_lord_editor: false,
  npc_disable_pr_url: null,
  npc_disable_processed_at: null,
  npc_enable_pr_url: null,
  npc_enable_processed_at: null,
  wanderer_disable_pr_url: null,
  wanderer_disable_processed_at: null,
  wanderer_enable_pr_url: null,
  wanderer_enable_processed_at: null,
  lord_disable_pr_url: null,
  lord_disable_processed_at: null,
  lord_enable_pr_url: null,
  lord_enable_processed_at: null,
  tier_id: 'tier-1',
  tier_title: 'Banner Knight',
  amount_sub: 25,
  afdian_access_sent_at: null,
  created_at: '2026-08-11T00:00:00.000Z',
};

describe('test database', () => {
  it('never falls back to the Cloudflare binding', async () => {
    await expect(findActiveSubscriberById('id')).rejects.toThrow(/explicit database/);
  });
});

describe('activateSubscriber', () => {
  it('creates a first-time subscriber row with no email when the provider omits it', async () => {
    const result = await activateSubscriber({
      platform: 'patreon',
      subscriberId: ' patron-1 ',
      email: null,
      tierId: 'tier-1',
      tierTitle: 'Banner Knight',
      monthlyAmount: 25,
    }, db);

    expect(result.id).toMatch(UUID_PATTERN);
    expect(result.created_at).toMatch(ISO_TIMESTAMP_PATTERN);
    expectRealBooleans(result);
    expect(result).toEqual({
      ...subscriberFixture,
      id: result.id,
      subscriber_email: MISSING_SUBSCRIBER_EMAIL,
      created_at: result.created_at,
    });
    expect(stored(result.id)).toMatchObject({
      platform: 'patreon',
      subscriber_email: 'no email',
      subscriber_id: 'patron-1',
      is_active: 1,
      has_claimed_npc_editor: 0,
      tier_id: 'tier-1',
      tier_title: 'Banner Knight',
      amount_sub: 25,
    });
  });

  it('normalizes a provided email and stores nulls for omitted subscription details', async () => {
    const result = await activateSubscriber({
      platform: 'boosty',
      subscriberId: 'boosty-1',
      email: '  Member@Example.COM ',
    }, db);

    expect(result.subscriber_email).toBe('member@example.com');
    expect(stored(result.id)).toMatchObject({ tier_id: null, tier_title: null, amount_sub: null });
  });

  it('generates a distinct UUID per subscriber', async () => {
    const first = await activateSubscriber({ platform: 'patreon', subscriberId: 'a', email: null }, db);
    const second = await activateSubscriber({ platform: 'patreon', subscriberId: 'b', email: null }, db);
    expect(first.id).toMatch(UUID_PATTERN);
    expect(second.id).toMatch(UUID_PATTERN);
    expect(first.id).not.toBe(second.id);
  });

  it('preserves an existing email while updating the current tier and reactivating', async () => {
    const id = seed({
      subscriber_email: 'member@example.com',
      subscriber_id: 'patron-1',
      is_active: 0,
      has_claimed_npc_editor: 1,
      tier_id: 'tier-1',
      tier_title: 'Banner Knight',
      amount_sub: 25,
    });

    const result = await activateSubscriber({
      platform: 'patreon',
      subscriberId: 'patron-1',
      email: null,
      tierId: 'tier-2',
      tierTitle: 'Scout',
      monthlyAmount: 30,
    }, db);

    expect(result.id).toBe(id);
    expect(result.is_active).toBe(true);
    expect(result.has_claimed_npc_editor).toBe(true);
    expectRealBooleans(result);
    expect(stored(id)).toMatchObject({
      subscriber_email: 'member@example.com',
      is_active: 1,
      has_claimed_npc_editor: 1,
      tier_id: 'tier-2',
      tier_title: 'Scout',
      amount_sub: 30,
    });
    expect(rowCount()).toBe(1);
  });

  it('replaces an existing email with a newly provided one', async () => {
    const id = seed({ subscriber_email: 'old@example.com', subscriber_id: 'patron-1' });

    await activateSubscriber({ platform: 'patreon', subscriberId: 'patron-1', email: 'New@Example.com' }, db);

    expect(stored(id).subscriber_email).toBe('new@example.com');
  });

  it('fills a missing email when the provider later supplies one', async () => {
    const id = seed({ subscriber_email: MISSING_SUBSCRIBER_EMAIL, subscriber_id: 'patron-1' });

    await activateSubscriber({ platform: 'patreon', subscriberId: 'patron-1', email: 'member@example.com' }, db);

    expect(stored(id).subscriber_email).toBe('member@example.com');
  });

  it('keeps the no-email marker when neither side has an email', async () => {
    const id = seed({ subscriber_email: MISSING_SUBSCRIBER_EMAIL, subscriber_id: 'patron-1' });

    await activateSubscriber({ platform: 'patreon', subscriberId: 'patron-1', email: 'not-an-email' }, db);

    expect(stored(id).subscriber_email).toBe(MISSING_SUBSCRIBER_EMAIL);
  });

  it('leaves subscription details untouched when undefined and clears them when null', async () => {
    const id = seed({ subscriber_id: 'patron-1', tier_id: 'tier-1', tier_title: 'Banner Knight', amount_sub: 25 });

    await activateSubscriber({ platform: 'patreon', subscriberId: 'patron-1', email: null }, db);
    expect(stored(id)).toMatchObject({ tier_id: 'tier-1', tier_title: 'Banner Knight', amount_sub: 25 });

    await activateSubscriber({ platform: 'patreon', subscriberId: 'patron-1', email: null, tierTitle: null }, db);
    expect(stored(id)).toMatchObject({ tier_id: 'tier-1', tier_title: null, amount_sub: 25 });

    await activateSubscriber({
      platform: 'patreon',
      subscriberId: 'patron-1',
      email: null,
      tierId: null,
      monthlyAmount: null,
    }, db);
    expect(stored(id)).toMatchObject({ tier_id: null, tier_title: null, amount_sub: null });
  });

  it('keeps the same subscriber ID on different platforms as separate rows', async () => {
    const patreon = await activateSubscriber({ platform: 'patreon', subscriberId: 'shared', email: null }, db);
    const boosty = await activateSubscriber({ platform: 'boosty', subscriberId: 'shared', email: null }, db);

    expect(patreon.id).not.toBe(boosty.id);
    expect(rowCount()).toBe(2);
  });

  it('returns the row another request created between the lookup and the insert', async () => {
    let racedId = '';
    const racingDb: SqlDatabase = {
      prepare(query) {
        if (query.trimStart().startsWith('INSERT') && !racedId) {
          racedId = seed({ subscriber_id: 'patron-1', subscriber_email: 'first@example.com' });
        }
        return db.prepare(query);
      },
    };

    const result = await activateSubscriber({
      platform: 'patreon',
      subscriberId: 'patron-1',
      email: 'second@example.com',
    }, racingDb);

    expect(racedId).not.toBe('');
    expect(result.id).toBe(racedId);
    expect(result.subscriber_email).toBe('first@example.com');
    expectRealBooleans(result);
    expect(rowCount()).toBe(1);
  });

  it.each(['', '   ', 'x'.repeat(201)])('rejects invalid subscriber ID %j', async (subscriberId) => {
    await expectAppError(
      activateSubscriber({ platform: 'patreon', subscriberId, email: null }, db),
      'invalid_subscriber',
      400,
    );
    expect(rowCount()).toBe(0);
  });
});

describe('deactivateSubscriber', () => {
  it('deactivates by subscriber ID and returns the changed rows', async () => {
    const id = seed({ subscriber_id: 'patron-1', has_claimed_npc_editor: 1, tier_id: 'tier-1' });
    const otherPlatform = seed({ platform: 'boosty', subscriber_id: 'patron-1' });
    const otherSubscriber = seed({ subscriber_id: 'patron-2' });

    const rows = await deactivateSubscriber({ platform: 'patreon', subscriberId: ' patron-1 ' }, db);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id,
      subscriber_id: 'patron-1',
      is_active: false,
      has_claimed_npc_editor: true,
      tier_id: 'tier-1',
    });
    expectRealBooleans(rows[0]);
    expect(stored(id).is_active).toBe(0);
    expect(stored(otherPlatform).is_active).toBe(1);
    expect(stored(otherSubscriber).is_active).toBe(1);
  });

  it('deactivates every row on the platform that matches a normalized email', async () => {
    const first = seed({ subscriber_email: 'member@example.com', subscriber_id: 'patron-1', tier_id: 'tier-1' });
    const second = seed({ subscriber_email: 'member@example.com', subscriber_id: 'patron-2', tier_id: 'tier-2' });
    const otherPlatform = seed({ platform: 'boosty', subscriber_email: 'member@example.com' });

    const rows = await deactivateSubscriber({
      platform: 'patreon',
      email: ' Member@Example.com ',
      tierId: null,
    }, db);

    expect(rows.map(({ id }) => id).sort()).toEqual([first, second].sort());
    expect(rows.every((row) => row.is_active === false && row.tier_id === null)).toBe(true);
    expect(stored(first)).toMatchObject({ is_active: 0, tier_id: null });
    expect(stored(second)).toMatchObject({ is_active: 0, tier_id: null });
    expect(stored(otherPlatform).is_active).toBe(1);
  });

  it('prefers the subscriber ID over the email when both are provided', async () => {
    const byId = seed({ subscriber_id: 'patron-1', subscriber_email: 'one@example.com' });
    const byEmail = seed({ subscriber_id: 'patron-2', subscriber_email: 'two@example.com' });

    await deactivateSubscriber({ platform: 'patreon', subscriberId: 'patron-1', email: 'two@example.com' }, db);

    expect(stored(byId).is_active).toBe(0);
    expect(stored(byEmail).is_active).toBe(1);
  });

  it('leaves subscription details untouched unless provided', async () => {
    const id = seed({ subscriber_id: 'patron-1', tier_id: 'tier-1', tier_title: 'Banner Knight', amount_sub: 25 });

    await deactivateSubscriber({ platform: 'patreon', subscriberId: 'patron-1', monthlyAmount: 0 }, db);

    expect(stored(id)).toMatchObject({ is_active: 0, tier_id: 'tier-1', tier_title: 'Banner Knight', amount_sub: 0 });
  });

  it('returns no rows when nothing matches', async () => {
    seed({ subscriber_id: 'patron-1' });
    await expect(deactivateSubscriber({ platform: 'patreon', subscriberId: 'missing' }, db)).resolves.toEqual([]);
  });

  it('requires a subscriber ID or a valid email', async () => {
    await expectAppError(
      deactivateSubscriber({ platform: 'patreon', subscriberId: '  ', email: 'not-an-email' }, db),
      'invalid_subscriber',
      400,
    );
  });
});

const lifecycleEditors = [
  {
    editor: 'npc' as const,
    listPending: listPendingNpcDisables,
    recordDisable: recordNpcDisableProcessed,
    recordEnable: recordNpcEnableProcessed,
  },
  {
    editor: 'wanderer' as const,
    listPending: listPendingWandererDisables,
    recordDisable: recordWandererDisableProcessed,
    recordEnable: recordWandererEnableProcessed,
  },
  {
    editor: 'lord' as const,
    listPending: listPendingLordDisables,
    recordDisable: recordLordDisableProcessed,
    recordEnable: recordLordEnableProcessed,
  },
];

describe.each(lifecycleEditors)('$editor lifecycle tracking', ({ editor, listPending, recordDisable, recordEnable }) => {
  const claimed = `has_claimed_${editor}_editor`;
  const disablePr = `${editor}_disable_pr_url`;
  const disableAt = `${editor}_disable_processed_at`;
  const enablePr = `${editor}_enable_pr_url`;
  const enableAt = `${editor}_enable_processed_at`;
  const otherEditors = ['npc', 'wanderer', 'lord'].filter((other) => other !== editor);

  it('lists only inactive claimed subscribers that still need disable processing', async () => {
    const pending = seed({ is_active: 0, [claimed]: 1 });
    seed({ is_active: 1, [claimed]: 1 });
    seed({ is_active: 0, [claimed]: 0 });
    seed({ is_active: 0, [claimed]: 1, [disableAt]: '2026-08-12T00:00:00.000Z' });
    seed({ is_active: 0, [`has_claimed_${otherEditors[0]}_editor`]: 1 });
    seed({ is_active: 0, [claimed]: 1, subscriber_id: '' });

    const rows = await listPending(db);

    expect(rows.map(({ id }) => id)).toEqual([pending]);
    expect(rows[0]).toMatchObject({ is_active: false, [claimed]: true });
    expectRealBooleans(rows[0]);
  });

  it('records the disable PR exactly once and clears the enable pair', async () => {
    const id = seed({
      is_active: 0,
      [claimed]: 1,
      [enablePr]: 'https://github.test/pull/1',
      [enableAt]: '2026-08-10T00:00:00.000Z',
    });

    await expect(recordDisable(id, 'https://github.test/pull/2', db)).resolves.toBe(true);
    const afterFirst = stored(id);
    expect(afterFirst).toMatchObject({ [disablePr]: 'https://github.test/pull/2', [enablePr]: null, [enableAt]: null });
    expect(afterFirst[disableAt]).toMatch(ISO_TIMESTAMP_PATTERN);

    await expect(recordDisable(id, 'https://github.test/pull/9', db)).resolves.toBe(false);
    expect(stored(id)).toEqual(afterFirst);
    await expect(listPending(db)).resolves.toEqual([]);
  });

  it('accepts a disable without a PR URL', async () => {
    const id = seed({ is_active: 0, [claimed]: 1 });

    await expect(recordDisable(id, null, db)).resolves.toBe(true);
    expect(stored(id)[disablePr]).toBeNull();
    expect(stored(id)[disableAt]).toMatch(ISO_TIMESTAMP_PATTERN);
  });

  it('reports false for an unknown subscriber', async () => {
    await expect(recordDisable(crypto.randomUUID(), 'https://github.test/pull/2', db)).resolves.toBe(false);
    await expect(recordEnable(crypto.randomUUID(), 'https://github.test/pull/3', db)).resolves.toBe(false);
  });

  it('records an enable only after a disable, and resets disable tracking for the next lapse', async () => {
    const id = seed({ is_active: 1, [claimed]: 1 });

    await expect(recordEnable(id, 'https://github.test/pull/3', db)).resolves.toBe(false);
    expect(stored(id)).toMatchObject({ [enablePr]: null, [enableAt]: null });

    await expect(recordDisable(id, 'https://github.test/pull/2', db)).resolves.toBe(true);
    await expect(recordEnable(id, 'https://github.test/pull/3', db)).resolves.toBe(true);
    const afterEnable = stored(id);
    expect(afterEnable).toMatchObject({ [enablePr]: 'https://github.test/pull/3', [disablePr]: null, [disableAt]: null });
    expect(afterEnable[enableAt]).toMatch(ISO_TIMESTAMP_PATTERN);

    await expect(recordEnable(id, 'https://github.test/pull/4', db)).resolves.toBe(false);
    expect(stored(id)).toEqual(afterEnable);

    // The next lapse can be disabled again.
    await expect(recordDisable(id, 'https://github.test/pull/5', db)).resolves.toBe(true);
    expect(stored(id)).toMatchObject({ [disablePr]: 'https://github.test/pull/5', [enablePr]: null, [enableAt]: null });
  });

  it('tracks lifecycle state independently of the other editors', async () => {
    const id = seed({ is_active: 0, has_claimed_npc_editor: 1, has_claimed_wanderer_editor: 1, has_claimed_lord_editor: 1 });

    await recordDisable(id, 'https://github.test/pull/2', db);

    const row = stored(id);
    for (const other of otherEditors) {
      expect(row[`${other}_disable_pr_url`]).toBeNull();
      expect(row[`${other}_disable_processed_at`]).toBeNull();
    }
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

describe('subscriber lookups', () => {
  it('keeps sign-in lookups independent from lifecycle columns', async () => {
    const id = seed({
      subscriber_email: 'member@example.com',
      subscriber_id: 'patron-1',
      has_claimed_npc_editor: 1,
      tier_id: 'tier-1',
      npc_disable_processed_at: '2026-08-12T00:00:00.000Z',
    });
    const expected = {
      id,
      platform: 'patreon',
      subscriber_email: 'member@example.com',
      subscriber_id: 'patron-1',
      is_active: true,
      has_claimed_npc_editor: true,
      has_claimed_wanderer_editor: false,
      has_claimed_lord_editor: false,
      tier_id: 'tier-1',
    };

    const byIdentity = await findSubscriberByIdentity('patreon', ' patron-1 ', db);
    const byId = await findActiveSubscriberById(id, db);

    expect(byIdentity).toMatchObject(expected);
    expect(byId).toEqual(expected);
    expectRealBooleans(byIdentity!);
    expectRealBooleans(byId!);
  });

  it('finds a Patreon row by user ID whether or not it is active, and keeps platforms apart', async () => {
    const inactive = seed({ subscriber_id: 'patron-1', is_active: 0 });
    seed({ platform: 'boosty', subscriber_id: 'patron-2' });

    await expect(findSubscriberByIdentity('patreon', 'patron-1', db)).resolves.toMatchObject({ id: inactive, is_active: false });
    await expect(findSubscriberByIdentity('patreon', 'patron-2', db)).resolves.toBeNull();
    await expect(findSubscriberByIdentity('patreon', 'nobody', db)).resolves.toBeNull();
  });

  it('finds only active subscribers by row ID', async () => {
    const active = seed();
    const inactive = seed({ is_active: 0 });

    await expect(findActiveSubscriberById(active, db)).resolves.toMatchObject({ id: active, is_active: true });
    await expect(findActiveSubscriberById(inactive, db)).resolves.toBeNull();
    await expect(findActiveSubscriberById(crypto.randomUUID(), db)).resolves.toBeNull();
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
    ['activateSubscriber', (database) => activateSubscriber({ platform: 'patreon', subscriberId: 'p', email: null }, database)],
    ['deactivateSubscriber', (database) => deactivateSubscriber({ platform: 'patreon', subscriberId: 'p' }, database)],
    ['listPendingNpcDisables', (database) => listPendingNpcDisables(database)],
    ['listPendingWandererDisables', (database) => listPendingWandererDisables(database)],
    ['listPendingLordDisables', (database) => listPendingLordDisables(database)],
    ['recordNpcDisableProcessed', (database) => recordNpcDisableProcessed('id', null, database)],
    ['recordNpcEnableProcessed', (database) => recordNpcEnableProcessed('id', null, database)],
    ['recordWandererDisableProcessed', (database) => recordWandererDisableProcessed('id', null, database)],
    ['recordWandererEnableProcessed', (database) => recordWandererEnableProcessed('id', null, database)],
    ['recordLordDisableProcessed', (database) => recordLordDisableProcessed('id', null, database)],
    ['recordLordEnableProcessed', (database) => recordLordEnableProcessed('id', null, database)],
    ['findActiveSubscriberById', (database) => findActiveSubscriberById('id', database)],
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

    const error = await expectAppError(findActiveSubscriberById('id', brokenDb), 'database_error', 500);
    expect(String((error.cause as Error).message)).toMatch(/missing_table/);
  });
});

describe('editor entitlement helpers', () => {
  it('uses the Patreon tier allow-list for NPC access and opens nothing for other platforms', () => {
    const eligibleTiers = new Set(['tier-1', 'tier-3']);
    expect(subscriberMeetsEditorTier(subscriberFixture, eligibleTiers)).toBe(true);
    expect(subscriberMeetsEditorTier({ ...subscriberFixture, tier_id: 'tier-2' }, eligibleTiers)).toBe(false);
    expect(subscriberMeetsEditorTier({ ...subscriberFixture, tier_id: null }, eligibleTiers)).toBe(false);

    expect(subscriberMeetsEditorTier({
      ...subscriberFixture,
      platform: 'boosty',
    }, eligibleTiers)).toBe(false);
  });

  it('reads eligible Patreon tier IDs from the comma-separated environment setting', () => {
    const previous = process.env.PATREON_EDITOR_TIER_IDS;
    process.env.PATREON_EDITOR_TIER_IDS = 'tier-3, tier-1';
    try {
      expect(subscriberMeetsEditorTier(subscriberFixture)).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.PATREON_EDITOR_TIER_IDS;
      else process.env.PATREON_EDITOR_TIER_IDS = previous;
    }
  });

  it('keeps access available when only one of several entitled editors is claimed', () => {
    const subscriber = {
      ...subscriberFixture,
      has_claimed_npc_editor: true,
      tier_id: '28995952',
      tier_title: 'Giga Supporter',
      amount_sub: 50,
    };

    expect(subscriberHasAvailableEditor(subscriber)).toBe(true);
    expect(subscriberHasAvailableEditor({
      ...subscriber,
      has_claimed_wanderer_editor: true,
    })).toBe(false);
  });
});
