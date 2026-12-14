import { rm, writeFile } from 'node:fs/promises';
import { createClient } from '@libsql/client';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfigSchema, YoutubePublisherConfigSchema, type AppConfig } from '@eli5/core';
import type { Deps } from '../src/container.js';
import { JobNotResumableError, MAX_AUTO_RESUMES, SimulatedCrash, runPipeline } from '../src/orchestrator/run.js';
import { canResumeUnder, runModeFor } from '../src/orchestrator/switches.js';
import { sha256File, sha256Json } from '../src/orchestrator/checkpoint.js';
import { QA_LOGIC_VERSION } from '../src/stages/qa.js';
import { makeTestDeps, type TestDeps } from './helpers/deps.js';

// Same media stand-ins as publish-gate.test.ts: this file is about job state, not pixels.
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
const REAL_YT = YoutubePublisherConfigSchema.parse({ provider: 'youtube' });

/**
 * A "publishing run": a real-provider publisher config with allowFakeContent, so the run mode is
 * publish_fake_content. The publisher object stays the fake adapter: nothing leaves the machine.
 */
function publishingDeps(t: TestDeps): Deps {
  const c = t.deps.config;
  return { ...t.deps, config: { ...c, publisher: { youtube: REAL_YT }, pipeline: { ...c.pipeline, allowFakeContent: true } } as AppConfig };
}

function allReal(over: Partial<AppConfig['pipeline']> = {}): AppConfig {
  const base = AppConfigSchema.parse({});
  return {
    ...base,
    topics: { ...base.topics, provider: 'seed-file' },
    llm: { ...base.llm, provider: 'anthropic' },
    tts: { ...base.tts, provider: 'edge' },
    music: { ...base.music, provider: 'library' },
    stock: { ...base.stock, provider: 'off' },
    publisher: { youtube: REAL_YT },
    pipeline: { ...base.pipeline, ...over },
  } as AppConfig;
}

let t: TestDeps | undefined;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  await t?.cleanup();
  t = undefined;
});

/** Run 1 crashes after render (job A created), runs 2 and 3 resume A and crash again: resumeAttempts 2. */
async function jobAtResumeCap(deps: Deps): Promise<{ jobId: string; topicId: string }> {
  await expect(runPipeline(deps, { crashAfter: 'render' })).rejects.toBeInstanceOf(SimulatedCrash);
  const a = (await deps.repo.jobs.findRunning())!;
  expect(a.status).toBe('rendered');
  for (let i = 1; i <= MAX_AUTO_RESUMES; i++) {
    await expect(runPipeline(deps, { crashAfter: 'render' })).rejects.toBeInstanceOf(SimulatedCrash);
    const again = (await deps.repo.jobs.get(a.id))!;
    expect(again.resumeAttempts).toBe(i);
    expect((await deps.repo.jobs.findRunning())?.id).toBe(a.id);
  }
  return { jobId: a.id, topicId: a.topicId! };
}

describe('switches: runModeFor / canResumeUnder (03-16)', () => {
  it('runModeFor: dry run, then fake publisher, then fake content, else publish', () => {
    const fakeAll = AppConfigSchema.parse({});
    expect(runModeFor(fakeAll, {}, false)).toBe('fake_publisher');
    expect(runModeFor(fakeAll, {}, true)).toBe('dry_run');
    expect(runModeFor(allReal(), {}, false)).toBe('publish');
    expect(runModeFor(allReal(), {}, true)).toBe('dry_run');
    expect(runModeFor(allReal(), { ELI5_DRY_RUN: '1' }, false)).toBe('dry_run');
    expect(runModeFor(allReal({ dryRun: true }), {}, false)).toBe('dry_run');
    const real = allReal();
    expect(runModeFor({ ...real, stock: { ...real.stock, provider: 'fake' } } as AppConfig, {}, false)).toBe('publish_fake_content');
  });

  it('WR-12 canResumeUnder: non-publishing runs resume anything; publishing runs only their own kind', () => {
    const modes = ['publish', 'publish_fake_content', 'dry_run', 'fake_publisher', null] as const;
    for (const m of modes) {
      expect(canResumeUnder(m, 'dry_run', false)).toBe(true);
      expect(canResumeUnder(m, 'fake_publisher', false)).toBe(true);
    }
    expect(canResumeUnder('publish', 'publish', false)).toBe(true);
    for (const m of ['publish_fake_content', 'dry_run', 'fake_publisher', null] as const) expect(canResumeUnder(m, 'publish', true)).toBe(false);
    expect(canResumeUnder('publish', 'publish_fake_content', false)).toBe(true);
    expect(canResumeUnder('publish_fake_content', 'publish_fake_content', true)).toBe(true);
    expect(canResumeUnder('publish_fake_content', 'publish_fake_content', false)).toBe(false);
    for (const m of ['dry_run', 'fake_publisher', null] as const) expect(canResumeUnder(m, 'publish_fake_content', true)).toBe(false);
  });
});

