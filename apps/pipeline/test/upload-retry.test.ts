import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FakePublisher } from '../src/adapters/publish/fake.js';
import type { UploadPatch } from '../src/db/repo.js';
import type { JobStatus } from '../src/db/schema.js';
import { sha256File } from '../src/orchestrator/checkpoint.js';
import { newJobId } from '../src/orchestrator/run.js';
import { UploadRetryRefusedError, collectPendingUploads, publishUpload } from '../src/stages/publish-upload.js';
import { makeTestDeps, repoRoot, silent, type TestDeps } from './helpers/deps.js';

const ENV_KEYS = ['ELI5_KILL_SWITCH', 'ELI5_DRY_RUN', 'ELI5_ALLOW_FAKE_CONTENT', 'GITHUB_RUN_ID'] as const;
const minsAgo = (m: number): string => new Date(Date.now() - m * 60_000).toISOString();
const hoursAgo = (h: number): string => minsAgo(h * 60);
const LIVE = { remoteId: 'yt_live', url: 'https://youtu.be/yt_live', privacyReported: 'private', publishAt: null };
const fake = (t: TestDeps): FakePublisher => t.deps.publishers.youtube as FakePublisher;

interface Seeded {
  jobId: string;
  topicId: string;
  videoPath: string;
}

interface SeedOptions {
  status?: JobStatus;
  upload?: UploadPatch | null;
  withLog?: boolean;
  artifact?: boolean;
  createdAt?: string;
}

/** A rendered job whose dir lives on another machine: job row, claimed topic, video_log row and a local "video". */
async function seed(t: TestDeps, o: SeedOptions = {}): Promise<Seeded> {
  const { repo } = t.deps;
  const jobId = newJobId();
  const topic = await repo.topics.upsertCliTopic({ id: `t_${jobId}`, question: `Why ${jobId}?`, category: 'science-nature', source: 'cli' });
  await repo.topics.markInProgress(topic, jobId);
  await repo.jobs.create({ id: jobId, topicId: topic.id, dir: path.join(t.tmp, 'elsewhere', jobId) });
  await repo.jobs.setStatus(jobId, o.status ?? 'upload_pending');
  if (o.artifact ?? true) await repo.jobs.setArtifact(jobId, '987654321', `video-${jobId}`);
  const videoPath = path.join(t.tmp, `${jobId}.mp4`);
  await writeFile(videoPath, randomBytes(64));
  if (o.withLog ?? true) {
    const ts = new Date().toISOString();
    await repo.videoLog.upsert({
      jobId,
      topicId: topic.id,
      question: topic.question,
      category: 'science-nature',
      hookStyle: null,
      structure: null,
      analogyWorld: null,
      voice: null,
      ttsProvider: null,
      styleJson: null,
      durationMs: 70_000,
      factcheckClaims: 4,
      factcheckPassing: 4,
      factcheckAttempt: 0,
      costUsd: 0.01,
      costBreakdownJson: null,
      title: `Logged title ${jobId}`,
      description: 'Logged description',
      tagsJson: JSON.stringify(['eli5', 'science']),
      videoSha256: await sha256File(videoPath),
      artifactRunId: '987654321',
      createdAt: ts,
      updatedAt: ts,
    });
  }
  if (o.upload) await repo.uploads.set(jobId, 'youtube', o.upload);
  if (o.createdAt) {
    const c = createClient({ url: t.dbUrl });
    await c.execute({ sql: 'UPDATE jobs SET createdAt = ? WHERE id = ?', args: [o.createdAt, jobId] });
    c.close();
  }
  return { jobId, topicId: topic.id, videoPath };
}

/** D-04 "clearly missing": the attempt started 45 min ago, the first miss was 15 min ago. */
const CLEARLY_MISSING: UploadPatch = { status: 'interrupted', attempts: 1, attemptStartedAt: minsAgo(45), reconcileFirstMissingAt: minsAgo(15) };

