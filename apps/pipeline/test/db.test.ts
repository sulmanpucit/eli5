import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { MIGRATIONS_FOLDER, MigrationBlockedError, openDb } from '../src/db/client.js';
import { findRunningJobsRaw, hasPendingMigrations, pendingMigrations } from '../src/db/preflight.js';
import { createRepo } from '../src/db/repo.js';
import { findRepoRoot } from '../src/repo-root.js';

const TABLES = ['__drizzle_migrations', 'job_stages', 'jobs', 'oauth_tokens', 'topics', 'uploads'];

describe('libSQL state (FND-04)', () => {
  it('applies the committed migrations on :memory:', async () => {
    const { client, close } = await openDb({ url: ':memory:' });
    const rs = await client.execute("select name from sqlite_master where type = 'table' order by name");
    const names = rs.rows.map((r) => String(r.name));
    for (const t of TABLES) expect(names).toContain(t);
    close();
  });

  it('is idempotent: re-opening a migrated file DB applies nothing new', async () => {
    const os = await import('node:os');
    const path = await import('node:path');
    const { mkdtemp, rm } = await import('node:fs/promises');
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-db-'));
    const url = `file:${path.join(tmp, 'nested', 'state.db')}`;
    (await openDb({ url })).close();
    (await openDb({ url })).close();
    const c = createClient({ url });
    const rs = await c.execute('select count(*) as n from __drizzle_migrations');
    expect(Number(rs.rows[0]!.n)).toBeGreaterThanOrEqual(1);
    c.close();
    await rm(tmp, { recursive: true, force: true });
  });

  it('moves a topic new -> in_progress -> used', async () => {
    const { db, close } = await openDb({ url: ':memory:' });
    const repo = createRepo(db);
    const topic = { id: 'cli-00000001', question: 'Why do owls hoot?', category: 'cli', source: 'cli' as const };
    expect(await repo.topics.upsertCliTopic(topic)).toEqual(topic);
    expect((await repo.topics.getStatusMap()).get(topic.id)).toBe('new');

    await repo.jobs.create({ id: 'j1', dir: '/tmp/j1' });
    await repo.topics.markInProgress(topic, 'j1');
    expect((await repo.topics.get(topic.id))).toMatchObject({ status: 'in_progress', jobId: 'j1' });

    await repo.topics.markUsed(topic.id);
    expect((await repo.topics.getStatusMap()).get(topic.id)).toBe('used');

    await repo.topics.markRejected(topic.id, 'misleading claim');
    expect(await repo.topics.get(topic.id)).toMatchObject({ status: 'rejected', rejectReason: 'misleading claim' });

    // Same question again through --topic keeps the stored id (unique question constraint).
    const again = await repo.topics.upsertCliTopic({ ...topic, id: 'cli-ffffffff' });
    expect(again.id).toBe(topic.id);
    close();
  });

  it('tracks jobs and finds the latest running one', async () => {
    const { db, close } = await openDb({ url: ':memory:' });
    const repo = createRepo(db);
    expect(await repo.jobs.findRunning()).toBeNull();
    await repo.jobs.create({ id: 'j1', dir: '/tmp/j1' });
    expect((await repo.jobs.findRunning())?.id).toBe('j1');
    await repo.jobs.setStatus('j1', 'failed', 'boom');
    expect(await repo.jobs.get('j1')).toMatchObject({ status: 'failed', error: 'boom' });
    expect(await repo.jobs.findRunning()).toBeNull();
    close();
  });

  it('resumes a rendered job like a running one, newest first (WR-01)', async () => {
    const { db, close } = await openDb({ url: ':memory:' });
    const repo = createRepo(db);
    await repo.jobs.create({ id: 'j_rendered_only', dir: '/tmp/r' });
    await repo.jobs.setStatus('j_rendered_only', 'rendered');
    expect((await repo.jobs.findRunning())?.id).toBe('j_rendered_only');
    await repo.jobs.setStatus('j_rendered_only', 'failed', 'done with it');
    await repo.jobs.create({ id: 'j_old_running', dir: '/tmp/a' });
    await new Promise((r) => setTimeout(r, 5));
    await repo.jobs.create({ id: 'j_new_rendered', dir: '/tmp/b' });
    await repo.jobs.setStatus('j_new_rendered', 'rendered');
    expect((await repo.jobs.findRunning())?.id).toBe('j_new_rendered');
    close();
  });

  it('never resumes a job in a terminal status (WR-01)', async () => {
    const { db, close } = await openDb({ url: ':memory:' });
    const repo = createRepo(db);
    const terminal = ['published', 'qa_failed', 'failed', 'exhausted', 'dry_run_complete', 'blocked_kill_switch'] as const;
    for (const status of terminal) {
      await repo.jobs.create({ id: `j_${status}`, dir: `/tmp/${status}` });
      await repo.jobs.setStatus(`j_${status}`, status);
    }
    expect(await repo.jobs.findRunning()).toBeNull();
    close();
  });

  it('upserts an upload row by (jobId, platform)', async () => {
    const { db, close } = await openDb({ url: ':memory:' });
    const repo = createRepo(db);
    await repo.uploads.set('j1', 'youtube', { status: 'uploading', attempts: 1 });
    const posted = await repo.uploads.set('j1', 'youtube', { status: 'posted', remoteId: 'abc' });
    expect(posted).toMatchObject({ jobId: 'j1', platform: 'youtube', status: 'posted', remoteId: 'abc', attempts: 1 });
    await repo.uploads.set('j2', 'youtube', { status: 'skipped_dry_run' });
    expect((await repo.uploads.get('j2', 'youtube'))?.status).toBe('skipped_dry_run');
    expect((await repo.uploads.get('j1', 'youtube'))?.remoteId).toBe('abc');
    close();
  });

  it('upserts stage rows and oauth tokens', async () => {
    const { db, close } = await openDb({ url: ':memory:' });
    const repo = createRepo(db);
    await repo.stages.markRunning('j1', 'tts', { provider: 'fake' });
    expect((await repo.stages.get('j1', 'tts'))?.status).toBe('running');
    await repo.stages.markDone('j1', 'tts', { artifactPath: '/x/tts.json', sha256: 'abc', provider: 'fake' });
    expect(await repo.stages.get('j1', 'tts')).toMatchObject({ status: 'done', sha256: 'abc', provider: 'fake' });

    await repo.tokens.upsert({ platform: 'youtube', accountId: 'me', ciphertext: 'c1', keyVersion: 'v1', scopes: 's' });
    await repo.tokens.upsert({ platform: 'youtube', accountId: 'me', ciphertext: 'c2', keyVersion: 'v1', scopes: 's' });
    expect((await repo.tokens.get('youtube'))?.ciphertext).toBe('c2');
    expect((await repo.tokens.get('youtube', 'me'))?.ciphertext).toBe('c2');
    expect(await repo.tokens.get('tiktok')).toBeNull();
    close();
  });
});