describe('CR-03 resume cap (03-16)', () => {
  it('the third automatic pick-up retires the job (failed, alert) and the same run publishes a fresh job', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { jobId } = await jobAtResumeCap(deps);
    const alert = vi.spyOn(deps.notifier, 'alert');
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');

    const summary = await runPipeline(deps, {});
    expect(summary.jobId).not.toBe(jobId);
    expect(summary.outcome).toBe('published');
    expect(publish.mock.calls.map((c) => c[0].jobId)).toEqual([summary.jobId]);

    const a = (await deps.repo.jobs.get(jobId))!;
    expect(a.status).toBe('failed');
    expect(a.error).toMatch(/resume cap/);
    const resumeAlerts = alert.mock.calls.map((c) => c[0]).filter((x) => x.stage === 'resume');
    expect(resumeAlerts).toHaveLength(1);
    expect(resumeAlerts[0]).toMatchObject({ level: 'error', jobId });
    expect(resumeAlerts[0]!.message).toMatch(/fresh job/);
  });

  it('a capped job whose upload row is "uploading" ends upload_pending (D-01), row interrupted, topic used, never published', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { jobId, topicId } = await jobAtResumeCap(deps);
    await deps.repo.uploads.set(jobId, 'youtube', { status: 'uploading', attempts: 1 });
    const alert = vi.spyOn(deps.notifier, 'alert');
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');

    const summary = await runPipeline(deps, {});
    expect(summary.jobId).not.toBe(jobId);
    expect(publish.mock.calls.every((c) => c[0].jobId !== jobId)).toBe(true);
    expect((await deps.repo.jobs.get(jobId))?.status).toBe('upload_pending');
    expect((await deps.repo.uploads.get(jobId, 'youtube'))?.status).toBe('interrupted');
    expect((await deps.repo.topics.get(topicId))?.status).toBe('used');
    const resumeAlert = alert.mock.calls.map((c) => c[0]).find((x) => x.stage === 'resume');
    expect(resumeAlert?.message).toMatch(/reconciles it with YouTube first/);
  });

  it('retirement hands the topic back under the park cap', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { topicId } = await jobAtResumeCap(deps);
    const markNew = vi.spyOn(deps.repo.topics, 'markNew');
    const markRejected = vi.spyOn(deps.repo.topics, 'markRejected');
    await runPipeline(deps, {});
    expect(markNew).toHaveBeenCalledWith(topicId);
    expect(markRejected).not.toHaveBeenCalledWith(topicId, expect.anything());
  });

  it('retirement parks a topic that has reached qa.maxQaFailuresPerTopic failures', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { topicId } = await jobAtResumeCap(deps);
    const cap = deps.config.qa.maxQaFailuresPerTopic;
    for (let i = 0; i < cap; i++) {
      const id = `j_earlier_${i}`;
      await deps.repo.jobs.create({ id, dir: path.join(t.tmp, 'runs', id), topicId });
      await deps.repo.jobs.setStatus(id, i % 2 === 0 ? 'failed' : 'qa_failed', 'earlier');
    }
    const markRejected = vi.spyOn(deps.repo.topics, 'markRejected');
    await runPipeline(deps, {});
    expect(markRejected).toHaveBeenCalledWith(topicId, 'failure_parked');
    expect((await deps.repo.topics.get(topicId))?.status).toBe('rejected');
  });

  it('an explicit --job resume is not capped and does not count', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    await expect(runPipeline(deps, { crashAfter: 'render' })).rejects.toBeInstanceOf(SimulatedCrash);
    const a = (await deps.repo.jobs.findRunning())!;
    for (let i = 0; i < 3; i++) await deps.repo.jobs.bumpResumeAttempts(a.id);

    const summary = await runPipeline(deps, { jobId: a.id });
    expect(summary.jobId).toBe(a.id);
    expect(summary.outcome).toBe('published');
    expect((await deps.repo.jobs.get(a.id))?.resumeAttempts).toBe(3);
  });
});

