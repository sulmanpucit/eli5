import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXIT_CODES } from '../src/exit-codes.js';
import { runPipeline } from '../src/orchestrator/run.js';
import { AppConfigSchema, PublishError, YoutubePublisherConfigSchema, type AppConfig } from '@eli5/core';
import { ConfigError } from '../src/config.js';
import { assertNoFakeContentForPublish, fakeContentProviders, isDryRun, isKillSwitchOn } from '../src/orchestrator/switches.js';
import { buildMetadata } from '../src/stages/metadata.js';
import { makeTestDeps, silent, type TestDeps } from './helpers/deps.js';
import { skyBlue } from './helpers/scripts.js';

// The publish gate is about state and switches, not pixels: render.test.ts and e2e cover rendering.
vi.mock('../src/stages/render.js', () => ({
  renderVideo: vi.fn(async ({ jobDir }: { jobDir: string }) => {
    const videoPath = path.join(jobDir, 'video.voice.mp4');
    await writeFile(videoPath, 'not really an mp4');
    return { videoPath, bundleMs: 1, renderMs: 1 };
  }),
}));

// No real media here: the mix copies the voice-only stand-in to video.mp4 with no track (mix.test.ts covers audio).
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

// VID-06: the QA gate needs real media; these stand-ins pass it (qa-stage.test.ts and e2e cover QA).
vi.mock('../src/stages/qa.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/stages/qa.js')>();
  return { ...actual, runQa: vi.fn(async () => ({ passed: true, checks: [], videoSha256: 'stand-in', qaMs: 0, grabsDir: null })) };
});

const ENV_KEYS = ['ELI5_KILL_SWITCH', 'ELI5_DRY_RUN', 'ELI5_ALLOW_FAKE_CONTENT'] as const;

/** WR-08: both publish gates read the container's injected env; tests flip switches there. */
function setEnv(t: TestDeps, name: string, value: string): void {
  (t.deps.env as Record<string, string | undefined>)[name] = value;
}

