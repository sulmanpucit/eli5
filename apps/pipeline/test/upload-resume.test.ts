import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

function setEnv(t: TestDeps, name: string, value: string): void {
  (t.deps.env as Record<string, string | undefined>)[name] = value;
}

/**
 * A run that crashed after QA (job 'rendered', no upload row), then the exact row step (d) of uploadStage
 * leaves behind when the process is killed inside publisher.publish.
 */
async function crashMidPublish(t: TestDeps): Promise<{ jobId: string; topicId: string }> {
  await expect(runPipeline(t.deps, { topicOverride: QUESTION, crashAfter: 'qa' })).rejects.toBeInstanceOf(SimulatedCrash);
  const job = await t.deps.repo.jobs.findRunning();
  expect(job?.status).toBe('rendered');
  await t.deps.repo.uploads.set(job!.id, 'youtube', { status: 'uploading', attempts: 1 });
  return { jobId: job!.id, topicId: job!.topicId! };
}

describe('CR-02: an interrupted publish is never re-posted (03-15)', () => {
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

  it('1: automatic resume of an "uploading" job never publishes; job needs_attention, topic used, error alert', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { jobId, topicId } = await crashMidPublish(t);
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');
    const alert = vi.spyOn(deps.notifier, 'alert');

    const summary = await runPipeline(deps, {});
    expect(summary.outcome).toBe('needs_attention');
    expect(summary.jobId).toBe(jobId);
    expect(publish).toHaveBeenCalledTimes(0);

    const row = await deps.repo.uploads.get(jobId, 'youtube');
    expect(row?.status).toBe('interrupted');
    expect(row?.lastError).toMatch(/outcome unknown/);
    expect(row?.attempts).toBe(1);
    expect(summary.uploads.map((u) => u.status)).toEqual(['interrupted']);

    const job = await deps.repo.jobs.get(jobId);
    expect(job?.status).toBe('needs_attention');
    expect(job?.error).toMatch(/outcome unknown/);
    expect((await deps.repo.topics.get(topicId))?.status).toBe('used');

    const errorAlerts = alert.mock.calls.map((c) => c[0]).filter((a) => a.level === 'error' && a.stage === 'upload');
    expect(errorAlerts).toHaveLength(1);
    expect(errorAlerts[0]!.jobId).toBe(jobId);
    expect(errorAlerts[0]!.message).toMatch(/check the channel/i);
    expect(errorAlerts[0]!.message).toContain(jobId);
    expect(EXIT_CODES['needs_attention']).toBe(4);
  });

  it('2: the run after a needs_attention job starts a fresh job and publishes only that one', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { jobId } = await crashMidPublish(t);
    expect((await runPipeline(deps, {})).outcome).toBe('needs_attention');

    const publish = vi.spyOn(deps.publishers.youtube, 'publish');
    const next = await runPipeline(deps, {});
    expect(next.jobId).not.toBe(jobId);
    expect(next.outcome).toBe('published');
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0]![0].jobId).toBe(next.jobId);
    expect((await deps.repo.jobs.get(jobId))?.status).toBe('needs_attention');
    expect((await deps.repo.uploads.get(jobId, 'youtube'))?.status).toBe('interrupted');
  });

  it('3: an explicit --job resume of the needs_attention job still never publishes', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { jobId } = await crashMidPublish(t);
    expect((await runPipeline(deps, {})).outcome).toBe('needs_attention');

    const publish = vi.spyOn(deps.publishers.youtube, 'publish');
    const again = await runPipeline(deps, { jobId });
    expect(again.outcome).toBe('needs_attention');
    expect(again.jobId).toBe(jobId);
    expect(publish).toHaveBeenCalledTimes(0);
    expect((await deps.repo.jobs.get(jobId))?.status).toBe('needs_attention');
    expect((await deps.repo.uploads.get(jobId, 'youtube'))?.status).toBe('interrupted');
  });

  it('4: a dry run resuming it keeps the "interrupted" evidence and does not hand the topic back', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { jobId, topicId } = await crashMidPublish(t);
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');

    const summary = await runPipeline(deps, { dryRun: true });
    expect(summary.jobId).toBe(jobId);
    expect(summary.outcome).toBe('needs_attention');
    expect(publish).toHaveBeenCalledTimes(0);
    expect((await deps.repo.uploads.get(jobId, 'youtube'))?.status).toBe('interrupted');
    expect((await deps.repo.topics.get(topicId))?.status).toBe('used');
  });

  it('5: a kill-switch run resuming it ends needs_attention, row interrupted, no publish', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { jobId, topicId } = await crashMidPublish(t);
    setEnv(t, 'ELI5_KILL_SWITCH', '1');
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');

    const summary = await runPipeline(deps, {});
    expect(summary.jobId).toBe(jobId);
    expect(summary.outcome).toBe('needs_attention');
    expect(publish).toHaveBeenCalledTimes(0);
    expect((await deps.repo.uploads.get(jobId, 'youtube'))?.status).toBe('interrupted');
    expect((await deps.repo.topics.get(topicId))?.status).toBe('used');
  });

  it('6: uploadStage on an existing "interrupted" row returns it without publishing and keeps attempts', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const jobId = 'job-cr02-unit';
    await deps.repo.jobs.create({ id: jobId, dir: path.join(t.tmp, 'runs', jobId) });
    await deps.repo.uploads.set(jobId, 'youtube', { status: 'interrupted', attempts: 3, lastError: 'earlier' });
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');

    const row = await uploadStage(
      deps,
      { id: jobId },
      { videoPath: path.join(t.tmp, 'video.mp4') },
      { title: 'Why is the sky blue? #Shorts', description: 'd', tags: [] } as never,
      { logger: silent },
    );
    expect(row.status).toBe('interrupted');
    expect(row.attempts).toBe(3);
    expect(publish).toHaveBeenCalledTimes(0);
  });
});
