import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, type Client } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { MigrationBlockedError, findRunningJobsRaw, pendingMigrations } from './preflight.js';
import * as schema from './schema.js';

export { MigrationBlockedError } from './preflight.js';

export type Db = LibSQLDatabase<typeof schema>;

export interface OpenDbInput {
  /** ':memory:', 'file:/abs/path.db' or a Turso libsql:// URL. */
  url: string;
  authToken?: string | undefined;
}

export interface OpenDb {
  db: Db;
  client: Client;
  close(): void;
}

/** Committed drizzle-kit output (apps/pipeline/drizzle). */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

export interface OpenDbOptions {
  /**
   * `pnpm eli5 db migrate --force` only: apply pending migrations even while a job is running.
   * Never set on the run path.
   */
  force?: boolean;
}

/**
 * Open libSQL and ALWAYS apply pending migrations (FND-04). Never creates tables by hand.
 * Pitfall 6 / T-03-06: when migrations are pending and any job is still running, throw
 * MigrationBlockedError naming the jobs instead of migrating (fail closed).
 */
export async function openDb({ url, authToken }: OpenDbInput, opts: OpenDbOptions = {}): Promise<OpenDb> {
  if (url.startsWith('file:')) {
    const file = url.slice('file:'.length);
    if (file && file !== ':memory:') mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  }
  const client = createClient(authToken ? { url, authToken } : { url });
  const db = drizzle(client, { schema });
  try {
    const pending = await pendingMigrations(client, MIGRATIONS_FOLDER);
    if (pending.length > 0 && !opts.force) {
      const running = await findRunningJobsRaw(client);
      if (running.length > 0) throw new MigrationBlockedError(running, pending);
    }
  } catch (e) {
    client.close();
    if (e instanceof MigrationBlockedError) throw e;
    throw new Error(`database preflight failed (${(e as Error).name}: ${(e as Error).message})`);
  }
  try {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  } catch (e) {
    client.close();
    // T-01-09: never echo the URL (it may embed credentials) or the token.
    throw new Error(`database migration failed (${(e as Error).name}: ${(e as Error).message})`);
  }
  return { db, client, close: () => client.close() };
}