describe('Phase 3 schema: migration 0003 (VID-03, VID-04, VID-05, VID-06)', () => {
  let tmp: string;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-db3-'));
  });
  afterAll(async () => {
    await rm(tmp, { recursive: true, force: true });
  });
  let n = 0;
  const freshUrl = (): string => `file:${path.join(tmp, `s${++n}.db`)}`;

  it('openDb applies 0003: new tables and columns exist and jobs accept qa_failed', async () => {
    const { db, client, close } = await openDb({ url: freshUrl() });
    try {
      const tables = (await client.execute("select name from sqlite_master where type = 'table'")).rows.map((r) => String(r.name));
      expect(tables).toEqual(expect.arrayContaining(['stock_clips', 'stock_search_cache']));
      const cols = async (t: string) => (await client.execute(`pragma table_info(${t})`)).rows.map((r) => String(r.name));
      expect(await cols('job_variations')).toContain('style');
      expect(await cols('uploads')).toContain('thumbnail');
      const repo = createRepo(db);
      await repo.jobs.create({ id: 'j1', dir: '/tmp/j1' });
      await repo.jobs.setStatus('j1', 'qa_failed', 'duration');
      expect(await repo.jobs.get('j1')).toMatchObject({ status: 'qa_failed', error: 'duration' });
      expect(await pendingMigrations(client, MIGRATIONS_FOLDER)).toEqual([]);
    } finally {
      close();
    }
  });

  it('a brand-new empty file: DB (no jobs table) migrates cleanly to the latest migration through openDb', async () => {
    const url = freshUrl();
    expect(await findRunningJobsRaw({ url })).toEqual([]);
    expect(await hasPendingMigrations({ url }, MIGRATIONS_FOLDER)).toBe(true);
    const { client, close } = await openDb({ url });
    try {
      const tags = (await client.execute('select count(*) as n from __drizzle_migrations')).rows[0]!.n;
      expect(Number(tags)).toBe(journalTags().length);
      expect(journalTags().at(-1)).toMatch(/^0005_/);
    } finally {
      close();
    }
    expect(await hasPendingMigrations({ url }, MIGRATIONS_FOLDER)).toBe(false);
  });

  it('0005 (Phase 4): a fresh DB migrated to head has slots, pipeline_runs, ops_state, video_log and the reconcile columns', async () => {
    const { client, close } = await openDb({ url: freshUrl() });
    try {
      const tables = (await client.execute("select name from sqlite_schema where type = 'table'")).rows.map((r) => String(r.name));
      expect(tables).toEqual(expect.arrayContaining(['slots', 'pipeline_runs', 'ops_state', 'video_log']));
      const uploadCols = (await client.execute('pragma table_info(uploads)')).rows.map((r) => String(r.name));
      expect(uploadCols).toEqual(
        expect.arrayContaining(['attemptStartedAt', 'reconcileFirstMissingAt', 'reconcileCheckedAt', 'publishAt', 'sentJson']),
      );
      const jobCols = (await client.execute('pragma table_info(jobs)')).rows.map((r) => String(r.name));
      expect(jobCols).toEqual(expect.arrayContaining(['artifactRunId', 'artifactName']));
    } finally {
      close();
    }
  });

  it('style round-trip: setStyle / getStyle / recentStyles', async () => {
    const { db, close } = await openDb({ url: freshUrl() });
    try {
      const repo = createRepo(db);
      const v = { structure: 'A-x', hookStyle: 'h', analogyWorld: 'w' };
      await repo.variations.record({ ...v, jobId: 'j1', topicId: 't1' });
      await new Promise((r) => setTimeout(r, 5));
      await repo.variations.record({ ...v, jobId: 'j2', topicId: 't2' });
      await new Promise((r) => setTimeout(r, 5));
      await repo.variations.record({ ...v, jobId: 'j3', topicId: 't3' });
      expect(await repo.variations.getStyle('j1')).toBeNull();
      await repo.variations.setStyle('j1', { palette: 'sunset', motion: 2 });
      await repo.variations.setStyle('j3', { palette: 'ocean' });
      expect(await repo.variations.getStyle('j1')).toEqual({ palette: 'sunset', motion: 2 });
      expect(await repo.variations.getStyle('nope')).toBeNull();
      expect(await repo.variations.recentStyles(10)).toEqual([
        { jobId: 'j3', style: { palette: 'ocean' } },
        { jobId: 'j1', style: { palette: 'sunset', motion: 2 } },
      ]);
      expect(await repo.variations.recentStyles(1)).toHaveLength(1);
    } finally {
      close();
    }
  });

  it('getStyle returns null for an unparsable style', async () => {
    const { db, client, close } = await openDb({ url: freshUrl() });
    try {
      const repo = createRepo(db);
      await repo.variations.record({ structure: 'A', hookStyle: 'h', analogyWorld: 'w', jobId: 'j1', topicId: 't1' });
      await client.execute("update job_variations set style = '{broken' where jobId = 'j1'");
      expect(await repo.variations.getStyle('j1')).toBeNull();
      expect(await repo.variations.recentStyles(5)).toEqual([]);
    } finally {
      close();
    }
  });

  it('thumbnail status, stock clips and the stock search cache', async () => {
    const { db, client, close } = await openDb({ url: freshUrl() });
    try {
      const repo = createRepo(db);
      await repo.uploads.set('j1', 'youtube', { status: 'posted' });
      await repo.uploads.setThumbnail('j1', 'youtube', 'unsupported');
      expect((await repo.uploads.get('j1', 'youtube'))?.thumbnail).toBe('unsupported');

      const clip = {
        jobId: 'j1', beatId: 'b3', provider: 'pexels', providerId: '123', pageUrl: 'https://www.pexels.com/video/123/',
        author: 'A', authorUrl: null, license: 'Pexels License', query: 'ocean waves', downloadedAt: new Date().toISOString(), fileSha256: 'aa',
      };
      await repo.stockClips.record(clip);
      await repo.stockClips.record({ ...clip, providerId: '456' });
      await repo.stockClips.record({ ...clip, beatId: 'b5' });
      const listed = await repo.stockClips.listForJob('j1');
      expect(listed.map((c) => [c.beatId, c.providerId])).toEqual([['b3', '456'], ['b5', '123']]);

      await repo.stockCache.put('pixabay', 'ocean waves', '{"hits":[]}');
      expect(await repo.stockCache.get('pixabay', 'ocean waves', 24 * 3600_000)).toBe('{"hits":[]}');
      expect(await repo.stockCache.get('pexels', 'ocean waves', 24 * 3600_000)).toBeNull();
      // Older than maxAgeMs: a miss.
      const old = new Date(Date.now() - 25 * 3600_000).toISOString();
      await client.execute({ sql: 'update stock_search_cache set fetchedAt = ? where provider = ?', args: [old, 'pixabay'] });
      expect(await repo.stockCache.get('pixabay', 'ocean waves', 24 * 3600_000)).toBeNull();
      await repo.stockCache.put('pixabay', 'ocean waves', '{"hits":[1]}');
      expect(await repo.stockCache.get('pixabay', 'ocean waves', 24 * 3600_000)).toBe('{"hits":[1]}');
    } finally {
      close();
    }
  });

  it('countByTopicAndStatus counts qa_failed jobs per topic', async () => {
    const { db, close } = await openDb({ url: freshUrl() });
    try {
      const repo = createRepo(db);
      await repo.jobs.create({ id: 'j1', topicId: 't1', dir: '/tmp/j1' });
      await repo.jobs.create({ id: 'j2', topicId: 't1', dir: '/tmp/j2' });
      await repo.jobs.create({ id: 'j3', topicId: 't2', dir: '/tmp/j3' });
      expect(await repo.jobs.countByTopicAndStatus('t1', 'qa_failed')).toBe(0);
      await repo.jobs.setStatus('j1', 'qa_failed');
      await repo.jobs.setStatus('j3', 'qa_failed');
      expect(await repo.jobs.countByTopicAndStatus('t1', 'qa_failed')).toBe(1);
      await repo.jobs.setStatus('j2', 'qa_failed');
      expect(await repo.jobs.countByTopicAndStatus('t1', 'qa_failed')).toBe(2);
      expect(await repo.jobs.countByTopicAndStatus('t2', 'qa_failed')).toBe(1);
    } finally {
      close();
    }
  });

  /**
   * A file DB migrated only through the migration whose tag starts with `lastTagPrefix` (e.g. '0002', '0003'),
   * so every later tag is genuinely pending. Optionally raw-inserts job 'j_inflight' with `status`.
   */
  async function dbThrough(lastTagPrefix: string, withJob: boolean, status: string = 'running'): Promise<string> {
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
      if (withJob) {
        await client.execute(
          `insert into jobs (id, dir, status, createdAt, updatedAt) values ('j_inflight', '/tmp/x', '${status}', '2026-12-07T00:00:00Z', '2026-12-07T00:00:00Z')`,
        );
      }
    } finally {
      client.close();
    }
    return url;
  }

  /** Tags after the 0002 cut (0003 onwards): pending on a db0002 DB. */
  const tagsAfter0002 = (): string[] => journalTags().filter((t) => t >= '0003');

  describe('jobs resume guard columns (CR-02/CR-03, 03-14)', () => {
    it('create stores resumeAttempts 0 and the run mode (null when omitted)', async () => {
      const { db, close } = await openDb({ url: freshUrl() });
      try {
        const repo = createRepo(db);
        const created = await repo.jobs.create({ id: 'j_pub', dir: '/tmp/p', runMode: 'publish' });
        expect(created).toMatchObject({ resumeAttempts: 0, runMode: 'publish' });
        expect(await repo.jobs.get('j_pub')).toMatchObject({ resumeAttempts: 0, runMode: 'publish' });
        await repo.jobs.create({ id: 'j_none', dir: '/tmp/n' });
        expect(await repo.jobs.get('j_none')).toMatchObject({ resumeAttempts: 0, runMode: null });
        await repo.jobs.create({ id: 'j_dry', dir: '/tmp/d', runMode: 'dry_run' });
        expect((await repo.jobs.get('j_dry'))?.runMode).toBe('dry_run');
      } finally {
        close();
      }
    });

    it('bumpResumeAttempts increments and returns the new count', async () => {
      const { db, close } = await openDb({ url: freshUrl() });
      try {
        const repo = createRepo(db);
        await repo.jobs.create({ id: 'j1', dir: '/tmp/j1', runMode: 'publish' });
        expect(await repo.jobs.bumpResumeAttempts('j1')).toBe(1);
        expect(await repo.jobs.bumpResumeAttempts('j1')).toBe(2);
        expect((await repo.jobs.get('j1'))?.resumeAttempts).toBe(2);
        await expect(repo.jobs.bumpResumeAttempts('nope')).rejects.toThrow('job nope missing');
      } finally {
        close();
      }
    });

    it('needs_attention is terminal: findRunning never returns it', async () => {
      const { db, close } = await openDb({ url: freshUrl() });
      try {
        const repo = createRepo(db);
        await repo.jobs.create({ id: 'j1', dir: '/tmp/j1', runMode: 'publish' });
        await repo.jobs.setStatus('j1', 'needs_attention', 'x');
        expect(await repo.jobs.get('j1')).toMatchObject({ status: 'needs_attention', error: 'x' });
        expect(await repo.jobs.findRunning()).toBeNull();
        await repo.uploads.set('j1', 'youtube', { status: 'interrupted' });
        expect((await repo.uploads.get('j1', 'youtube'))?.status).toBe('interrupted');
      } finally {
        close();
      }
    });

    it('a 0003-era DB with a terminal job migrates to 0004 with resumeAttempts 0 and runMode null', async () => {
      const url = await dbThrough('0003', true, 'published');
      const pending = await pendingMigrations({ url }, MIGRATIONS_FOLDER);
      expect(pending).toEqual(journalTags().filter((t) => t >= '0004'));
      expect(pending[0]).toMatch(/^0004_/);
      expect(pending.some((t) => /^0005_/.test(t))).toBe(true);
      const { db, client, close } = await openDb({ url });
      try {
        const cols = (await client.execute('pragma table_info(jobs)')).rows.map((r) => String(r.name));
        expect(cols).toEqual(expect.arrayContaining(['resumeAttempts', 'runMode']));
        expect(await createRepo(db).jobs.get('j_inflight')).toMatchObject({ status: 'published', resumeAttempts: 0, runMode: null });
      } finally {
        close();
      }
      expect(await hasPendingMigrations({ url }, MIGRATIONS_FOLDER)).toBe(false);
    });

    it('a 0003-era DB with a rendered job still blocks 0004 (T-03-06)', async () => {
      const url = await dbThrough('0003', true, 'rendered');
      const err = await openDb({ url }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(MigrationBlockedError);
      expect((err as Error).message).toContain('j_inflight');
      expect(await hasPendingMigrations({ url }, MIGRATIONS_FOLDER)).toBe(true);
    });
  });

  describe('migration guard (Pitfall 6, T-03-06)', () => {
    /** A file DB migrated only through 0002, optionally with an in-flight job ('running' or 'rendered'). */
    async function db0002(withRunningJob: boolean, status: 'running' | 'rendered' = 'running'): Promise<string> {
      return dbThrough('0002', withRunningJob, status);
    }

    it('openDb throws MigrationBlockedError naming the running job on a 0002 DB', async () => {
      const url = await db0002(true);
      expect(await pendingMigrations({ url }, MIGRATIONS_FOLDER)).toEqual(tagsAfter0002());
      expect(await findRunningJobsRaw({ url })).toEqual(['j_inflight']);
      const err = await openDb({ url }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(MigrationBlockedError);
      expect((err as Error).message).toContain('j_inflight');
      expect((err as Error).message).toContain('finish or abandon these jobs, then run `pnpm eli5 db migrate`');
      // Nothing was applied.
      expect(await hasPendingMigrations({ url }, MIGRATIONS_FOLDER)).toBe(true);
    });

    it('a rendered job also blocks a pending migration (WR-01)', async () => {
      const url = await db0002(true, 'rendered');
      expect(await findRunningJobsRaw({ url })).toEqual(['j_inflight']);
      const err = await openDb({ url }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(MigrationBlockedError);
      expect((err as Error).message).toContain('j_inflight');
      expect(await hasPendingMigrations({ url }, MIGRATIONS_FOLDER)).toBe(true);
    });

    it('`pnpm eli5 db migrate` exits 1 naming the job without --force, applies with --force', () => {
      // Sync wrapper: build the DB first, then spawn the CLI twice.
      return db0002(true).then((url) => {
        const blocked = runMigrateCli(url, []);
        expect(blocked.status).toBe(1);
        expect(blocked.stderr).toContain('j_inflight');
        expect(blocked.stdout).not.toContain('migrated');
        const forced = runMigrateCli(url, ['--force']);
        expect(forced.status, forced.stderr).toBe(0);
        expect(forced.stdout.trim()).toBe('{"migrated":true}');
      });
    }, 60_000);

    it('`pnpm eli5 db status` is read-only: reports pending tags and running jobs, applies nothing', async () => {
      const url = await db0002(true);
      const res = runCli(url, ['db', 'status']);
      expect(res.status, res.stderr).toBe(0);
      expect(JSON.parse(res.stdout)).toEqual({ pending: tagsAfter0002(), runningJobs: ['j_inflight'], safeToMigrate: false });
      expect(await hasPendingMigrations({ url }, MIGRATIONS_FOLDER)).toBe(true);
    }, 60_000);

    it('with no running job, openDb and `db migrate` both apply 0003', async () => {
      const urlA = await db0002(false);
      (await openDb({ url: urlA })).close();
      expect(await hasPendingMigrations({ url: urlA }, MIGRATIONS_FOLDER)).toBe(false);

      const urlB = await db0002(false);
      const res = runMigrateCli(urlB, []);
      expect(res.status, res.stderr).toBe(0);
      expect(res.stdout.trim()).toBe('{"migrated":true}');
      expect(await hasPendingMigrations({ url: urlB }, MIGRATIONS_FOLDER)).toBe(false);
    }, 60_000);

    it('a running job on an up-to-date DB does not block openDb', async () => {
      const url = freshUrl();
      const first = await openDb({ url });
      await createRepo(first.db).jobs.create({ id: 'j_live', dir: '/tmp/l' });
      first.close();
      const again = await openDb({ url });
      again.close();
    });
  });
});

function journalTags(): string[] {
  const j = JSON.parse(readFileSync(path.join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8')) as { entries: Array<{ tag: string }> };
  return j.entries.map((e) => e.tag);
}

function runMigrateCli(url: string, extra: string[]) {
  return runCli(url, ['db', 'migrate', ...extra]);
}

function runCli(url: string, args: string[]) {
  return spawnSync('node', ['--import', 'tsx', 'apps/pipeline/src/cli.ts', ...args], {
    cwd: findRepoRoot(),
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ELI5_NO_DOTENV: '1', ELI5_CONFIG_FILE: 'config/default.yaml', DATABASE_URL: url },
  });
}
