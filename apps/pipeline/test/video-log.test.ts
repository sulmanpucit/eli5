import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FakePublisher } from '../src/adapters/publish/fake.js';
import type { VideoLogRow } from '../src/db/schema.js';
import { runPipeline } from '../src/orchestrator/run.js';
import { estimateCost, formatShort, parseLogLast, runLogCommand } from '../src/ops/video-log.js';
import { uploadStage } from '../src/stages/upload.js';
import { makeTestDeps, repoRoot, silent, type TestDeps } from './helpers/deps.js';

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

const logRow = (over: Partial<VideoLogRow> = {}): VideoLogRow => ({
  jobId: 'j_20261214120000_abcdef',
  topicId: 't1',
  question: 'Why is the sky blue?',
  category: 'science',
  hookStyle: 'question',
  structure: 'classic',
  analogyWorld: 'kitchen',
  voice: 'Chris',
  ttsProvider: 'fal',
  styleJson: null,
  durationMs: 74_400,
  factcheckClaims: 5,
  factcheckPassing: 5,
  factcheckAttempt: 0,
  costUsd: 0.0123,
  costBreakdownJson: null,
  title: 'Why is the sky blue? #Shorts',
  description: 'd',
  tagsJson: '[]',
  videoSha256: 'abc',
  artifactRunId: null,
  createdAt: '2026-12-14T12:00:00.000Z',
  updatedAt: '2026-12-14T12:00:00.000Z',
  ...over,
});

describe('formatShort (D-14 / D-19)', () => {
  it('scheduled upload: Scheduled HH:MM UTC, duration/cost/fact-check, URL', () => {
    const text = formatShort(logRow(), { status: 'posted', url: 'https://youtu.be/x', publishAt: '2026-12-14T14:00:00.000Z' });
    expect(text.split('\n')).toEqual(['Scheduled 14:00 UTC — Why is the sky blue?', '74s · $0.0123 · fact-check 5/5', 'https://youtu.be/x']);
  });

  it('immediate publish starts with Published; cost of 10 cents and over has 2 dp', () => {
    const text = formatShort(logRow({ costUsd: 0.987 }), { status: 'posted', url: 'https://youtu.be/x', publishAt: null });
    expect(text.split('\n')[0]).toBe('Published — Why is the sky blue?');
    expect(text.split('\n')[1]).toBe('74s · $0.99 · fact-check 5/5');
  });

  it('without a video_log row it degrades to title + URL', () => {
    const text = formatShort(null, { status: 'posted', url: 'https://youtu.be/x', publishAt: null }, { title: 'Why? #Shorts' });
    expect(text.split('\n')).toEqual(['Published — "Why? #Shorts"', 'https://youtu.be/x']);
  });

  it('includeUrl false drops the URL line (the alert carries it as event.url)', () => {
    const text = formatShort(logRow(), { status: 'posted', url: 'https://youtu.be/x', publishAt: null }, { includeUrl: false });
    expect(text).not.toContain('https://');
  });
});

type SentEvent = { level: string; stage: string; kind?: string; url?: string; publishAt?: string; message: string };

describe('success alert on every posted upload (D-14)', () => {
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

  const uploadAlerts = (calls: unknown[][]): SentEvent[] => calls.map((c) => c[0] as SentEvent).filter((e) => e.stage === 'upload');

  it('a fresh publish sends exactly one published alert with the URL and the short form', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const alert = vi.spyOn(deps.notifier, 'alert');
    const summary = await runPipeline(deps, {});
    expect(summary.outcome).toBe('published');
    const up = await deps.repo.uploads.get(summary.jobId, 'youtube');
    const row = await deps.repo.videoLog.get(summary.jobId);
    const sent = uploadAlerts(alert.mock.calls);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ level: 'info', kind: 'published', url: up!.url });
    expect(sent[0]!.publishAt).toBeUndefined();
    expect(sent[0]!.message).toBe(formatShort(row, up, { includeUrl: false }));
    expect(sent[0]!.message.split('\n')[0]).toMatch(/^Published — /);
  });

  it('a scheduled publish sends kind scheduled with publishAt', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const alert = vi.spyOn(deps.notifier, 'alert');
    const publishAt = '2030-01-01T14:00:00.000Z';
    const summary = await runPipeline(deps, { publishAt });
    expect(summary.outcome).toBe('published');
    const sent = uploadAlerts(alert.mock.calls);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: 'scheduled', publishAt });
    expect(sent[0]!.message.split('\n')[0]).toBe('Scheduled 14:00 UTC — ' + (await deps.repo.videoLog.get(summary.jobId))!.question);
  });

  it('the reconcile-found path sends the same alert once', async () => {
    t = await makeTestDeps({ config: (c) => void (c.reconcile.autoReupload = true) });
    const { deps } = t;
    const JOB = 'job-video-log-reconcile';
    await deps.repo.jobs.create({ id: JOB, dir: path.join(t.tmp, 'runs', JOB) });
    await deps.repo.videoLog.upsert(logRow({ jobId: JOB }));
    await deps.repo.uploads.set(JOB, 'youtube', { status: 'interrupted', attempts: 1, attemptStartedAt: new Date(Date.now() - 45 * 60_000).toISOString() });
    (deps.publishers.youtube as FakePublisher).existing.set(JOB, { remoteId: 'yt_found', url: 'https://youtu.be/yt_found', privacyReported: 'private', publishAt: null });
    const videoPath = path.join(t.tmp, 'video.mp4');
    await writeFile(videoPath, 'x');
    const alert = vi.spyOn(deps.notifier, 'alert');

    const out = await uploadStage(deps, { id: JOB }, { videoPath }, { title: 'Why? #Shorts', description: 'd', tags: [] }, { logger: silent });
    expect(out.status).toBe('posted');
    const sent = uploadAlerts(alert.mock.calls);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: 'published', url: 'https://youtu.be/yt_found' });
    expect(sent[0]!.message).toBe(formatShort(await deps.repo.videoLog.get(JOB), out, { includeUrl: false }));
  });

  it('a video_log read failure still sends the title-only alert', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    vi.spyOn(deps.repo.videoLog, 'get').mockRejectedValue(new Error('db down'));
    const alert = vi.spyOn(deps.notifier, 'alert');
    const summary = await runPipeline(deps, {});
    expect(summary.outcome).toBe('published');
    const sent = uploadAlerts(alert.mock.calls);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.message).toMatch(/^Published — "/);
  });
});

