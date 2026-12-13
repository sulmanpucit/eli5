import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';

/**
 * Pitfall 6 / T-03-06: read-only checks that run BEFORE the drizzle migrator. A schema migration must
 * never be applied under a job that is still running: its cached artifacts may stop parsing and a
 * resume would then repeat paid stages. Both functions use a raw libSQL connection (no migrator) and
 * never print the URL or token.
 */

export interface PreflightDbInput {
  url: string;
  authToken?: string | undefined;
}

/** A DB config (a fresh connection is opened and closed) or an already open client (reused). */
export type PreflightTarget = PreflightDbInput | Client;

const isClient = (t: PreflightTarget): t is Client => typeof (t as Client).execute === 'function';

export async function withClient<T>(target: PreflightTarget, fn: (c: Client) => Promise<T>): Promise<T> {
  if (isClient(target)) return fn(target);
  const client = createClient(target.authToken ? { url: target.url, authToken: target.authToken } : { url: target.url });
  try {
    return await fn(client);
  } finally {
    client.close();
  }
}

export const isNoSuchTable = (e: unknown): boolean => String((e as Error)?.message ?? e).toLowerCase().includes('no such table');

/**
 * Ids of non-terminal jobs (running or rendered, WR-01). A DB without a `jobs` table (brand new,
 * never migrated) has no in-flight jobs and returns []; any other error is rethrown (fail closed).
 */
export async function findRunningJobsRaw(target: PreflightTarget): Promise<string[]> {
  return withClient(target, async (c) => {
    try {
      const rs = await c.execute("SELECT id FROM jobs WHERE status IN ('running', 'rendered') ORDER BY createdAt");
      return rs.rows.map((r) => String(r.id));
    } catch (e) {
      if (isNoSuchTable(e)) return [];
      throw e;
    }
  });
}

interface Journal {
  entries: Array<{ tag: string; when: number }>;
}

/** The journal's migration tags not yet recorded in the DB (same rule as drizzle's libSQL migrator). */
export async function pendingMigrations(target: PreflightTarget, migrationsFolder: string): Promise<string[]> {
  const journal = JSON.parse(readFileSync(path.join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as Journal;
  const last = await withClient(target, async (c) => {
    try {
      const rs = await c.execute('SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1');
      const v = rs.rows[0]?.created_at;
      return v === undefined || v === null ? null : Number(v);
    } catch (e) {
      // No migrations table: every migration is pending.
      if (isNoSuchTable(e)) return null;
      throw e;
    }
  });
  return journal.entries.filter((m) => last === null || last < m.when).map((m) => m.tag);
}

/** Whether the DB is behind the committed migrations (a DB with no migrations table counts as pending). */
export async function hasPendingMigrations(target: PreflightTarget, migrationsFolder: string): Promise<boolean> {
  return (await pendingMigrations(target, migrationsFolder)).length > 0;
}

/** Thrown instead of migrating while jobs are running (fail closed). */
export class MigrationBlockedError extends Error {
  override name = 'MigrationBlockedError';
  constructor(
    readonly jobIds: readonly string[],
    readonly pending: readonly string[],
  ) {
    super(
      `pending migration(s) ${pending.join(', ')} not applied: job(s) ${jobIds.join(', ')} still running; ` +
        'finish or abandon these jobs, then run `pnpm eli5 db migrate`' +
        '; abandon a stranded job with `pnpm eli5 job abandon <id>`',
    );
  }
}