describe('publish gate (FND-06)', () => {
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

  it('1: dry-run renders but never publishes (skipped_dry_run, dry_run_complete)', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');
    const summary = await runPipeline(deps, { dryRun: true });
    expect(summary.outcome).toBe('dry_run_complete');
    expect(publish).toHaveBeenCalledTimes(0);
    expect((await deps.repo.uploads.get(summary.jobId, 'youtube'))?.status).toBe('skipped_dry_run');
    expect((await deps.repo.jobs.get(summary.jobId))?.status).toBe('dry_run_complete');
    expect(summary.uploads).toEqual([
      { platform: 'youtube', status: 'skipped_dry_run', remoteId: null, url: null, privacyReported: null },
    ]);
    // WR-03: a dry run does not consume the seed.
    const topicId = (await deps.repo.jobs.get(summary.jobId))?.topicId;
    expect((await deps.repo.topics.get(topicId!))?.status).toBe('new');
    expect((await deps.topics.next({})).id).toBe(topicId);
  });

  it('1b: ELI5_DRY_RUN=1 in config env and pipeline.dryRun both enable dry-run', async () => {
    t = await makeTestDeps({ env: { ELI5_DRY_RUN: '1' } });
    expect(t.deps.config.pipeline.dryRun).toBe(true);
    const summary = await runPipeline(t.deps, {});
    expect(summary.outcome).toBe('dry_run_complete');
  });

  it('2: ELI5_KILL_SWITCH=1 at start: renders, never publishes, warns', async () => {
    t = await makeTestDeps({ env: { ELI5_KILL_SWITCH: '1' } });
    const { deps } = t;
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');
    const alert = vi.spyOn(deps.notifier, 'alert');
    const summary = await runPipeline(deps, {});
    expect(summary.outcome).toBe('blocked_kill_switch');
    expect(summary.videoPath).toBeTruthy();
    expect(publish).toHaveBeenCalledTimes(0);
    expect((await deps.repo.uploads.get(summary.jobId, 'youtube'))?.status).toBe('blocked_kill_switch');
    expect((await deps.repo.jobs.get(summary.jobId))?.status).toBe('blocked_kill_switch');
    expect(alert).toHaveBeenCalledWith(expect.objectContaining({ level: 'warn', stage: 'upload' }));
    // WR-03: a kill-switch block does not consume the seed.
    const topicId = (await deps.repo.jobs.get(summary.jobId))?.topicId;
    expect((await deps.repo.topics.get(topicId!))?.status).toBe('new');
  });

  it('3: kill switch flipped between render and upload still blocks the publish', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');
    const summary = await runPipeline(deps, {
      beforeUpload: () => setEnv(t!, 'ELI5_KILL_SWITCH', '1'),
    });
    expect(summary.outcome).toBe('blocked_kill_switch');
    expect(publish).toHaveBeenCalledTimes(0);
    expect((await deps.repo.uploads.get(summary.jobId, 'youtube'))?.status).toBe('blocked_kill_switch');
  });

  it('4: an unparseable kill switch value fails closed', async () => {
    t = await makeTestDeps();
    const cfg = t.deps.config;
    for (const v of ['maybe', 'yes', 'off', 'TRUE', '2']) expect(isKillSwitchOn(cfg, { ELI5_KILL_SWITCH: v })).toBe(true);
    for (const v of [undefined, '', '0', 'false']) expect(isKillSwitchOn(cfg, { ELI5_KILL_SWITCH: v })).toBe(false);
    expect(isKillSwitchOn({ ...cfg, publishing: { ...cfg.publishing, enabled: false } }, {})).toBe(true);
    expect(isDryRun(cfg, {}, false)).toBe(false);
    expect(isDryRun(cfg, {}, true)).toBe(true);
    expect(isDryRun(cfg, { ELI5_DRY_RUN: 'true' })).toBe(true);

    setEnv(t, 'ELI5_KILL_SWITCH', 'maybe');
    const publish = vi.spyOn(t.deps.publishers.youtube, 'publish');
    const summary = await runPipeline(t.deps, {});
    expect(summary.outcome).toBe('blocked_kill_switch');
    expect(publish).toHaveBeenCalledTimes(0);
  });

  it('WR-08: the kill switch reads the injected env, not the global process.env', async () => {
    process.env.ELI5_KILL_SWITCH = '1';
    t = await makeTestDeps();
    const publish = vi.spyOn(t.deps.publishers.youtube, 'publish');
    const summary = await runPipeline(t.deps, {});
    expect(summary.outcome).toBe('published');
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('5: normal path writes uploading before publish and posted + remoteId right after', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const yt = deps.publishers.youtube;
    const original = yt.publish.bind(yt);
    const seen: unknown[] = [];
    const topicStatusAtPublish: unknown[] = [];
    vi.spyOn(yt, 'publish').mockImplementation(async (input) => {
      seen.push(await deps.repo.uploads.get(input.jobId, 'youtube'));
      const topicId = (await deps.repo.jobs.get(input.jobId))?.topicId;
      topicStatusAtPublish.push((await deps.repo.topics.get(topicId!))?.status);
      return original(input);
    });

    const summary = await runPipeline(deps, {});
    expect(summary.outcome).toBe('published');
    expect(seen).toEqual([expect.objectContaining({ status: 'uploading', attempts: 1 })]);
    expect(topicStatusAtPublish).toEqual(['in_progress']);
    const row = await deps.repo.uploads.get(summary.jobId, 'youtube');
    expect(row).toMatchObject({
      status: 'posted',
      remoteId: `fake_${summary.jobId}`,
      url: `https://example.invalid/${summary.jobId}`,
      privacyReported: 'private',
      madeForKidsReported: false,
      attempts: 1,
    });
    expect((await deps.repo.jobs.get(summary.jobId))?.status).toBe('published');
    // WR-03: only a posted upload marks the topic used, and it is no longer offered.
    const topicId = (await deps.repo.jobs.get(summary.jobId))?.topicId;
    expect((await deps.repo.topics.get(topicId!))?.status).toBe('used');
    expect((await deps.topics.next({})).id).not.toBe(topicId);
    expect(summary.uploads[0]).toMatchObject({ platform: 'youtube', status: 'posted', remoteId: `fake_${summary.jobId}` });
  });

  it('6: re-running a job whose upload is already posted never re-publishes', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const publish = vi.spyOn(deps.publishers.youtube, 'publish');
    const first = await runPipeline(deps, {});
    expect(first.outcome).toBe('published');
    expect(publish).toHaveBeenCalledTimes(1);

    const again = await runPipeline(deps, { jobId: first.jobId });
    expect(again.jobId).toBe(first.jobId);
    expect(again.outcome).toBe('published');
    expect(publish).toHaveBeenCalledTimes(1);
    expect((await deps.repo.uploads.get(first.jobId, 'youtube'))?.attempts).toBe(1);
  });

  it('7: a definitive publish refusal (PublishError rejected) marks the upload failed (message only) and the job failed, exit 1', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const err = Object.assign(new PublishError('rejected', 'quota exceeded'), { request: { headers: { authorization: 'Bearer x' } } });
    vi.spyOn(deps.publishers.youtube, 'publish').mockRejectedValue(err);
    const alert = vi.spyOn(deps.notifier, 'alert');

    const summary = await runPipeline(deps, {});
    expect(summary.outcome).toBe('failed');
    expect(EXIT_CODES[summary.outcome]).toBe(1);
    const row = await deps.repo.uploads.get(summary.jobId, 'youtube');
    expect(row).toMatchObject({ status: 'failed', lastError: 'quota exceeded', attempts: 1 });
    expect((await deps.repo.jobs.get(summary.jobId))?.status).toBe('failed');
    // Unchanged until CR-01 (Phase 2): a failed upload still consumes the topic.
    const topicId = (await deps.repo.jobs.get(summary.jobId))?.topicId;
    expect((await deps.repo.topics.get(topicId!))?.status).toBe('used');
    expect(alert).toHaveBeenCalledWith(expect.objectContaining({ level: 'error', stage: 'upload' }));
  });

  it('7b: an ambiguous publish error (D-03 / WR-14) leaves the upload interrupted and the job upload_pending, exit 5', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const err = Object.assign(new Error('socket hang up'), { request: { headers: { authorization: 'Bearer x' } } });
    vi.spyOn(deps.publishers.youtube, 'publish').mockRejectedValue(err);

    const summary = await runPipeline(deps, {});
    expect(summary.outcome).toBe('upload_pending');
    expect(EXIT_CODES[summary.outcome]).toBe(5);
    const row = await deps.repo.uploads.get(summary.jobId, 'youtube');
    expect(row).toMatchObject({ status: 'interrupted', attempts: 1 });
    expect(row?.lastError).toContain('socket hang up');
    expect(row?.lastError).not.toContain('Bearer');
    expect(row?.attemptStartedAt).not.toBeNull();
    expect((await deps.repo.jobs.get(summary.jobId))?.status).toBe('upload_pending');
    const topicId = (await deps.repo.jobs.get(summary.jobId))?.topicId;
    expect((await deps.repo.topics.get(topicId!))?.status).toBe('used');
  });
});

