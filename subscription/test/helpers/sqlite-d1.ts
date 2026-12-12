import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type { SqlDatabase, SqlStatement } from '../../lib/db';

const MIGRATION_PATHS = [
  fileURLToPath(new URL('../../migrations/0001_user_subscriptions.sql', import.meta.url)),
];

export interface TestDatabase extends SqlDatabase {
  /** The underlying SQLite connection, for seeding rows and asserting stored state. */
  raw: DatabaseSync;
}

function toSqlValue(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (
    typeof value === 'string'
    || typeof value === 'number'
    || typeof value === 'bigint'
    || value instanceof Uint8Array
  ) {
    return value;
  }
  throw new TypeError(`Unsupported bind value type: ${typeof value}`);
}

function plainRow<T>(row: unknown): T {
  // node:sqlite returns null-prototype objects; copy them into ordinary objects.
  return { ...(row as Record<string, unknown>) } as T;
}

function createStatement(raw: DatabaseSync, query: string, params: SQLInputValue[]): SqlStatement {
  return {
    bind(...values: unknown[]) {
      return createStatement(raw, query, values.map(toSqlValue));
    },
    async first<T>() {
      const row = raw.prepare(query).get(...params);
      return row === undefined ? null : plainRow<T>(row);
    },
    async all<T>() {
      return { results: raw.prepare(query).all(...params).map((row) => plainRow<T>(row)) };
    },
    async run() {
      const { changes } = raw.prepare(query).run(...params);
      return { meta: { changes: Number(changes) } };
    },
  };
}

/** Opens an in-memory SQLite database with the app's D1 migrations applied. */
export function createTestDatabase(): TestDatabase {
  const raw = new DatabaseSync(':memory:');
  for (const path of MIGRATION_PATHS) raw.exec(readFileSync(path, 'utf8'));
  return {
    raw,
    prepare(query: string) {
      return createStatement(raw, query, []);
    },
  };
}
