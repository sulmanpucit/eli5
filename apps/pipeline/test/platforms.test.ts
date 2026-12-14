import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigError } from '../src/config.js';
import { runPipeline } from '../src/orchestrator/run.js';
import { PLATFORM_ORDER, enabledPlatforms, isPlatformEnabled, primaryPlatform } from '../src/orchestrator/switches.js';
import { makeTestDeps, type TestDeps } from './helpers/deps.js';

// PUB-06 / PUB-07 (D-20, D-21). Media stages are stand-ins: this file is about platform switches and the disclosure record.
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

type LogLine = Record<string, unknown> & { msg?: string };

/** Swap the silent test logger for one that records every JSON line. */
function captureLogs(t: TestDeps): LogLine[] {
  const lines: LogLine[] = [];
  const logger = pino({ level: 'info' }, { write: (s: string) => lines.push(JSON.parse(s) as LogLine) });
  (t.deps as { logger: typeof logger }).logger = logger;
  return lines;
}

describe('PUB-07 / D-20 per-platform switches', () => {
  let t: TestDeps | null = null;
  const tmps: string[] = [];
  const saved: Record<string, string | undefined> = {};

  afterEach(async () => {
    await t?.cleanup();
    t = null;
    for (const d of tmps.splice(0)) await rm(d, { recursive: true, force: true });
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  async function freshTmp(): Promise<string> {
    const d = await mkdtemp(path.join(os.tmpdir(), 'eli5-platforms-'));
    tmps.push(d);
    return d;
  }

  it('default config: only YouTube enabled, YouTube is primary', async () => {
    t = await makeTestDeps();
    const cfg = t.deps.config;
    expect(cfg.publishing.platforms).toEqual({ youtube: true, tiktok: false, instagram: false, facebook: false });
    expect(enabledPlatforms(cfg)).toEqual(['youtube']);
    expect(primaryPlatform(cfg)).toBe('youtube');
    expect(PLATFORM_ORDER.filter((p) => !isPlatformEnabled(cfg, p))).toEqual(['tiktok', 'instagram', 'facebook']);
  });

  it('primaryPlatform throws ConfigError when nothing is enabled', async () => {
    t = await makeTestDeps();
    const cfg = { ...t.deps.config, publishing: { ...t.deps.config.publishing, platforms: { youtube: false, tiktok: false, instagram: false, facebook: false } } };
    expect(() => primaryPlatform(cfg)).toThrow(ConfigError);
    expect(enabledPlatforms(cfg)).toEqual([]);
  });

  it.each(['tiktok', 'instagram', 'facebook'] as const)('%s enabled -> container build fails closed with ConfigError naming Phase 6', async (platform) => {
    const tmp = await freshTmp();
    const err = await makeTestDeps({ tmp, config: (c) => void (c.publishing.platforms[platform] = true) }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConfigError);
    expect((err as Error).message).toContain(platform);
    expect((err as Error).message).toContain('Phase 6');
  });

  it('no platform enabled -> container build fails with ConfigError pointing at the kill switch', async () => {
    const tmp = await freshTmp();
    const err = await makeTestDeps({ tmp, config: (c) => void (c.publishing.platforms.youtube = false) }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConfigError);
    expect((err as Error).message).toContain('no platform enabled');
    expect((err as Error).message).toContain('ELI5_KILL_SWITCH');
  });

  it('a run logs every disabled platform as skipped and still publishes to YouTube', async () => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    t = await makeTestDeps();
    const lines = captureLogs(t);
    const publish = vi.spyOn(t.deps.publishers.youtube, 'publish');
    const summary = await runPipeline(t.deps, { topicOverride: QUESTION });
    expect(summary.outcome).toBe('published');
    expect(publish).toHaveBeenCalledTimes(1);

    const skipped = lines.filter((l) => l.skipped === 'disabled').map((l) => l.platform);
    expect(skipped).toEqual(['tiktok', 'instagram', 'facebook']);
    const overview = lines.find((l) => l.platforms !== undefined);
    expect(overview?.platforms).toEqual({ youtube: 'enabled', tiktok: 'disabled', instagram: 'disabled', facebook: 'disabled' });
    const published = lines.find((l) => l.msg === 'published');
    expect(published).toMatchObject({ platform: 'youtube' });
    expect(published).toHaveProperty('aiDisclosure');
  });
});

describe('PUB-06 / D-21 AI-disclosure record (uploads.sentJson)', () => {
  let t: TestDeps | null = null;
  const saved: Record<string, string | undefined> = {};

  afterEach(async () => {
    await t?.cleanup();
    t = null;
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('sentJson holds the intended disclosure while uploading and what was sent once posted', async () => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    t = await makeTestDeps();
    const deps = t.deps;
    const yt = deps.publishers.youtube;
    const original = yt.publish.bind(yt);
    let midCall: { status: string; sentJson: string | null } | null = null;
    vi.spyOn(yt, 'publish').mockImplementation(async (input) => {
      const row = await deps.repo.uploads.get(input.jobId, 'youtube');
      midCall = row ? { status: row.status, sentJson: row.sentJson } : null;
      return original(input);
    });

    const summary = await runPipeline(deps, { topicOverride: QUESTION });
    expect(summary.outcome).toBe('published');

    expect(midCall).not.toBeNull();
    expect(midCall!.status).toBe('uploading');
    const intended = JSON.parse(midCall!.sentJson ?? 'null') as Record<string, unknown>;
    expect(intended).toMatchObject({ platform: 'youtube', publishAt: null });
    // The fake publisher has no containsSyntheticMedia setting: the intent records null, not a guess.
    expect(intended).toHaveProperty('aiDisclosure', null);
    expect(intended).toHaveProperty('privacy');

    const row = await deps.repo.uploads.get(summary.jobId, 'youtube');
    expect(row?.status).toBe('posted');
    const sent = JSON.parse(row?.sentJson ?? 'null') as Record<string, unknown>;
    expect(sent).toBeTypeOf('object');
    expect(sent.platform).toBe('youtube');
  });
});
