import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { AppError } from './errors';

/**
 * The subset of Cloudflare's D1Database API this app uses. Declared locally so tests can
 * supply an in-memory SQLite implementation without the Workers runtime.
 */
export interface SqlStatement {
  bind(...values: unknown[]): SqlStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes?: number } }>;
}

export interface SqlDatabase {
  prepare(query: string): SqlStatement;
}

/** The D1 binding declared as `DB` in wrangler.jsonc. */
export function getDb(): SqlDatabase {
  const db = (getCloudflareContext().env as { DB?: SqlDatabase }).DB;
  if (!db) {
    throw new AppError(500, 'configuration_error', 'The DB database binding is not configured.');
  }
  return db;
}
