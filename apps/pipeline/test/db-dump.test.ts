import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createClient, type Client } from '@libsql/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb } from '../src/db/client.js';
import { dumpDatabase, sqlLiteral, writeDump } from '../src/ops/dump.js';
import { repoRoot } from './helpers/deps.js';

/** Every table's rows, with integers (bigint), reals (number) and blobs (hex) kept distinguishable. */
async function snapshot(c: Client): Promise<Record<string, string[]>> {
  const tables = (await c.execute("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")).rows.map((r) =>
    String(r.name),
  );
  const out: Record<string, string[]> = {};
  for (const t of tables) {
    const rs = await c.execute(`SELECT * FROM "${t.replace(/"/g, '""')}" ORDER BY rowid`);
    out[t] = rs.rows.map((row) =>
      JSON.stringify(
        rs.columns.map((_, i) => {
          const v = row[i];
          if (typeof v === 'bigint') return `int:${v}`;
          if (typeof v === 'number') return `real:${v}`;
          if (v instanceof ArrayBuffer) return `blob:${Buffer.from(v).toString('hex')}`;
          return v;
        }),
      ),
    );
  }
  return out;
}

describe('sqlLiteral', () => {
  it('serialises every libSQL value type', () => {
    expect(sqlLiteral(null)).toBe('NULL');
    expect(sqlLiteral(42n)).toBe('42');
    expect(sqlLiteral(2)).toBe('2.0');
    expect(sqlLiteral(0.1)).toBe('0.1');
    expect(sqlLiteral("it's")).toBe("'it''s'");
    expect(sqlLiteral(new Uint8Array([0, 255, 16]).buffer)).toBe("X'00FF10'");
  });
});

describe('db dump (OPS-08 / D-18)', () => {
  let tmp: string;
  let url: string;
  let src: Client;

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-dump-'));
    url = `file:${path.join(tmp, 'state.db')}`;
    (await openDb({ url })).close(); // migrated to head
    src = createClient({ url, intMode: 'bigint' });
    await src.execute(
      "INSERT INTO video_log (jobId, question, title, costUsd, durationMs, description, createdAt, updatedAt) VALUES ('j_1', 'Why can''t it''s?', 'Hé ☃ 🌈 漢字', 0.123456, 71000, NULL, '2026-12-14T00:00:00Z', '2026-12-14T00:00:00Z')",
    );
    await src.execute("INSERT INTO video_log (jobId, costUsd, createdAt, updatedAt) VALUES ('j_2', 2.0, 'x', 'y')");
    await src.execute(
      "INSERT INTO ops_state (key, value, updatedAt) VALUES ('ramp', '{\"level\":1,\"note\":\"line1\nline2\"}', '2026-12-14T00:00:00Z')",
    );
    await src.execute('CREATE TABLE "odd ""name""" (id INTEGER PRIMARY KEY, b BLOB, n, r REAL, t TEXT)');
    await src.execute({ sql: 'INSERT INTO "odd ""name""" (b, n, r, t) VALUES (?, ?, ?, ?)', args: [new Uint8Array([1, 2, 254, 0]), 9007199254740993n, 1.5, "a'b"] });
    await src.execute('INSERT INTO "odd ""name""" (b, n, r, t) VALUES (NULL, 3.25, 7, NULL)');
  });

  afterEach(async () => {
    src.close();
    await rm(tmp, { recursive: true, force: true });
  });

  it('round-trips every table and value into a fresh DB', async () => {
    const dump = await dumpDatabase(src);
    expect(dump.sql.startsWith('PRAGMA foreign_keys=OFF;\nBEGIN;\n')).toBe(true);
    expect(dump.sql.trimEnd().endsWith('COMMIT;')).toBe(true);
    expect(dump.sql).toContain('INSERT INTO "__drizzle_migrations" VALUES(');
    const lastTable = dump.sql.lastIndexOf('CREATE TABLE');
    const firstIndex = dump.sql.indexOf('CREATE INDEX');
    const firstUnique = dump.sql.indexOf('CREATE UNIQUE INDEX');
    const firstIdx = [firstIndex, firstUnique].filter((i) => i >= 0).sort((a, b) => a - b)[0]!;
    expect(firstIdx).toBeGreaterThan(lastTable);

    const dst = createClient({ url: `file:${path.join(tmp, 'restore.db')}`, intMode: 'bigint' });
    try {
      await dst.executeMultiple(dump.sql);
      const [a, b] = [await snapshot(src), await snapshot(dst)];
      expect(b).toEqual(a);
      expect(a['__drizzle_migrations']!.length).toBeGreaterThan(0);
      expect(a['odd "name"']).toHaveLength(2);
      expect(dump.rows).toBe(Object.values(a).reduce((n, rows) => n + rows.length, 0));
      expect(dump.tables).toBe(Object.keys(a).length);
      // Indexes came along too.
      const idx = async (c: Client) => (await c.execute("SELECT name FROM sqlite_schema WHERE type = 'index' AND sql IS NOT NULL ORDER BY name")).rows.map((r) => String(r.name));
      expect(await idx(src)).not.toEqual([]);
      expect(await idx(dst)).toEqual(await idx(src));
    } finally {
      dst.close();
    }
  });

  it('writeDump writes a 0600 gzip of the same SQL', async () => {
    const file = path.join(tmp, 'backup', 's.sql.gz');
    const r = await writeDump({ url }, file);
    expect(r.out).toBe(file);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const sql = gunzipSync(readFileSync(file)).toString('utf8');
    expect(sql).toBe((await dumpDatabase(src)).sql);
    expect(r.bytes).toBe(statSync(file).size);
  });

  it('`db dump --out` prints {tables, rows, bytes, out} and never the DB URL', () => {
    const file = path.join(tmp, 'cli', 's.sql.gz');
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, ELI5_NO_DOTENV: '1', ELI5_CONFIG_FILE: 'config/default.yaml', DATABASE_URL: url };
    const cli = (args: string[]) => spawnSync('node', ['--import', 'tsx', 'apps/pipeline/src/cli.ts', ...args], { cwd: repoRoot, encoding: 'utf8', env });
    expect(cli(['db', 'dump']).status).toBe(64);
    const res = cli(['db', 'dump', '--out', file]);
    expect(res.status, res.stderr).toBe(0);
    const last = JSON.parse(res.stdout.trim().split('\n').at(-1)!) as Record<string, unknown>;
    expect(Object.keys(last).sort()).toEqual(['bytes', 'out', 'rows', 'tables']);
    expect(res.stdout + res.stderr).not.toContain(url);
    expect(gunzipSync(readFileSync(file)).toString('utf8')).toContain('INSERT INTO "video_log" VALUES(');
  }, 60_000);
});
