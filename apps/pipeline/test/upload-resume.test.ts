import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FakePublisher } from '../src/adapters/publish/fake.js';
import { EXIT_CODES } from '../src/exit-codes.js';
import { runPipeline, SimulatedCrash } from '../src/orchestrator/run.js';
import { uploadStage } from '../src/stages/upload.js';
import { makeTestDeps, silent, type TestDeps } from './helpers/deps.js';

// Same media stand-ins as publish-gate.test.ts: this file is about the upload state machine, not pixels.
vi.mock('../src/stages/render.js', () => ({
  renderVideo: vi.fn(async ({ jobDir }: { jobDir: string }) => {
    const videoPath = path.join(jobDir, 'video.voice.mp4');
    await writeFile(videoPath, 'not really an mp4');
    return { videoPath, bundleMs: 1, renderMs: 1 };
  }),
}));

vi.mock('../src/stages/mix.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/stages/mix.js')>();
  const { copyFile } = await import('node:fs/promises');
  const { sha256File } = await import('../src/orchestrator/checkpoint.js');
  return {
    ...actual,
    chooseTrack: vi.fn(async () => null),
    mixVideo: vi.fn(async (_deps: unknown, { jobDir, voiceVideoPath }: { jobDir: string; voiceVideoPath: string }) => {
      const videoPath = path.join(jobDir, 'video.mp4');
      await copyFile(voiceVideoPath, videoPath);
      return {
        videoPath,
        videoSha256: await sha256File(videoPath),
        trackId: null,
        attributionRequired: false,
        creditLine: null,
        gainDb: null,
        voiceLufs: null,
        integratedLufs: -14,
        truePeakDb: -1.5,
        passes: 1,
        mixMs: 1,
      };
    }),
  };
});

vi.mock('../src/stages/qa.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/stages/qa.js')>();
  return { ...actual, runQa: vi.fn(async () => ({ passed: true, checks: [], videoSha256: 'stand-in', qaMs: 0, grabsDir: null })) };
});

const ENV_KEYS = ['ELI5_KILL_SWITCH', 'ELI5_DRY_RUN', 'ELI5_ALLOW_FAKE_CONTENT'] as const;
const QUESTION = 'Why is the sky blue?';
const minsAgo = (m: number): string => new Date(Date.now() - m * 60_000).toISOString();
const LIVE = { remoteId: 'yt_live', url: 'https://youtu.be/yt_live', privacyReported: 'private', publishAt: null };

function setEnv(t: TestDeps, name: string, value: string): void {
  (t.deps.env as Record<string, string | undefined>)[name] = value;
}

const fake = (t: TestDeps): FakePublisher => t.deps.publishers.youtube as FakePublisher;

/**
 * A run that crashed after QA (job 'rendered', no upload row), then the exact row step (d) of uploadStage
 * leaves behind when the process is killed inside publisher.publish (attempt started `startedMinsAgo` ago).
 */
async function crashMidPublish(t: TestDeps, startedMinsAgo = 5): Promise<{ jobId: string; topicId: string }> {
  await expect(runPipeline(t.deps, { topicOverride: QUESTION, crashAfter: 'qa' })).rejects.toBeInstanceOf(SimulatedCrash);
  const job = await t.deps.repo.jobs.findRunning();
  expect(job?.status).toBe('rendered');
  await t.deps.repo.uploads.set(job!.id, 'youtube', { status: 'uploading', attempts: 1, attemptStartedAt: minsAgo(startedMinsAgo) });
  return { jobId: job!.id, topicId: job!.topicId! };
}

/** Make the job's interrupted attempt "clearly missing" by D-04: started 45 min ago, first miss 15 min ago. */
async function ageToClearlyMissing(t: TestDeps, jobId: string, attempts = 1): Promise<void> {
  await t.deps.repo.uploads.set(jobId, 'youtube', {
    status: 'interrupted',
    attempts,
    attemptStartedAt: minsAgo(45),
    reconcileFirstMissingAt: minsAgo(15),
  });
}