describe('CR-03 missing job dir (04-04)', () => {
  /** Run 1 crashes after `stage` (job dir on this machine), then the dir is removed: the job "came from" another runner. */
  async function strandedForeignJob(deps: Deps, stage: string): Promise<{ jobId: string; topicId: string; dir: string }> {
    await expect(runPipeline(deps, { crashAfter: stage })).rejects.toBeInstanceOf(SimulatedCrash);
    const j = (await deps.repo.jobs.findRunning())!;
    await rm(j.dir, { recursive: true, force: true });
    return { jobId: j.id, topicId: j.topicId!, dir: j.dir };
  }

  async function setArtifact(dbUrl: string, jobId: string, runId: string): Promise<void> {
    const c = createClient({ url: dbUrl });
    try {
      await c.execute({ sql: 'UPDATE jobs SET artifactRunId = ?, artifactName = ? WHERE id = ?', args: [runId, `video-${jobId}`, jobId] });
    } finally {
      c.close();
    }
  }

  it('a running job whose dir is missing is retired (not resumed) and a fresh job runs; its stages are never re-run', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { jobId, dir } = await strandedForeignJob(deps, 'stock');
    expect((await deps.repo.jobs.get(jobId))?.status).toBe('running');
    const stagesBefore = await Promise.all(['script.t1', 'tts.t1.v1'].map((s) => deps.repo.stages.get(jobId, s)));
    expect(stagesBefore.every((r) => r?.status === 'done')).toBe(true);
    const markRunning = vi.spyOn(deps.repo.stages, 'markRunning');
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');

    const summary = await runPipeline(deps, {});
    expect(summary.jobId).not.toBe(jobId);
    expect(summary.outcome).toBe('published');
    expect(publish.mock.calls.map((c) => c[0].jobId)).toEqual([summary.jobId]);
    // No stage of the retired job ran again (no LLM/TTS spend for it) and its dir was not recreated.
    expect(markRunning.mock.calls.every((c) => c[0] === summary.jobId)).toBe(true);
    expect(markRunning.mock.calls.length).toBeGreaterThan(0);
    const stagesAfter = await Promise.all(['script.t1', 'tts.t1.v1'].map((s) => deps.repo.stages.get(jobId, s)));
    expect(stagesAfter).toEqual(stagesBefore);
    await expect(import('node:fs/promises').then((fs) => fs.access(dir))).rejects.toThrow();

    const retired = (await deps.repo.jobs.get(jobId))!;
    expect(retired.status).toBe('failed');
    expect(retired.error).toMatch(/job dir missing/);
    expect(retired.resumeAttempts).toBe(0);
  });

  it('a rendered job with an interrupted youtube row and a missing dir ends upload_pending, topic used', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { jobId, topicId } = await strandedForeignJob(deps, 'render');
    await deps.repo.uploads.set(jobId, 'youtube', { status: 'interrupted', attempts: 1 });
    const alert = vi.spyOn(deps.notifier, 'alert');
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');

    const summary = await runPipeline(deps, {});
    expect(summary.jobId).not.toBe(jobId);
    expect(publish.mock.calls.every((c) => c[0].jobId !== jobId)).toBe(true);
    const j = (await deps.repo.jobs.get(jobId))!;
    expect(j.status).toBe('upload_pending');
    expect(j.error).toMatch(/job dir missing/);
    expect((await deps.repo.topics.get(topicId))?.status).toBe('used');
    const resumeAlert = alert.mock.calls.map((c) => c[0]).find((x) => x.stage === 'resume' && x.jobId === jobId);
    expect(resumeAlert?.message).toMatch(/reconcile/);
  });

  it('a rendered job with no upload row, a missing dir and a kept artifact ends upload_pending, topic used', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { jobId, topicId } = await strandedForeignJob(deps, 'render');
    await setArtifact(t.dbUrl, jobId, '987654321');
    const alert = vi.spyOn(deps.notifier, 'alert');

    const summary = await runPipeline(deps, {});
    expect(summary.jobId).not.toBe(jobId);
    expect((await deps.repo.jobs.get(jobId))?.status).toBe('upload_pending');
    expect((await deps.repo.topics.get(topicId))?.status).toBe('used');
    const resumeAlert = alert.mock.calls.map((c) => c[0]).find((x) => x.stage === 'resume' && x.jobId === jobId);
    expect(resumeAlert?.message).toMatch(new RegExp(`artifact video-${jobId}`));
    expect(resumeAlert?.message).toMatch(/upload retry/);
  });

  it('a rendered job with no upload row, a missing dir and no artifact ends failed with the topic handed back', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { jobId, topicId } = await strandedForeignJob(deps, 'render');
    const markNew = vi.spyOn(deps.repo.topics, 'markNew');

    const summary = await runPipeline(deps, {});
    expect(summary.jobId).not.toBe(jobId);
    const j = (await deps.repo.jobs.get(jobId))!;
    expect(j.status).toBe('failed');
    expect(j.error).toMatch(/job dir missing/);
    expect(markNew).toHaveBeenCalledWith(topicId);
  });

  it('--job of a job whose dir is missing is refused with JobNotResumableError naming upload retry, state unchanged', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const { jobId } = await strandedForeignJob(deps, 'render');
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');

    const err = await runPipeline(deps, { jobId }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(JobNotResumableError);
    expect((err as Error).message).toContain('upload retry');
    expect((err as Error).message).toContain(jobId);
    expect((await deps.repo.jobs.get(jobId))?.status).toBe('rendered');
    expect(publish).not.toHaveBeenCalled();
  });
});

