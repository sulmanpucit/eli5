import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { AbandonRefusedError, abandonJob } from '../src/db/abandon.js';
import { MIGRATIONS_FOLDER, MigrationBlockedError, openDb } from '../src/db/client.js';
import { findRunningJobsRaw, hasPendingMigrations } from '../src/db/preflight.js';
import { findRepoRoot } from '../src/repo-root.js';

const T0 = '2026-12-13T00:00:00Z';

describe('WR-13 job abandon (03-17)', () => {
  let tmp: string;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-abandon-'));
  });
  afterAll(async () => {
    await rm(tmp, { recursive: true, force: true });
  });
  let n = 0;
  const freshUrl = (): string => `file:${path.join(tmp, `s${++n}.db`)}`;

  /** A current-schema DB (all migrations applied through openDb). */
  async function currentDb(): Promise<string> {
    const url = freshUrl();
    (await openDb({ url })).close();
    return url;
  }

  /** A DB migrated only through the tag starting with `lastTagPrefix`, so later tags are pending. */
  async function dbThrough(lastTagPrefix: string): Promise<string> {
    const folder = path.join(tmp, `mig-${++n}`);
    await cp(MIGRATIONS_FOLDER, folder, { recursive: true });
    const journalFile = path.join(folder, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalFile, 'utf8')) as { entries: Array<{ tag: string }> };
    journal.entries = journal.entries.filter((e) => e.tag.slice(0, lastTagPrefix.length) <= lastTagPrefix);
    await writeFile(journalFile, JSON.stringify(journal));
    const url = freshUrl();
    const client = createClient({ url });
    try {
      await migrate(drizzle(client), { migrationsFolder: folder });
    } finally {
      client.close();
    }
    return url;
  }

  /** Raw inserts using only pre-0004 columns, so they work on every DB era. */
  async function seed(
    url: string,
    rows: {
      job: { id: string; status: string; topicId?: string };
      topic?: { id: string; status: string; jobId: string | null };
      upload?: string;
    },
  ): Promise<void> {
    const c = createClient({ url });
    try {
      if (rows.topic) {
        await c.execute({
          sql: 'insert into topics (id, question, category, source, status, jobId, updatedAt) values (?, ?, ?, ?, ?, ?, ?)',
          args: [rows.topic.id, `Why ${rows.topic.id}?`, 'sci', 'seed', rows.topic.status, rows.topic.jobId, T0],
        });
      }
      await c.execute({
        sql: 'insert into jobs (id, topicId, dir, status, createdAt, updatedAt) values (?, ?, ?, ?, ?, ?)',
        args: [rows.job.id, rows.job.topicId ?? null, '/tmp/x', rows.job.status, T0, T0],
      });
      if (rows.upload) {
        await c.execute({
          sql: "insert into uploads (jobId, platform, status, updatedAt) values (?, 'youtube', ?, ?)",
          args: [rows.job.id, rows.upload, T0],
        });
      }
    } finally {
      c.close();
    }
  }

  async function row(url: string, sql: string, id: string): Promise<Record<string, unknown> | undefined> {
    const c = createClient({ url });
    try {
      const rs = await c.execute({ sql, args: [id] });
      return rs.rows[0] as Record<string, unknown> | undefined;
    } finally {
      c.close();
    }
  }
  const jobRow = (url: string, id: string) => row(url, 'select status, error from jobs where id = ?', id);
  const topicRow = (url: string, id: string) => row(url, 'select status, jobId from topics where id = ?', id);

  async function refusal(url: string, id: string): Promise<Error> {
    const err = await abandonJob({ url }, id).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AbandonRefusedError);
    return err as Error;
  }

  it('abandons a running job and hands its in-progress topic back', async () => {
    const url = await currentDb();
    await seed(url, { job: { id: 'j1', status: 'running', topicId: 't1' }, topic: { id: 't1', status: 'in_progress', jobId: 'j1' } });
    const r = await abandonJob({ url }, 'j1');
    expect(r).toEqual({ jobId: 'j1', previousStatus: 'running', topicId: 't1', topicHandedBack: true });
    expect(await jobRow(url, 'j1')).toMatchObject({ status: 'failed', error: 'abandoned (by owner)' });
    expect((await topicRow(url, 't1'))?.status).toBe('new');
  });

  it('leaves a topic in progress for another job untouched', async () => {
    const url = await currentDb();
    await seed(url, { job: { id: 'j2', status: 'rendered', topicId: 't2' }, topic: { id: 't2', status: 'in_progress', jobId: 'j_other' } });
    const r = await abandonJob({ url }, 'j2');
    expect(r).toMatchObject({ previousStatus: 'rendered', topicHandedBack: false });
    expect((await jobRow(url, 'j2'))?.status).toBe('failed');
    expect(await topicRow(url, 't2')).toMatchObject({ status: 'in_progress', jobId: 'j_other' });
  });

  it('abandons a needs_attention job but keeps its used topic used (CR-02)', async () => {
    const url = await currentDb();
    await seed(url, {
      job: { id: 'j3', status: 'needs_attention', topicId: 't3' },
      topic: { id: 't3', status: 'used', jobId: 'j3' },
      upload: 'interrupted',
    });
    const r = await abandonJob({ url }, 'j3');
    expect(r).toMatchObject({ previousStatus: 'needs_attention', topicHandedBack: false });
    expect((await jobRow(url, 'j3'))?.status).toBe('failed');
    expect((await topicRow(url, 't3'))?.status).toBe('used');
  });

  it('abandons an upload_pending job (interrupted upload) and keeps its used topic used (04-01)', async () => {
    const url = await currentDb();
    await seed(url, {
      job: { id: 'j3p', status: 'upload_pending', topicId: 't3p' },
      topic: { id: 't3p', status: 'used', jobId: 'j3p' },
      upload: 'interrupted',
    });
    const r = await abandonJob({ url }, 'j3p');
    expect(r).toMatchObject({ previousStatus: 'upload_pending', topicHandedBack: false });
    expect(await jobRow(url, 'j3p')).toMatchObject({ status: 'failed', error: 'abandoned (by owner)' });
    expect((await topicRow(url, 't3p'))?.status).toBe('used');
  });

  it.each(['uploading', 'posted'])('refuses an upload_pending job whose upload is %s', async (upload) => {
    const url = await currentDb();
    await seed(url, { job: { id: 'j3q', status: 'upload_pending' }, upload });
    await refusal(url, 'j3q');
    expect((await jobRow(url, 'j3q'))?.status).toBe('upload_pending');
  });

  it("refuses while the YouTube upload is 'uploading' (outcome unknown)", async () => {
    const url = await currentDb();
    await seed(url, {
      job: { id: 'j4', status: 'rendered', topicId: 't4' },
      topic: { id: 't4', status: 'in_progress', jobId: 'j4' },
      upload: 'uploading',
    });
    const err = await refusal(url, 'j4');
    expect(err.message).toMatch(/uploading/);
    expect(err.message).toMatch(/outcome/);
    expect(await jobRow(url, 'j4')).toMatchObject({ status: 'rendered', error: null });
    expect((await topicRow(url, 't4'))?.status).toBe('in_progress');
  });

  it('refuses when the YouTube upload is already posted', async () => {
    const url = await currentDb();
    await seed(url, {
      job: { id: 'j5', status: 'rendered', topicId: 't5' },
      topic: { id: 't5', status: 'in_progress', jobId: 'j5' },
      upload: 'posted',
    });
    expect((await refusal(url, 'j5')).message).toMatch(/already published/);
    expect((await jobRow(url, 'j5'))?.status).toBe('rendered');
    expect((await topicRow(url, 't5'))?.status).toBe('in_progress');
  });

  it.each(['published', 'qa_failed', 'failed'])('refuses a terminal %s job', async (status) => {
    const url = await currentDb();
    await seed(url, { job: { id: 'j6', status } });
    expect((await refusal(url, 'j6')).message).toMatch(/already/);
    expect(await jobRow(url, 'j6')).toMatchObject({ status, error: null });
  });

  it('refuses an unknown id', async () => {
    const url = await currentDb();
    expect((await refusal(url, 'nope')).message).toMatch(/no job/);
  });

  it('treats the id as data, never SQL (T-03-17-01)', async () => {
    const url = await currentDb();
    await seed(url, { job: { id: 'j7', status: 'running' } });
    expect((await refusal(url, "j7' OR '1'='1")).message).toMatch(/no job/);
    expect((await jobRow(url, 'j7'))?.status).toBe('running');
  });

  it('WR-13: unblocks a pending migration on a 0003-era DB with a rendered job, without --force', async () => {
    const url = await dbThrough('0003');
    await seed(url, { job: { id: 'j_inflight', status: 'rendered', topicId: 't8' }, topic: { id: 't8', status: 'in_progress', jobId: 'j_inflight' } });
    const blocked = await openDb({ url }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(blocked).toBeInstanceOf(MigrationBlockedError);
    expect(await hasPendingMigrations({ url }, MIGRATIONS_FOLDER)).toBe(true);

    const r = await abandonJob({ url }, 'j_inflight');
    expect(r).toMatchObject({ previousStatus: 'rendered', topicHandedBack: true });
    expect(await findRunningJobsRaw({ url })).toEqual([]);

    (await openDb({ url })).close();
    expect(await hasPendingMigrations({ url }, MIGRATIONS_FOLDER)).toBe(false);
  });

  describe('CLI `pnpm eli5 job abandon <id>`', () => {
    it('abandons a running job: exit 0, JSON with abandoned true and the job id', async () => {
      const url = await currentDb();
      await seed(url, { job: { id: 'j_cli', status: 'running', topicId: 'tc' }, topic: { id: 'tc', status: 'in_progress', jobId: 'j_cli' } });
      const res = runCli(url, ['job', 'abandon', 'j_cli']);
      expect(res.status).toBe(0);
      const out = JSON.parse(res.stdout.trim().split('\n').at(-1)!) as Record<string, unknown>;
      expect(out).toMatchObject({ abandoned: true, jobId: 'j_cli', previousStatus: 'running', topicHandedBack: true });
      expect(res.stdout).not.toContain(url);
      expect((await jobRow(url, 'j_cli'))?.status).toBe('failed');
    }, 60_000);

    it('an unknown id exits 1 with "no job" on stderr', async () => {
      const url = await currentDb();
      const res = runCli(url, ['job', 'abandon', 'missing']);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('no job');
    }, 60_000);

    it('without an id exits 64', async () => {
      const url = await currentDb();
      const res = runCli(url, ['job', 'abandon']);
      expect(res.status).toBe(64);
      expect(res.stderr).toContain('job abandon needs a job id');
    }, 60_000);

    it('WR-13: on a 0003-era DB with a rendered job, abandon exits 0 and db status reports safeToMigrate', async () => {
      const url = await dbThrough('0003');
      await seed(url, { job: { id: 'j_inflight', status: 'rendered' } });
      const before = runCli(url, ['db', 'status']);
      expect(JSON.parse(before.stdout.trim().split('\n').at(-1)!)).toMatchObject({ runningJobs: ['j_inflight'], safeToMigrate: false });
      const res = runCli(url, ['job', 'abandon', 'j_inflight']);
      expect(res.status).toBe(0);
      const status = runCli(url, ['db', 'status']);
      expect(status.status).toBe(0);
      const s = JSON.parse(status.stdout.trim().split('\n').at(-1)!) as { pending: string[]; safeToMigrate: boolean };
      expect(s.safeToMigrate).toBe(true);
      expect(s.pending.length).toBeGreaterThan(0); // abandon never migrates
    }, 60_000);
  });

  it('MigrationBlockedError names the abandon command and keeps the old guidance', () => {
    const msg = new MigrationBlockedError(['j1'], ['0004_x']).message;
    expect(msg).toContain('finish or abandon these jobs, then run `pnpm eli5 db migrate`');
    expect(msg).toContain('pnpm eli5 job abandon');
  });
});

function runCli(url: string, args: string[]) {
  return spawnSync('node', ['--import', 'tsx', 'apps/pipeline/src/cli.ts', ...args], {
    cwd: findRepoRoot(),
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ELI5_NO_DOTENV: '1', ELI5_CONFIG_FILE: 'config/default.yaml', DATABASE_URL: url },
  });
}