describe('D-01: an interrupted publish is reconciled with the platform before anything else (04-01)', () => {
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

  it('1: automatic resume of an "uploading" job 5 min old -> upload_pending, looked up, no publish, topic used', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { jobId, topicId } = await crashMidPublish(t, 5);
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');

    const summary = await runPipeline(deps, {});
    expect(summary.outcome).toBe('upload_pending');
    expect(summary.jobId).toBe(jobId);
    expect(publish).toHaveBeenCalledTimes(0);
    expect(fake(t).findCalls).toEqual([jobId]);

    const row = await deps.repo.uploads.get(jobId, 'youtube');
    expect(row?.status).toBe('interrupted');
    expect(row?.attempts).toBe(1);
    expect(row?.reconcileCheckedAt).not.toBeNull();
    expect(summary.uploads.map((u) => u.status)).toEqual(['interrupted']);

    expect((await deps.repo.jobs.get(jobId))?.status).toBe('upload_pending');
    expect((await deps.repo.topics.get(topicId))?.status).toBe('used');
    expect(EXIT_CODES['upload_pending']).toBe(5);
  });

  it('2: same, but the video is on the channel -> published with the found remote id, no publish call', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { jobId } = await crashMidPublish(t, 5);
    fake(t).existing.set(jobId, LIVE);
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');

    const summary = await runPipeline(deps, {});
    expect(summary.outcome).toBe('published');
    expect(summary.uploads[0]?.remoteId).toBe('yt_live');
    expect(publish).toHaveBeenCalledTimes(0);
    expect((await deps.repo.jobs.get(jobId))?.status).toBe('published');
  });

  it('3: --job resume of an upload_pending job that is clearly missing (autoReupload on) re-uploads exactly once', async () => {
    t = await makeTestDeps({ config: (c) => void (c.reconcile.autoReupload = true) });
    const { deps } = t;
    const { jobId } = await crashMidPublish(t, 5);
    expect((await runPipeline(deps, {})).outcome).toBe('upload_pending');
    await ageToClearlyMissing(t, jobId);
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');

    const again = await runPipeline(deps, { jobId });
    expect(again.jobId).toBe(jobId);
    expect(again.outcome).toBe('published');
    expect(publish).toHaveBeenCalledTimes(1);
    const row = await deps.repo.uploads.get(jobId, 'youtube');
    expect(row?.status).toBe('posted');
    expect(row?.attempts).toBe(2);
    expect((await deps.repo.jobs.get(jobId))?.status).toBe('published');
  });

  it('4: a dry run resuming it records a found video as posted but never re-uploads a missing one', async () => {
    t = await makeTestDeps({ config: (c) => void (c.reconcile.autoReupload = true) });
    const { deps } = t;
    const { jobId, topicId } = await crashMidPublish(t, 5);
    await ageToClearlyMissing(t, jobId);
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');

    const missing = await runPipeline(deps, { dryRun: true });
    expect(missing.jobId).toBe(jobId);
    expect(missing.outcome).toBe('upload_pending');
    expect(publish).toHaveBeenCalledTimes(0);
    expect((await deps.repo.uploads.get(jobId, 'youtube'))?.status).toBe('interrupted');
    expect((await deps.repo.topics.get(topicId))?.status).toBe('used');

    fake(t).existing.set(jobId, LIVE);
    const found = await runPipeline(deps, { jobId, dryRun: true });
    expect(found.outcome).toBe('published');
    expect(publish).toHaveBeenCalledTimes(0);
    expect((await deps.repo.uploads.get(jobId, 'youtube'))?.remoteId).toBe('yt_live');
  });

  it('5: kill switch on: a missing video is never re-uploaded, a found one is recorded posted (read-only)', async () => {
    t = await makeTestDeps({ config: (c) => void (c.reconcile.autoReupload = true) });
    const { deps } = t;
    const { jobId, topicId } = await crashMidPublish(t, 5);
    await ageToClearlyMissing(t, jobId);
    setEnv(t, 'ELI5_KILL_SWITCH', '1');
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');

    const missing = await runPipeline(deps, {});
    expect(missing.jobId).toBe(jobId);
    expect(missing.outcome).toBe('upload_pending');
    expect(publish).toHaveBeenCalledTimes(0);
    expect((await deps.repo.uploads.get(jobId, 'youtube'))?.status).toBe('interrupted');
    expect((await deps.repo.topics.get(topicId))?.status).toBe('used');

    fake(t).existing.set(jobId, LIVE);
    const found = await runPipeline(deps, { jobId });
    expect(found.outcome).toBe('published');
    expect(publish).toHaveBeenCalledTimes(0);
    // Kill switch: recording the found video is read-only; no thumbnail write to the platform.
    expect(fake(t).thumbnailCalls).toHaveLength(0);
  });

  it('6: attempts already 2 and clearly missing -> needs_attention (exit 4), no publish, error alert', async () => {
    t = await makeTestDeps({ config: (c) => void (c.reconcile.autoReupload = true) });
    const { deps } = t;
    const { jobId } = await crashMidPublish(t, 5);
    await ageToClearlyMissing(t, jobId, 2);
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');
    const alert = vi.spyOn(deps.notifier, 'alert');

    const summary = await runPipeline(deps, {});
    expect(summary.outcome).toBe('needs_attention');
    expect(EXIT_CODES[summary.outcome]).toBe(4);
    expect(publish).toHaveBeenCalledTimes(0);
    expect((await deps.repo.jobs.get(jobId))?.status).toBe('needs_attention');
    const errors = alert.mock.calls.map((c) => c[0]).filter((a) => a.level === 'error' && a.stage === 'upload');
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain(jobId);
  });

  it('7: the run after an upload_pending job starts a fresh job and never re-publishes the pending one', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { jobId } = await crashMidPublish(t, 5);
    expect((await runPipeline(deps, {})).outcome).toBe('upload_pending');

    const publish = vi.spyOn(deps.publishers.youtube, 'publish');
    const next = await runPipeline(deps, {});
    expect(next.jobId).not.toBe(jobId);
    expect(next.outcome).toBe('published');
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0]![0].jobId).toBe(next.jobId);
    expect((await deps.repo.jobs.get(jobId))?.status).toBe('upload_pending');
  });

  it('8: autoReupload off (the default): a clearly-missing upload ends needs_attention, nothing re-posted', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    expect(deps.config.reconcile.autoReupload).toBe(false);
    const jobId = 'job-reconcile-off';
    await deps.repo.jobs.create({ id: jobId, dir: path.join(t.tmp, 'runs', jobId) });
    await ageToClearlyMissing(t, jobId);
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');

    await expect(
      uploadStage(
        deps,
        { id: jobId },
        { videoPath: path.join(t.tmp, 'video.mp4') },
        { title: 'Why is the sky blue? #Shorts', description: 'd', tags: [] },
        { logger: silent },
      ),
    ).rejects.toThrow(/auto re-upload disabled/);
    expect(publish).toHaveBeenCalledTimes(0);
    expect((await deps.repo.uploads.get(jobId, 'youtube'))?.status).toBe('interrupted');
  });
});
