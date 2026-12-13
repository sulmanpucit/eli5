import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StockCandidate, StockSource } from '@eli5/core';
import { FAKE_STOCK_DIR } from '../src/adapters/stock/fake.js';
import { probeVideoCodec, transcodeClip } from '../src/audio/ffmpeg.js';
import { runStage, sha256File, type JobCtx } from '../src/orchestrator/checkpoint.js';
import {
  CARD_SIZE,
  StockArtifactSchema,
  clipsForProps,
  fetchCutaways,
  stockArtifactValid,
  stockInputSha,
} from '../src/stages/stock.js';
import { probe } from './helpers/ffprobe.js';
import { makeTestDeps, silent, type TestDeps } from './helpers/deps.js';
import { skyBlue } from './helpers/scripts.js';

const RANGES = [{ beatId: 'b5', startMs: 10_000, endMs: 20_000 }];

function candidate(url: string, over: Partial<StockCandidate> = {}): StockCandidate {
  return {
    provider: 'fake',
    providerId: 'x1',
    pageUrl: 'https://example.invalid/x1',
    author: 'Ann',
    authorUrl: null,
    license: 'generated',
    durationSec: 10,
    renditions: [{ url, width: 720, height: 1280, fps: 30, fileType: 'video/mp4', sizeBytes: null }],
    ...over,
  };
}

const sourceOf = (cands: StockCandidate[]): StockSource & { calls: number } => {
  const s = {
    provider: 'fake' as const,
    calls: 0,
    async search() {
      s.calls++;
      return cands;
    },
  };
  return s;
};