describe('D-16 artifact location (04-06)', () => {
  it('on GitHub Actions the job row records the run id and artifact name once QA passes', async () => {
    t = await makeTestDeps({ env: { GITHUB_RUN_ID: '12345' } });
    const run = await runPipeline(t.deps, {});
    expect(run.outcome).toBe('published');
    const row = (await t.deps.repo.jobs.get(run.jobId))!;
    expect(row.artifactRunId).toBe('12345');
    expect(row.artifactName).toBe(`video-${run.jobId}`);
  });

  it('outside Actions (no GITHUB_RUN_ID) the artifact columns stay null', async () => {
    t = await makeTestDeps();
    const run = await runPipeline(t.deps, {});
    const row = (await t.deps.repo.jobs.get(run.jobId))!;
    expect(row.artifactRunId).toBeNull();
    expect(row.artifactName).toBeNull();
  });
});

describe('WR-12 run-mode guard (03-16)', () => {
  it('new jobs record the run mode that created them', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const fake = await runPipeline(deps, {});
    expect((await deps.repo.jobs.get(fake.jobId))?.runMode).toBe('fake_publisher');
    const dry = await runPipeline(deps, { dryRun: true });
    expect((await deps.repo.jobs.get(dry.jobId))?.runMode).toBe('dry_run');
  });

  it('a publishing run retires a dry-run job (failed, alert) and starts a fresh publish_fake_content job', async () => {
    t = await makeTestDeps();
    await expect(runPipeline(t.deps, { dryRun: true, crashAfter: 'render' })).rejects.toBeInstanceOf(SimulatedCrash);
    const d = (await t.deps.repo.jobs.findRunning())!;
    expect(d.runMode).toBe('dry_run');
    const alert = vi.spyOn(t.deps.notifier, 'alert');
    const publish = vi.spyOn(t.deps.publishers.youtube, 'publish');

    const summary = await runPipeline(publishingDeps(t), {});
    expect(summary.jobId).not.toBe(d.id);
    expect(summary.outcome).toBe('published');
    expect(publish.mock.calls.map((c) => c[0].jobId)).toEqual([summary.jobId]);
    const retired = (await t.deps.repo.jobs.get(d.id))!;
    expect(retired.status).toBe('failed');
    expect(retired.error).toMatch(/not resumable/);
    expect((await t.deps.repo.jobs.get(summary.jobId))?.runMode).toBe('publish_fake_content');
    expect(alert).toHaveBeenCalledWith(expect.objectContaining({ level: 'error', stage: 'resume', jobId: d.id }));
  });

  it('a publishing run retires a legacy (runMode null) rendered job the same way', async () => {
    t = await makeTestDeps();
    const id = 'j_legacy';
    await t.deps.repo.jobs.create({ id, dir: path.join(t.tmp, 'runs', id) });
    await t.deps.repo.jobs.setStatus(id, 'rendered');
    const alert = vi.spyOn(t.deps.notifier, 'alert');

    const summary = await runPipeline(publishingDeps(t), {});
    expect(summary.jobId).not.toBe(id);
    const legacy = (await t.deps.repo.jobs.get(id))!;
    expect(legacy.status).toBe('failed');
    expect(legacy.error).toMatch(/not resumable.*pre-0004/);
    expect(alert).toHaveBeenCalledWith(expect.objectContaining({ level: 'error', stage: 'resume', jobId: id }));
  });

  it('an explicit --job of a dry-run job under a publishing run is refused without changing state', async () => {
    t = await makeTestDeps();
    await expect(runPipeline(t.deps, { dryRun: true, crashAfter: 'render' })).rejects.toBeInstanceOf(SimulatedCrash);
    const d = (await t.deps.repo.jobs.findRunning())!;
    const publish = vi.spyOn(t.deps.publishers.youtube, 'publish');

    await expect(runPipeline(publishingDeps(t), { jobId: d.id })).rejects.toBeInstanceOf(JobNotResumableError);
    const after = (await t.deps.repo.jobs.get(d.id))!;
    expect(after.status).toBe('rendered');
    expect(after.runMode).toBe('dry_run');
    expect(after.resumeAttempts).toBe(0);
    expect(publish).not.toHaveBeenCalled();
  });

  it('a fake-publisher run still resumes a dry-run job', async () => {
    t = await makeTestDeps();
    await expect(runPipeline(t.deps, { dryRun: true, crashAfter: 'render' })).rejects.toBeInstanceOf(SimulatedCrash);
    const d = (await t.deps.repo.jobs.findRunning())!;
    const summary = await runPipeline(t.deps, {});
    expect(summary.jobId).toBe(d.id);
  });
});

