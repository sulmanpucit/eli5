import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createClient, type Client } from '@libsql/client';
import type { PreflightTarget } from '../db/preflight.js';

/**
 * OPS-08 / D-18 (research Pattern 13): an in-process SQL dump of the whole state DB through @libsql/client
 * (the Turso CLI is not installed on the runner). The output is sqlite3-.dump compatible, so it restores with
 * `sqlite3 restore.db < state.sql` or `turso db create <name> --from-dump state.sql` (docs/SETUP.md).
 *
 * - Every table, including __drizzle_migrations (so a restored DB knows which migrations it already has).
 * - Identifiers come only from sqlite_schema and are double-quote escaped; values are serialised literals
 *   (T-04-09-04). The URL and token are never printed (T-04-09-01).
 * - For exact integer/real fidelity pass a client opened with intMode 'bigint' (writeDump does): integers
 *   then arrive as bigint and every JS number is a REAL.
 */

export interface DumpResult {
  sql: string;
  tables: number;
  rows: number;
}

const quoteIdent = (name: string): string => `"${name.replace(/"/g, '""')}"`;

const hex = (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('hex').toUpperCase();

/** One SQL literal for a libSQL value. */
export function sqlLiteral(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return 'NULL';
    if (!Number.isFinite(v)) return v > 0 ? '9e999' : '-9e999';
    // With intMode 'bigint' a number is always a REAL: keep a decimal point so it stays one.
    return Number.isInteger(v) ? `${v}.0` : String(v);
  }
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'string') return `'${v.replace(/'/g, "''")}'`;
  if (v instanceof ArrayBuffer) return `X'${hex(new Uint8Array(v))}'`;
  if (ArrayBuffer.isView(v)) return `X'${hex(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))}'`;
  throw new Error(`cannot serialise a ${typeof v} value`);
}

interface SchemaRow {
  type: string;
  name: string;
  sql: string;
}

const DDL_ORDER = ['index', 'trigger', 'view'] as const;

export async function dumpDatabase(client: Client): Promise<DumpResult> {
  const rs = await client.execute(
    "SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND sql IS NOT NULL ORDER BY rowid",
  );
  const schema: SchemaRow[] = rs.rows.map((r) => ({ type: String(r.type), name: String(r.name), sql: String(r.sql) }));
  const tables = schema.filter((s) => s.type === 'table');

  const out: string[] = ['PRAGMA foreign_keys=OFF;', 'BEGIN;'];
  let rows = 0;
  for (const t of tables) {
    out.push(`${t.sql};`);
    const data = await client.execute(`SELECT * FROM ${quoteIdent(t.name)}`);
    for (const row of data.rows) {
      const values = data.columns.map((_, i) => sqlLiteral(row[i]));
      out.push(`INSERT INTO ${quoteIdent(t.name)} VALUES(${values.join(',')});`);
      rows++;
    }
  }

  // AUTOINCREMENT counters (the table only exists when some table uses AUTOINCREMENT).
  const seq = await client.execute("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'sqlite_sequence'");
  if (seq.rows.length > 0) {
    const counters = await client.execute('SELECT name, seq FROM sqlite_sequence');
    if (counters.rows.length > 0) out.push('DELETE FROM sqlite_sequence;');
    for (const r of counters.rows) out.push(`INSERT INTO sqlite_sequence VALUES(${sqlLiteral(r.name)},${sqlLiteral(r.seq)});`);
  }

  // Indexes, triggers and views after the data (as sqlite3 .dump does): faster, and no trigger fires on restore.
  for (const type of DDL_ORDER) for (const s of schema.filter((x) => x.type === type)) out.push(`${s.sql};`);
  out.push('COMMIT;');
  return { sql: out.join('\n') + '\n', tables: tables.length, rows };
}

export interface WriteDumpResult {
  tables: number;
  rows: number;
  /** Size of the gzip file. */
  bytes: number;
  out: string;
}

/** Dump `target` to a gzip file (mode 0600, parent dirs created). Opens its own bigint-mode connection. */
export async function writeDump(target: PreflightTarget, file: string): Promise<WriteDumpResult> {
  const own = typeof (target as Client).execute !== 'function';
  const client = own
    ? createClient({
        url: (target as { url: string }).url,
        ...((target as { authToken?: string }).authToken ? { authToken: (target as { authToken: string }).authToken } : {}),
        intMode: 'bigint',
      })
    : (target as Client);
  try {
    const dump = await dumpDatabase(client);
    const gz = gzipSync(Buffer.from(dump.sql, 'utf8'));
    const out = path.resolve(file);
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, gz, { mode: 0o600 });
    chmodSync(out, 0o600);
    return { tables: dump.tables, rows: dump.rows, bytes: gz.byteLength, out };
  } finally {
    if (own) client.close();
  }
}