describe('D-16 / OPS-05: publishUpload from the kept video (04-08)', () => {
  let t: TestDeps | undefined;
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(async () => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    await t?.cleanup();
    t = undefined;
  });

  const autoReupload = () => makeTestDeps({ config: (c) => void (c.reconcile.autoReupload = true) });

  it('clearly-missing upload_pending job + matching video: one publish with the logged metadata -> published, topic used', async () => {
    t = await autoReupload();
    const s = await seed(t, { upload: CLEARLY_MISSING });
    const r = await publishUpload(t.deps, { jobId: s.jobId, videoPath: s.videoPath, coverPath: null, logger: silent });
    expect(r).toMatchObject({ outcome: 'published', jobId: s.jobId, via: 'uploaded' });
    expect(fake(t).findCalls).toEqual([s.jobId]);
    expect(fake(t).calls).toHaveLength(1);
    expect(fake(t).calls[0]).toMatchObject({
      jobId: s.jobId,
      videoPath: s.videoPath,
      metadata: { title: `Logged title ${s.jobId}`, description: 'Logged description', tags: ['eli5', 'science'] },
    });
    expect((await t.deps.repo.uploads.get(s.jobId, 'youtube'))?.attempts).toBe(2);
    expect((await t.deps.repo.jobs.get(s.jobId))?.status).toBe('published');
    expect((await t.deps.repo.topics.get(s.topicId))?.status).toBe('used');
  });

  it('same job already on the channel: no publish, published via found', async () => {
    t = await autoReupload();
    const s = await seed(t, { upload: CLEARLY_MISSING });
    fake(t).existing.set(s.jobId, LIVE);
    const r = await publishUpload(t.deps, { jobId: s.jobId, videoPath: s.videoPath, coverPath: null, logger: silent });
    expect(r).toMatchObject({ outcome: 'published', via: 'found', upload: { remoteId: 'yt_live' } });
    expect(fake(t).calls).toHaveLength(0);
    expect((await t.deps.repo.jobs.get(s.jobId))?.status).toBe('published');
  });

  it('T-04-08-01: a video whose sha256 differs is refused before any API call; nothing changes', async () => {
    t = await autoReupload();
    const s = await seed(t, { upload: CLEARLY_MISSING });
    const other = path.join(t.tmp, 'other.mp4');
    await writeFile(other, 'a different file');
    const before = await t.deps.repo.uploads.get(s.jobId, 'youtube');
    const err = await publishUpload(t.deps, { jobId: s.jobId, videoPath: other, coverPath: null, logger: silent }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UploadRetryRefusedError);
    expect((err as Error).message).toContain('sha256');
    expect(fake(t).findCalls).toHaveLength(0);
    expect(fake(t).calls).toHaveLength(0);
    expect(await t.deps.repo.uploads.get(s.jobId, 'youtube')).toEqual(before);
    expect((await t.deps.repo.jobs.get(s.jobId))?.status).toBe('upload_pending');
  });

  it('a job without a video_log row is refused (no API call)', async () => {
    t = await autoReupload();
    const s = await seed(t, { upload: CLEARLY_MISSING, withLog: false });
    const err = await publishUpload(t.deps, { jobId: s.jobId, videoPath: s.videoPath, coverPath: null, logger: silent }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UploadRetryRefusedError);
    expect((err as Error).message).toContain('no video_log row');
    expect(fake(t).findCalls).toHaveLength(0);
    expect(fake(t).calls).toHaveLength(0);
  });

  it.each(['published', 'running'] as const)('a %s job is refused', async (status) => {
    t = await autoReupload();
    const s = await seed(t, { status, upload: status === 'published' ? { status: 'posted', remoteId: 'x' } : null });
    await expect(publishUpload(t.deps, { jobId: s.jobId, videoPath: s.videoPath, coverPath: null, logger: silent })).rejects.toBeInstanceOf(
      UploadRetryRefusedError,
    );
    expect(fake(t).findCalls).toHaveLength(0);
    expect((await t.deps.repo.jobs.get(s.jobId))?.status).toBe(status);
  });

  it('artifact missing and a re-upload needed -> needs_attention with an "artifact missing" alert, no publish', async () => {
    t = await autoReupload();
    const s = await seed(t, { upload: CLEARLY_MISSING });
    const alert = vi.spyOn(t.deps.notifier, 'alert');
    const r = await publishUpload(t.deps, { jobId: s.jobId, videoPath: null, coverPath: null, logger: silent });
    expect(r).toMatchObject({ outcome: 'needs_attention', via: 'failed' });
    expect(fake(t).findCalls).toEqual([s.jobId]);
    expect(fake(t).calls).toHaveLength(0);
    expect((await t.deps.repo.jobs.get(s.jobId))?.status).toBe('needs_attention');
    expect((await t.deps.repo.uploads.get(s.jobId, 'youtube'))?.status).toBe('interrupted');
    expect(alert.mock.calls.some(([e]) => e.message.includes('artifact missing'))).toBe(true);
  });

  it('artifact missing but the video is live -> published via found', async () => {
    t = await autoReupload();
    const s = await seed(t, { upload: CLEARLY_MISSING });
    fake(t).existing.set(s.jobId, LIVE);
    const r = await publishUpload(t.deps, { jobId: s.jobId, videoPath: null, coverPath: null, logger: silent });
    expect(r).toMatchObject({ outcome: 'published', via: 'found' });
    expect((await t.deps.repo.uploads.get(s.jobId, 'youtube'))?.status).toBe('posted');
  });

  it('artifact missing and no upload row yet -> needs_attention, no publish', async () => {
    t = await autoReupload();
    const s = await seed(t);
    const r = await publishUpload(t.deps, { jobId: s.jobId, videoPath: null, coverPath: null, logger: silent });
    expect(r.outcome).toBe('needs_attention');
    expect(fake(t).calls).toHaveLength(0);
  });

  it('D-03: a failed job with a definitively rejected row (attempts 1) is re-sent directly, without a lookup', async () => {
    t = await makeTestDeps();
    const s = await seed(t, { status: 'failed', upload: { status: 'failed', attempts: 1, lastError: 'rejected: invalidTitle' } });
    const r = await publishUpload(t.deps, { jobId: s.jobId, videoPath: s.videoPath, coverPath: null, logger: silent });
    expect(r).toMatchObject({ outcome: 'published', via: 'uploaded' });
    expect(fake(t).findCalls).toHaveLength(0);
    expect(fake(t).calls).toHaveLength(1);
    expect((await t.deps.repo.uploads.get(s.jobId, 'youtube'))?.attempts).toBe(2);
  });

  it('D-05: a failed row at the attempts cap is not re-sent -> needs_attention', async () => {
    t = await makeTestDeps();
    const s = await seed(t, { status: 'failed', upload: { status: 'failed', attempts: 2, lastError: 'rejected' } });
    const alert = vi.spyOn(t.deps.notifier, 'alert');
    const r = await publishUpload(t.deps, { jobId: s.jobId, videoPath: s.videoPath, coverPath: null, logger: silent });
    expect(r.outcome).toBe('needs_attention');
    expect(fake(t).calls).toHaveLength(0);
    expect((await t.deps.repo.uploads.get(s.jobId, 'youtube'))?.status).toBe('failed');
    expect(alert).toHaveBeenCalled();
  });

  it('the kill switch leaves a not-yet-attempted pending job untouched (blocked)', async () => {
    t = await makeTestDeps({ env: { ELI5_KILL_SWITCH: '1' } });
    const s = await seed(t);
    const r = await publishUpload(t.deps, { jobId: s.jobId, videoPath: s.videoPath, coverPath: null, logger: silent });
    expect(r).toMatchObject({ outcome: 'blocked_kill_switch', via: 'blocked' });
    expect(fake(t).calls).toHaveLength(0);
    expect((await t.deps.repo.jobs.get(s.jobId))?.status).toBe('upload_pending');
    expect((await t.deps.repo.topics.get(s.topicId))?.status).toBe('in_progress');
    expect(await t.deps.repo.uploads.get(s.jobId, 'youtube')).toBeNull();
  });
});