describe('CR-03 post-render errors are terminal (03-16)', () => {
  const QUESTION = 'Why is the sky blue?';

  it('a QA gate that throws on every call ends the job failed in the same run, alerts, and the next run starts fresh', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const alert = vi.spyOn(deps.notifier, 'alert');
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');

    const summary = await runPipeline(deps, {
      qaTestHook: () => {
        throw new Error('ffprobe exploded');
      },
    });
    expect(summary.outcome).toBe('failed');
    const job = (await deps.repo.jobs.get(summary.jobId))!;
    expect(job.status).toBe('failed');
    expect(job.error).toMatch(/post-render/);
    expect(job.error).toMatch(/qa/);
    expect(job.error).toMatch(/ffprobe exploded/);
    expect(alert).toHaveBeenCalledWith(expect.objectContaining({ level: 'error', stage: 'qa', jobId: summary.jobId }));
    expect(await deps.repo.jobs.findRunning()).toBeNull();
    expect(publish).not.toHaveBeenCalled();

    const next = await runPipeline(deps, {});
    expect(next.jobId).not.toBe(summary.jobId);
    expect(next.outcome).toBe('published');
    expect(publish.mock.calls.map((c) => c[0].jobId)).toEqual([next.jobId]);
  });

  it('a mix error ends the job failed (stage mix) and hands the topic back; at the park cap the topic is parked', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const mixVideo = vi.mocked((await import('../src/stages/mix.js')).mixVideo);
    mixVideo.mockRejectedValueOnce(new Error('probe failed'));

    const first = await runPipeline(deps, { topicOverride: QUESTION });
    expect(first.outcome).toBe('failed');
    const job = (await deps.repo.jobs.get(first.jobId))!;
    expect(job.error).toMatch(/post-render error in mix: probe failed/);
    expect((await deps.repo.topics.get(job.topicId!))?.status).toBe('new');

    // qa.maxQaFailuresPerTopic (2) - 1 earlier failed job: the next failure parks the topic.
    expect(deps.config.qa.maxQaFailuresPerTopic).toBe(2);
    mixVideo.mockRejectedValueOnce(new Error('probe failed again'));
    const second = await runPipeline(deps, { topicOverride: QUESTION });
    expect(second.outcome).toBe('failed');
    const job2 = (await deps.repo.jobs.get(second.jobId))!;
    expect(job2.topicId).toBe(job.topicId);
    const topic = await deps.repo.topics.get(job.topicId!);
    expect(topic?.status).toBe('rejected');
  });

  it('the posted write failing after a publish (WR-14) ends upload_pending, row interrupted with the remote id, topic used, one publish only', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const uploads = deps.repo.uploads;
    const original = uploads.set.bind(uploads);
    const setSpy = vi.spyOn(uploads, 'set').mockImplementation(async (jobId, platform, patch) => {
      if (patch.status === 'posted' || patch.status === 'failed') throw new Error('db write failed');
      return original(jobId, platform, patch);
    });
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');
    const alert = vi.spyOn(deps.notifier, 'alert');

    const summary = await runPipeline(deps, {});
    expect(summary.outcome).toBe('upload_pending');
    expect(publish).toHaveBeenCalledTimes(1);
    const row = await deps.repo.uploads.get(summary.jobId, 'youtube');
    expect(row?.status).toBe('interrupted');
    expect(row?.remoteId).toBe('fake_' + summary.jobId);
    const job = (await deps.repo.jobs.get(summary.jobId))!;
    expect(job.status).toBe('upload_pending');
    expect((await deps.repo.topics.get(job.topicId!))?.status).toBe('used');
    const uploadAlert = alert.mock.calls.map((c) => c[0]).find((a) => a.level === 'warn' && a.stage === 'upload');
    expect(uploadAlert?.message).toMatch(/reconciles with YouTube first/);

    setSpy.mockRestore();
    const next = await runPipeline(deps, {});
    expect(next.jobId).not.toBe(summary.jobId);
    expect(publish.mock.calls.filter((c) => c[0].jobId === summary.jobId)).toHaveLength(1);
  });

  it('an error thrown after the upload row is posted settles the job as published and never re-posts', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    vi.spyOn(deps.repo.topics, 'markUsed').mockRejectedValueOnce(new Error('db blip'));
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');
    const alert = vi.spyOn(deps.notifier, 'alert');

    const summary = await runPipeline(deps, {});
    expect(summary.outcome).toBe('published');
    expect((await deps.repo.jobs.get(summary.jobId))?.status).toBe('published');
    expect(summary.uploads.map((u) => u.status)).toEqual(['posted']);
    expect(alert).toHaveBeenCalledWith(expect.objectContaining({ level: 'warn', stage: 'upload', jobId: summary.jobId }));

    const next = await runPipeline(deps, {});
    expect(next.jobId).not.toBe(summary.jobId);
    expect(publish.mock.calls.filter((c) => c[0].jobId === summary.jobId)).toHaveLength(1);
  });

  it('SimulatedCrash after mix still rejects and leaves the job rendered', async () => {
    t = await makeTestDeps();
    await expect(runPipeline(t.deps, { crashAfter: 'mix' })).rejects.toBeInstanceOf(SimulatedCrash);
    expect((await t.deps.repo.jobs.findRunning())?.status).toBe('rendered');
  });
});