describe('pnpm eli5 log (D-19)', () => {
  let t: TestDeps | undefined;

  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  async function seedThree(deps: TestDeps['deps']): Promise<void> {
    const stamps = ['2026-12-12T12:00:00.000Z', '2026-12-13T12:00:00.000Z', '2026-12-14T12:00:00.000Z'];
    for (const [i, ts] of stamps.entries()) {
      const jobId = `j_2026121${2 + i}120000_00000${i}`;
      await deps.repo.videoLog.upsert(logRow({ jobId, question: `Question ${i}?`, createdAt: ts, updatedAt: ts }));
      await deps.repo.uploads.set(jobId, 'youtube', { status: 'posted', remoteId: `yt_${i}`, url: `https://youtu.be/yt_${i}`, privacyReported: 'private' });
    }
  }

  it('--json --last 2 prints the 2 newest rows with their uploads', async () => {
    t = await makeTestDeps();
    await seedThree(t.deps);
    const parsed = JSON.parse(await runLogCommand(t.deps.repo, { last: 2, json: true })) as Array<{
      jobId: string;
      question: string;
      costUsd: number;
      uploads: Array<{ url: string; remoteId: string; privacyReported: string; publishAt: string | null }>;
    }>;
    expect(parsed).toHaveLength(2);
    expect(parsed.map((p) => p.question)).toEqual(['Question 2?', 'Question 1?']);
    expect(parsed[0]).toMatchObject({ jobId: 'j_20261214120000_000002', costUsd: 0.0123 });
    expect(parsed[0]!.uploads[0]).toMatchObject({ url: 'https://youtu.be/yt_2', remoteId: 'yt_2', privacyReported: 'private', publishAt: null });
  });

  it('an upsert of an existing row keeps its createdAt', async () => {
    t = await makeTestDeps();
    await t.deps.repo.videoLog.upsert(logRow());
    const again = await t.deps.repo.videoLog.upsert(logRow({ title: 'changed', createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z' }));
    expect(again.createdAt).toBe('2026-12-14T12:00:00.000Z');
    expect(again.title).toBe('changed');
  });

  it('text output: one formatShort block per row, blank-line separated', async () => {
    t = await makeTestDeps();
    await seedThree(t.deps);
    const out = await runLogCommand(t.deps.repo, { last: 10, json: false });
    const blocks = out.split('\n\n');
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toContain('Published — Question 2?');
    expect(blocks[0]).toContain('https://youtu.be/yt_2');
  });

  it('a row without an upload is listed with an empty uploads array', async () => {
    t = await makeTestDeps();
    await t.deps.repo.videoLog.upsert(logRow());
    const parsed = JSON.parse(await runLogCommand(t.deps.repo, { last: 5, json: true })) as Array<{ uploads: unknown[] }>;
    expect(parsed[0]!.uploads).toEqual([]);
    expect(await runLogCommand(t.deps.repo, { last: 5, json: false })).toContain('Not uploaded — ');
  });

  it('--last outside 1..200 is rejected', () => {
    expect(parseLogLast(undefined)).toBe(10);
    expect(parseLogLast('200')).toBe(200);
    for (const bad of ['0', '201', '-1', 'x', '1.5']) expect(parseLogLast(bad)).toBeNull();
  });

  it('CLI: --last 0 exits 64; log --json on an empty DB prints []', async () => {
    t = await makeTestDeps();
    const dbUrl = `file:${path.join(t.tmp, 'cli.db')}`;
    const run = (args: string[]) =>
      spawnSync('node', ['--import', 'tsx', 'apps/pipeline/src/cli.ts', ...args], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: { PATH: process.env.PATH, HOME: process.env.HOME, ELI5_NO_DOTENV: '1', ELI5_CONFIG_FILE: 'config/default.yaml', DATABASE_URL: dbUrl },
      });
    expect(run(['log', '--last', '0']).status).toBe(64);
    const ok = run(['log', '--json']);
    expect(ok.status).toBe(0);
    expect(JSON.parse(ok.stdout.trim())).toEqual([]);
  }, 60_000);
});
