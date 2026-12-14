import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runPipeline } from '../src/orchestrator/run.js';
import { estimateCost } from '../src/ops/video-log.js';
import { makeTestDeps, type TestDeps } from './helpers/deps.js';

// Same media stand-ins as upload-resume.test.ts: this file is about the log row, not pixels.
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
const PRICING = {
  'claude-haiku-5-5': { inputPerMTok: 0.1, outputPerMTok: 0.5 },
  'claude-sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10 },
};
const usage = (inputTokens: number, outputTokens: number): string => JSON.stringify({ usage: { inputTokens, outputTokens } });

describe('estimateCost (D-19)', () => {
  it('LLM usage x configured price plus every tts estimate; 0.99 total', () => {
    const cost = estimateCost(
      [
        { stage: 'script.t1', model: 'claude-haiku-5-5', meta: usage(1_000_000, 1_000_000) },
        { stage: 'factcheck.t1', model: 'claude-sonnet-5-5', meta: usage(100_000, 10_000) },
        { stage: 'tts.t1.v1', model: 'Chris', meta: JSON.stringify({ estimatedCostUsd: 0.09, chars: 1000 }) },
        { stage: 'lint.t1', model: null, meta: JSON.stringify({ words: 210, errors: 0 }) },
        { stage: 'render', model: null, meta: null },
      ],
      PRICING,
    );
    expect(cost.llmUsd).toBeCloseTo(0.9, 6);
    expect(cost.ttsUsd).toBeCloseTo(0.09, 6);
    expect(cost.totalUsd.toFixed(2)).toBe('0.99');
    expect(cost.byModel['claude-haiku-5-5']).toBeCloseTo(0.6, 6);
    expect(cost.byModel['claude-sonnet-5-5']).toBeCloseTo(0.3, 6);
    expect(cost.unpriced).toEqual([]);
  });

  it('a model missing from pricing contributes 0 and is listed as unpriced', () => {
    const cost = estimateCost(
      [
        { stage: 'script.t1', model: 'claude-mystery-9', meta: usage(5_000, 5_000) },
        { stage: 'script.t1.lint1', model: 'claude-haiku-5-5', meta: usage(1_000_000, 0) },
      ],
      PRICING,
    );
    expect(cost.totalUsd).toBeCloseTo(0.1, 6);
    expect(cost.unpriced).toEqual(['claude-mystery-9']);
    expect(cost.byModel['claude-mystery-9']).toBe(0);
  });

  it('every attempt counts (two tts takes, a revision) and corrupt meta is ignored', () => {
    const cost = estimateCost(
      [
        { stage: 'tts.t1.v1', model: 'Chris', meta: JSON.stringify({ estimatedCostUsd: 0.05 }) },
        { stage: 'tts.t1.v2', model: 'Chris', meta: JSON.stringify({ estimatedCostUsd: 0.05 }) },
        { stage: 'script.t1.rev1', model: 'claude-haiku-5-5', meta: '{not json' },
      ],
      PRICING,
    );
    expect(cost.ttsUsd).toBeCloseTo(0.1, 6);
    expect(cost.llmUsd).toBe(0);
  });
});

describe('video_log row on a fake end-to-end run (D-19 / OPS-06)', () => {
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

  it('the row is complete and is written before the upload runs', async () => {
    t = await makeTestDeps({ env: { GITHUB_RUN_ID: '424242' } });
    const { deps } = t;
    let rowAtPublish: unknown = 'not called';
    let metadataAtPublish: { title: string; description: string; tags: string[] } | null = null;
    const publisher = deps.publishers.youtube;
    const original = publisher.publish.bind(publisher);
    vi.spyOn(publisher, 'publish').mockImplementation(async (input) => {
      rowAtPublish = await deps.repo.videoLog.get(input.jobId);
      metadataAtPublish = input.metadata;
      return original(input);
    });

    const summary = await runPipeline(deps, { topicOverride: 'Why is the sky blue?' });
    expect(summary.outcome).toBe('published');
    expect(rowAtPublish).not.toBeNull();
    expect(rowAtPublish).not.toBe('not called');

    const row = await deps.repo.videoLog.get(summary.jobId);
    expect(row).not.toBeNull();
    const variation = await deps.repo.variations.get(summary.jobId);
    expect(row).toMatchObject({
      jobId: summary.jobId,
      question: 'Why is the sky blue?',
      hookStyle: variation!.hookStyle,
      structure: variation!.structure,
      analogyWorld: variation!.analogyWorld,
      styleJson: variation!.style,
      ttsProvider: 'fake',
      artifactRunId: '424242',
    });
    expect(row!.category).toBeTruthy();
    expect(row!.voice).toBeTruthy();
    expect(row!.durationMs).toBeGreaterThan(0);
    expect(row!.factcheckClaims).toBeGreaterThanOrEqual(1);
    expect(row!.factcheckPassing).toBe(row!.factcheckClaims);
    expect(row!.factcheckAttempt).toBeGreaterThanOrEqual(0);
    expect(row!.costUsd).toBeGreaterThanOrEqual(0);
    expect(JSON.parse(row!.costBreakdownJson!)).toHaveProperty('unpriced');

    expect(metadataAtPublish).not.toBeNull();
    expect(row!.title).toBe(metadataAtPublish!.title);
    expect(row!.description).toBe(metadataAtPublish!.description);
    expect(JSON.parse(row!.tagsJson!)).toEqual(metadataAtPublish!.tags);

    // The uploaded file's sha256 (the final mix stage's video).
    const mixStage = await deps.repo.stages.get(summary.jobId, 'mix');
    const mixArtifact = JSON.parse(await readFile(mixStage!.artifactPath!, 'utf8')) as { videoSha256: string };
    expect(row!.videoSha256).toBe(mixArtifact.videoSha256);
  });

  it('a failed video_log write never blocks the publish (T-04-07-02)', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    vi.spyOn(deps.repo.videoLog, 'upsert').mockRejectedValue(new Error('db down'));
    const summary = await runPipeline(deps, {});
    expect(summary.outcome).toBe('published');
    expect(await deps.repo.videoLog.get(summary.jobId)).toBeNull();
  });
});