describe('D-16: listPendingUploads / collectPendingUploads (04-08)', () => {
  let t: TestDeps | undefined;
  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  it('lists recent upload_pending and rejected-below-cap jobs; moves stale upload_pending to needs_attention once', async () => {
    t = await makeTestDeps();
    const pending = await seed(t, { upload: CLEARLY_MISSING, createdAt: hoursAgo(2) });
    const rejected = await seed(t, { status: 'failed', upload: { status: 'failed', attempts: 1 }, createdAt: hoursAgo(3) });
    const capped = await seed(t, { status: 'failed', upload: { status: 'failed', attempts: 2 }, createdAt: hoursAgo(3) });
    const noArtifact = await seed(t, { status: 'failed', upload: { status: 'failed', attempts: 1 }, artifact: false });
    const noLog = await seed(t, { withLog: false });
    const published = await seed(t, { status: 'published', upload: { status: 'posted', remoteId: 'x' } });
    const stale = await seed(t, { upload: CLEARLY_MISSING, createdAt: hoursAgo(49) });
    const alert = vi.spyOn(t.deps.notifier, 'alert');

    const list = await collectPendingUploads(t.deps, new Date());
    const ids = list.map((p) => p.jobId);
    expect(ids).toEqual([rejected.jobId, pending.jobId]);
    expect(list[1]).toEqual({ jobId: pending.jobId, status: 'upload_pending', artifactRunId: '987654321', artifactName: `video-${pending.jobId}` });
    for (const gone of [capped, noArtifact, noLog, published, stale]) expect(ids).not.toContain(gone.jobId);

    expect((await t.deps.repo.jobs.get(stale.jobId))?.status).toBe('needs_attention');
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]![0]).toMatchObject({ level: 'error', jobId: stale.jobId });

    await collectPendingUploads(t.deps, new Date());
    expect(alert).toHaveBeenCalledTimes(1);
  });
});

describe('CLI: upload retry / upload pending argument checks (04-08)', () => {
  let t: TestDeps | undefined;
  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  it('a bad job id or a missing --video exits 64; upload pending on an empty DB prints []', async () => {
    t = await makeTestDeps();
    const dbUrl = `file:${path.join(t.tmp, 'cli.db')}`;
    const run = (args: string[]) =>
      spawnSync('node', ['--import', 'tsx', 'apps/pipeline/src/cli.ts', ...args], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: { PATH: process.env.PATH, HOME: process.env.HOME, ELI5_NO_DOTENV: '1', ELI5_CONFIG_FILE: 'config/default.yaml', DATABASE_URL: dbUrl },
      });
    expect(run(['upload', 'retry', '--job', 'bad', '--video', 'x']).status).toBe(64);
    expect(run(['upload', 'retry', '--job', 'j_20261214120000_abcdef', '--video', path.join(t.tmp, 'nope.mp4')]).status).toBe(64);
    expect(run(['upload', 'retry', '--video', path.join(t.tmp, 'nope.mp4')]).status).toBe(64);
    expect(run(['upload', 'pending', '--job', 'bad']).status).toBe(64);
    const ok = run(['upload', 'pending', '--json']);
    expect(ok.status).toBe(0);
    expect(JSON.parse(ok.stdout.trim().split('\n').at(-1)!)).toEqual([]);
  }, 60_000);
});