describe('IN-08 QA logic version (03-16)', () => {
  it('the qa inputSha includes QA_LOGIC_VERSION', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const summary = await runPipeline(deps, {});
    const videoSha = await sha256File(summary.videoPath!);
    const row = await deps.repo.stages.get(summary.jobId, 'qa');
    expect(row?.inputSha).toBe(sha256Json({ video: videoSha, qa: deps.config.qa, logic: QA_LOGIC_VERSION }));
  });

  it('a QA pass cached without the logic version is re-checked on resume', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const runQa = vi.mocked((await import('../src/stages/qa.js')).runQa);
    await expect(runPipeline(deps, { crashAfter: 'qa' })).rejects.toBeInstanceOf(SimulatedCrash);
    const job = (await deps.repo.jobs.findRunning())!;
    const row = (await deps.repo.stages.get(job.id, 'qa'))!;
    const videoSha = await sha256File(path.join(job.dir, 'video.mp4'));
    // A pre-IN-08 row: same artifact, inputSha without `logic`.
    await deps.repo.stages.markDone(job.id, 'qa', {
      artifactPath: row.artifactPath!,
      sha256: row.sha256!,
      inputSha: sha256Json({ video: videoSha, qa: deps.config.qa }),
    });
    const before = runQa.mock.calls.length;

    const summary = await runPipeline(deps, {});
    expect(summary.jobId).toBe(job.id);
    expect(summary.outcome).toBe('published');
    expect(runQa.mock.calls.length).toBe(before + 1);
  });
});