describe('buildMetadata', () => {
  it('uses the question as title, strips < and >, and adds #Shorts', () => {
    const script = { ...skyBlue(), summary: 'Light > dark <b>always</b>.' };
    const md = buildMetadata(script, { question: 'Why <is> the sky blue?' + 'x'.repeat(200), category: 'science-nature' }, null);
    expect(md.title.length).toBeLessThanOrEqual(100);
    expect(md.title).not.toMatch(/[<>]/);
    expect(md.description).not.toMatch(/[<>]/);
    expect(md.description).toContain('#Shorts #ELI5');
    expect(md.description.startsWith('Light dark balways/b.')).toBe(true);
    expect(md.tags).toEqual(['eli5', 'explained', 'science-nature']);
  });
});

describe('WR-05: no fake content on a real publish', () => {
  const REAL_YT = YoutubePublisherConfigSchema.parse({ provider: 'youtube' });
  /** All content real except stock (fake), publisher real. */
  const realButFakeStock = (over: Partial<AppConfig['pipeline']> = {}): AppConfig => {
    const base = AppConfigSchema.parse({});
    return {
      ...base,
      topics: { ...base.topics, provider: 'seed-file' },
      llm: { ...base.llm, provider: 'anthropic' },
      tts: { ...base.tts, provider: 'edge' },
      music: { ...base.music, provider: 'library' },
      stock: { ...base.stock, provider: 'fake' },
      publisher: { youtube: REAL_YT },
      pipeline: { ...base.pipeline, ...over },
    } as AppConfig;
  };
  const warnSpy = () => vi.spyOn(silent, 'warn');

  let t: TestDeps | undefined;
  afterEach(async () => {
    vi.restoreAllMocks();
    await t?.cleanup();
    t = undefined;
  });

  it('fakeContentProviders lists fake content providers in fixed order', () => {
    expect(fakeContentProviders(AppConfigSchema.parse({}))).toEqual(['topics', 'llm', 'tts', 'music', 'stock']);
    const cfg = realButFakeStock();
    expect(fakeContentProviders(cfg)).toEqual(['stock']);
    expect(fakeContentProviders({ ...cfg, stock: { ...cfg.stock, provider: 'off' } })).toEqual([]);
  });

  it('a fake publisher never trips the guard, whatever the content providers are', () => {
    expect(() => assertNoFakeContentForPublish(AppConfigSchema.parse({}), {}, false, silent)).not.toThrow();
  });

  it('a real publisher with fake stock (not dry-run) throws ConfigError naming stock and the fixes', () => {
    const f = () => assertNoFakeContentForPublish(realButFakeStock(), {}, false, silent);
    expect(f).toThrow(ConfigError);
    expect(f).toThrow(/stock/);
    expect(f).toThrow(/allowFakeContent/);
    expect(f).toThrow(/stock\.provider off/);
  });

  it('dry-run (config, flag or ELI5_DRY_RUN=1) lifts the guard', () => {
    expect(() => assertNoFakeContentForPublish(realButFakeStock({ dryRun: true }), {}, false, silent)).not.toThrow();
    expect(() => assertNoFakeContentForPublish(realButFakeStock(), {}, true, silent)).not.toThrow();
    expect(() => assertNoFakeContentForPublish(realButFakeStock(), { ELI5_DRY_RUN: '1' }, false, silent)).not.toThrow();
  });

  it('pipeline.allowFakeContent lifts the guard and warns once with the fake provider list', () => {
    const warn = warnSpy();
    expect(() => assertNoFakeContentForPublish(realButFakeStock({ allowFakeContent: true }), {}, false, silent)).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toEqual({ fakeProviders: ['stock'] });
  });

  it('ELI5_ALLOW_FAKE_CONTENT=1 sets pipeline.allowFakeContent', async () => {
    t = await makeTestDeps({ env: { ELI5_ALLOW_FAKE_CONTENT: '1' } });
    expect(t.deps.config.pipeline.allowFakeContent).toBe(true);
  });

  it('runPipeline with a real publisher and fake content rejects before any job is created', async () => {
    t = await makeTestDeps();
    const publish = vi.spyOn(t.deps.publishers.youtube, 'publish');
    const deps = { ...t.deps, config: { ...t.deps.config, publisher: { youtube: REAL_YT } } };
    await expect(runPipeline(deps, {})).rejects.toBeInstanceOf(ConfigError);
    expect(publish).not.toHaveBeenCalled();
    expect(await t.deps.repo.jobs.findRunning()).toBeNull();
  });
});