describe('fetchCutaways (VID-03, D-10, D-11)', () => {
  let t: TestDeps;
  let jobDir: string;
  let alert: ReturnType<typeof vi.spyOn>;
  const jobId = 'j_test_stock';

  beforeEach(async () => {
    t = await makeTestDeps();
    jobDir = path.join(t.deps.config.paths.runsDir, jobId);
    await mkdir(jobDir, { recursive: true });
    await t.deps.repo.jobs.create({ id: jobId, dir: jobDir });
    alert = vi.spyOn(t.deps.notifier, 'alert');
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await t.cleanup();
  });

  const run = () => fetchCutaways(t.deps, { jobId, jobDir, script: skyBlue(), beatRanges: RANGES, seed: jobId, logger: silent });

  it('downloads, transcodes and records the clip for the cutaway beat (fake source)', async () => {
    const out = await run();
    expect(out.skipped).toEqual([]);
    expect(out.clips).toHaveLength(1);
    const c = out.clips[0]!;
    expect(c).toMatchObject({ beatId: 'b5', file: 'clips/b5.mp4', frame: 'window', label: 'Real ocean', ...CARD_SIZE.window, showMs: 5000 });
    const file = path.join(jobDir, 'public', c.file);
    const p = await probe(file);
    expect(p.videoCodec).toBe('h264');
    expect(p.audioCodec).toBeNull();
    expect(p.frameRate).toBe('30/1');
    expect([p.width, p.height]).toEqual([720, 540]);
    expect(p.durationSec!).toBeGreaterThanOrEqual(5);
    expect(p.durationSec!).toBeLessThan(6);

    const rows = await t.deps.repo.stockClips.listForJob(jobId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ beatId: 'b5', provider: 'fake', query: 'ocean waves beach', license: 'generated', fileSha256: await sha256File(file) });
    expect(rows[0]!.pageUrl).toMatch(/^https:/);
    expect(alert).not.toHaveBeenCalled();
    expect(clipsForProps(out)).toEqual({ b5: { file: 'clips/b5.mp4', width: 720, height: 540, frame: 'window', label: 'Real ocean', showMs: 5000 } });
  });

  it('stock.provider off (no sources) skips every cutaway beat silently, with no alert and no dirs (WR-05)', async () => {
    t.deps.stock = [];
    const base = skyBlue();
    const withCut = base.beats.find((b) => b.cutaway)!;
    const other = base.beats.find((b) => !b.cutaway && b.id !== withCut.id)!;
    const script = { ...base, beats: base.beats.map((b) => (b.id === other.id ? { ...b, cutaway: withCut.cutaway } : b)) };
    const ids = script.beats.filter((b) => b.cutaway).map((b) => b.id);
    expect(ids).toHaveLength(2);
    const out = await fetchCutaways(t.deps, { jobId, jobDir, script, beatRanges: RANGES, seed: jobId, logger: silent });
    expect(out.clips).toEqual([]);
    expect(out.skipped).toEqual(ids.map((beatId) => ({ beatId, reason: 'stock.provider off' })));
    expect(alert).not.toHaveBeenCalled();
    expect(existsSync(path.join(jobDir, 'stock-tmp'))).toBe(false);
    expect(existsSync(path.join(jobDir, 'public', 'clips'))).toBe(false);
  });

  it('skips the beat with one warn alert when no candidate is acceptable', async () => {
    t.deps.stock = [sourceOf([candidate('https://videos.pexels.com/a.mp4', { durationSec: 2 })])];
    const out = await run();
    expect(out.clips).toEqual([]);
    expect(out.skipped).toEqual([{ beatId: 'b5', reason: expect.stringContaining('no acceptable clip') }]);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]![0]).toMatchObject({ level: 'warn', stage: 'stock', jobId });
    expect(await t.deps.repo.stockClips.listForJob(jobId)).toEqual([]);
  });

  it('skips the beat when a source search throws and no other source has a clip', async () => {
    t.deps.stock = [{ provider: 'pexels', search: async () => Promise.reject(new Error('boom')) }];
    const out = await run();
    expect(out.skipped[0]!.reason).toContain('pexels: boom');
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it('skips the beat when the download fails (host not allowlisted), without throwing', async () => {
    t.deps.stock = [sourceOf([candidate('https://evil.example.com/a.mp4', { provider: 'pexels' })])];
    const out = await run();
    expect(out.clips).toEqual([]);
    expect(out.skipped[0]!.reason).toMatch(/not allowlisted/);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]![0]).toMatchObject({ level: 'warn', stage: 'stock' });
  });

  it('skips the beat when the downloaded file is not a video (probe failure)', async () => {
    const dir = path.join(t.deps.config.paths.runsDir, FAKE_STOCK_DIR);
    await mkdir(dir, { recursive: true });
    const junk = path.join(dir, 'junk.mp4');
    await writeFile(junk, 'this is not a video at all');
    t.deps.stock = [sourceOf([candidate(pathToFileURL(junk).href)])];
    const out = await run();
    expect(out.clips).toEqual([]);
    expect(out.skipped[0]!.reason).toMatch(/probe failed|no video stream/);
    expect(alert).toHaveBeenCalledTimes(1);
    await rm(junk, { force: true });
  });

  it('reuses a cached stock artifact on resume while the clip files exist, and re-fetches when one is gone', async () => {
    const src = sourceOf((await t.deps.stock[0]!.search('ocean waves beach', { frame: 'window', minSec: 5 })) as StockCandidate[]);
    t.deps.stock = [src];
    const ctx: JobCtx = { jobId, dir: jobDir, repo: t.deps.repo, logger: silent };
    const script = skyBlue();
    const stage = () =>
      runStage(ctx, 'stock', StockArtifactSchema, async () => ({ value: await run() }), {
        inputSha: stockInputSha(script, t.deps.config.stock),
        isValid: (s) => stockArtifactValid(jobDir, s),
      });
    const first = await stage();
    expect(src.calls).toBe(1);
    const again = await stage();
    expect(again).toEqual(first);
    expect(src.calls).toBe(1);
    await rm(path.join(jobDir, 'public', 'clips', 'b5.mp4'));
    await stage();
    expect(src.calls).toBe(2);
  });
});

describe('transcodeClip / probeVideoCodec (T-03-30)', () => {
  it('rejects non-numeric or out-of-range sizes before running ffmpeg', async () => {
    await expect(transcodeClip('in.mp4', 'out.mp4', { width: Number.NaN, height: 540, seconds: 5 })).rejects.toThrow(RangeError);
    await expect(transcodeClip('in.mp4', 'out.mp4', { width: 720, height: 540, seconds: Number.POSITIVE_INFINITY })).rejects.toThrow(RangeError);
    await expect(transcodeClip('in.mp4', 'out.mp4', { width: 720.5, height: 540, seconds: 5 })).rejects.toThrow(RangeError);
    await expect(transcodeClip('in.mp4', 'out.mp4', { width: 720, height: 540, seconds: 0 })).rejects.toThrow(RangeError);
  });

  it('rejects a file that is not a video', async () => {
    const t = await makeTestDeps();
    try {
      const f = path.join(t.tmp, 'note.txt');
      await writeFile(f, 'hello');
      await expect(probeVideoCodec(f)).rejects.toThrow(/probe failed|no video stream/);
    } finally {
      await t.cleanup();
    }
  });
});
