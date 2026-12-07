import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TtsError, type AppConfig, type TtsProvider, type WriteScriptInput } from '@eli5/core';
import type { JobCtx } from '../src/orchestrator/checkpoint.js';
import { runPipeline } from '../src/orchestrator/run.js';
import { runTopicLoop } from '../src/orchestrator/topic-loop.js';
import { makeTestDeps, silent, type TestDeps } from './helpers/deps.js';

// Duration and voice failures are about state, not pixels.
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

function fakeTts(patch: Record<string, number>): (cfg: AppConfig) => void {
  return (cfg) => {
    if (cfg.tts.provider !== 'fake') throw new Error('expected the fake tts provider');
    Object.assign(cfg.tts, patch);
  };
}

describe('duration loop (AUD-03, D-08) and voice failures (D-03)', () => {
  let t: TestDeps | undefined;
  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  async function setup(config?: (cfg: AppConfig) => void): Promise<{ ctx: JobCtx; order: string[] }> {
    t = await makeTestDeps({ config });
    const dir = path.join(t.tmp, 'job');
    await t.deps.repo.jobs.create({ id: 'j_dur', dir });
    const order: string[] = [];
    const orig = t.deps.repo.stages.markRunning.bind(t.deps.repo.stages);
    vi.spyOn(t.deps.repo.stages, 'markRunning').mockImplementation(async (jobId, stage, m) => {
      order.push(stage);
      return orig(jobId, stage, m);
    });
    return { ctx: { jobId: 'j_dur', dir, repo: t.deps.repo, logger: silent }, order };
  }

  it('a first take inside the window passes; narration.wav is the sped-up take and captions are scaled', async () => {
    const { ctx } = await setup();
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(res.speed.factor).toBe(1.06);
    expect(res.speed.audioFile).toBe('narration.wav');
    expect(existsSync(path.join(ctx.dir, 'narration.wav'))).toBe(true);
    expect(res.speed.durationMs).toBeGreaterThanOrEqual(62000);
    expect(res.speed.durationMs).toBeLessThanOrEqual(88000);
    expect(res.speed.captions.at(-1)!.endMs).toBeCloseTo(res.tts.captions.at(-1)!.endMs / 1.06, 6);
    const row = await t!.deps.repo.stages.get('j_dur', 'tts.t1.v1');
    expect(JSON.parse(row!.meta!)).toMatchObject({ words: 220 });
  });

  it('a slightly long take gets one tempo nudge (speed.t1.v1.n1) and no re-voice', async () => {
    const { ctx, order } = await setup(fakeTts({ msPerWord: 420 }));
    const ttsSpy = vi.spyOn(t!.deps.tts, 'synthesize');
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(order.slice(-3)).toEqual(['tts.t1.v1', 'speed.t1.v1', 'speed.t1.v1.n1']);
    expect(ttsSpy).toHaveBeenCalledTimes(1);
    expect(res.speed.factor).toBeGreaterThan(1.06);
    expect(res.speed.factor).toBeLessThanOrEqual(1.08);
    expect(res.speed.durationMs).toBeLessThanOrEqual(88000);
  });

  it('slowTakes 1: too long → length revision (re-linted, re-fact-checked, re-voiced) → passes', async () => {
    const { ctx, order } = await setup(fakeTts({ slowTakes: 1 }));
    const writeSpy = vi.spyOn(t!.deps.llm, 'writeScript');
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(order.slice(order.indexOf('factcheck.t1'))).toEqual([
      'factcheck.t1',
      'tts.t1.v1',
      'speed.t1.v1',
      'script.t1.len1',
      'lint.t1.len1',
      'factcheck.t1.len1',
      'tts.t1.v2',
      'speed.t1.v2',
    ]);
    expect(res.attempt).toBe('t1.len1');
    const rev = writeSpy.mock.calls[1]![0] as WriteScriptInput;
    expect(rev.previous).not.toBeNull();
    expect(rev.feedback.length).toMatch(/Tighten by about \d+ words/);
    expect(res.speed.durationMs).toBeGreaterThanOrEqual(62000);
    expect(res.speed.durationMs).toBeLessThanOrEqual(88000);
  });

  it('slowTakes 99: every take too long → topic rejected length_out_of_range, next topic tried', async () => {
    const { ctx, order } = await setup(fakeTts({ slowTakes: 99 }));
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('exhausted');
    if (res.status !== 'exhausted') return;
    expect(res.rejected).toHaveLength(3);
    expect(res.rejected.every((r) => r.reason.startsWith('length_out_of_range'))).toBe(true);
    expect((await t!.deps.repo.topics.get(res.rejected[0]!.topicId))?.status).toBe('rejected');
    expect(order).toContain('tts.t2.v1');
    expect(order).not.toContain('tts.t1.v3');
  });

  it('TtsError transient: job failed at stage tts, topic handed back, error alert, no other voice', async () => {
    t = await makeTestDeps();
    const synth = vi.fn<TtsProvider['synthesize']>(async () => {
      throw new TtsError('fal submit failed with HTTP 503', 'transient');
    });
    t.deps.tts = { synthesize: synth };
    const alertSpy = vi.spyOn(t.deps.notifier, 'alert');
    const pubSpy = vi.spyOn(t.deps.publishers.youtube, 'publish');

    const summary = await runPipeline(t.deps, {});
    expect(summary.outcome).toBe('failed');
    expect(summary.videoPath).toBeNull();
    expect(synth).toHaveBeenCalledTimes(1);
    expect(pubSpy).not.toHaveBeenCalled();
    const job = await t.deps.repo.jobs.get(summary.jobId);
    expect(job?.status).toBe('failed');
    expect(job?.error ?? '').toMatch(/^tts: /);
    expect((await t.deps.repo.topics.get('sci-001'))?.status).toBe('new');
    expect(alertSpy).toHaveBeenCalledWith(expect.objectContaining({ level: 'error', stage: 'tts', message: expect.stringMatching(/slot skipped/) }));
  });

  it('TtsError content_policy: topic rejected tts_content_policy and the loop continues', async () => {
    const { ctx } = await setup();
    const real = t!.deps.tts;
    let calls = 0;
    t!.deps.tts = {
      synthesize: async (input) => {
        calls++;
        if (calls === 1) throw new TtsError('fal rejected the text (submit 422)', 'content_policy');
        return real.synthesize(input);
      },
    };
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(res.attempt).toBe('t2');
    const first = await t!.deps.repo.topics.get('sci-001');
    expect(first?.status).toBe('rejected');
    expect(first?.rejectReason).toMatch(/^tts_content_policy/);
  });
});
