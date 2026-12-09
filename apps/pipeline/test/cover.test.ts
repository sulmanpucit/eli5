import { execFile } from 'node:child_process';
import { access, copyFile, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import pino from 'pino';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CoverPropsSchema, DEFAULT_STYLE, type CoverProps } from '@eli5/core';
import { coverPose, runPipeline } from '../src/orchestrator/run.js';
import { sha256File } from '../src/orchestrator/checkpoint.js';
import { COVER_MAX_BYTES, coverKeyWord, renderCover } from '../src/stages/cover.js';
import { bundleComposition, resolveGl } from '../src/stages/render.js';
import { probe } from './helpers/ffprobe.js';
import { makeTestDeps, type TestDeps } from './helpers/deps.js';

const execFileAsync = promisify(execFile);

// The pipeline run below is about the cover stage: the video render, mix and QA are stand-ins. The
// real bundleComposition stays, so the cover is a real Remotion still.
vi.mock('../src/stages/render.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/stages/render.js')>();
  const { writeFile: write } = await import('node:fs/promises');
  return {
    ...actual,
    renderVideo: vi.fn(async ({ jobDir }: { jobDir: string }) => {
      const videoPath = path.join(jobDir, 'video.voice.mp4');
      await write(videoPath, 'not really an mp4');
      return { videoPath, bundleMs: 1, renderMs: 1 };
    }),
  };
});

vi.mock('../src/stages/mix.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/stages/mix.js')>();
  const { copyFile: copy } = await import('node:fs/promises');
  const { sha256File: sha } = await import('../src/orchestrator/checkpoint.js');
  return {
    ...actual,
    chooseTrack: vi.fn(async () => null),
    mixVideo: vi.fn(async (_deps: unknown, { jobDir, voiceVideoPath }: { jobDir: string; voiceVideoPath: string }) => {
      const videoPath = path.join(jobDir, 'video.mp4');
      await copy(voiceVideoPath, videoPath);
      return {
        videoPath,
        videoSha256: await sha(videoPath),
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

const exists = (f: string) =>
  access(f).then(
    () => true,
    () => false,
  );

describe('coverKeyWord (D-19)', () => {
  it('uses the hook emphasis when it is a word of the question', () => {
    expect(coverKeyWord('Why is the ocean salty?', 'salty')).toBe('salty');
  });

  it('falls back to the longest non-stopword when the emphasis is not in the question', () => {
    expect(coverKeyWord('Why is the ocean so big?', 'huge waves')).toBe('ocean');
  });

  it('picks the best question word out of a multi-word emphasis, keeping the question casing', () => {
    expect(coverKeyWord('Why is the Sky so blue?', 'the big sky')).toBe('Sky');
    expect(coverKeyWord('How do magnets stick to fridges?', 'tiny magnets inside')).toBe('magnets');
  });

  it('always returns a word that the schema accepts', () => {
    for (const q of ['Why do cats purr?', 'What is DNA?', 'Is it?']) {
      const keyWord = coverKeyWord(q, '');
      expect(CoverPropsSchema.safeParse({ question: q, keyWord, style: DEFAULT_STYLE, pipPose: 'wave' }).success).toBe(true);
    }
  });
});

describe('CoverPropsSchema (T-03-27)', () => {
  const ok: CoverProps = { question: 'Why is the ocean salty?', keyWord: 'salty', style: DEFAULT_STYLE, pipPose: 'curious' };

  it('accepts question, keyWord, style and pose', () => {
    expect(CoverPropsSchema.parse(ok)).toEqual(ok);
  });

  it('rejects a keyWord that is not a word of the question', () => {
    expect(CoverPropsSchema.safeParse({ ...ok, keyWord: 'sea' }).success).toBe(false);
    expect(CoverPropsSchema.safeParse({ ...ok, keyWord: 'salt' }).success).toBe(false);
    expect(CoverPropsSchema.safeParse({ ...ok, pipPose: 'dance' }).success).toBe(false);
  });

  it('coverPose is stable per job id and covers every pose', () => {
    expect(coverPose('j_1')).toBe(coverPose('j_1'));
    const poses = new Set(Array.from({ length: 40 }, (_, i) => coverPose(`j_${i}`)));
    expect([...poses].sort()).toEqual(['curious', 'spark', 'wave']);
  });
});

/** Grey-level standard deviation of a region of an image (ffmpeg crop to raw 8-bit grey). */
async function regionStddev(img: string, crop: { x: number; y: number; w: number; h: number }): Promise<number> {
  const vf = `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},scale=${Math.round(crop.w / 4)}:${Math.round(crop.h / 4)},format=gray`;
  const { stdout } = await execFileAsync('ffmpeg', ['-v', 'error', '-i', img, '-vf', vf, '-f', 'rawvideo', '-'], {
    encoding: 'buffer',
    maxBuffer: 64 * 1024 * 1024,
  });
  const px = stdout as Buffer;
  let sum = 0;
  for (const v of px) sum += v;
  const mean = sum / px.length;
  let sq = 0;
  for (const v of px) sq += (v - mean) ** 2;
  return Math.sqrt(sq / px.length);
}

describe('renderCover (VID-05)', () => {
  let jobDir: string;
  let serveUrl: string;
  const logger = pino({ level: 'silent' });

  beforeAll(async () => {
    jobDir = await mkdtemp(path.join(os.tmpdir(), 'eli5-cover-'));
    ({ serveUrl } = await bundleComposition(jobDir, logger));
  }, 300_000);

  afterAll(async () => {
    if (jobDir) await rm(jobDir, { recursive: true, force: true });
  });

  it(
    'writes a 1080x1920 JPEG of at most 2 MiB whose sha matches, with Pip drawn',
    async () => {
      const props: CoverProps = { question: 'Why is the ocean salty?', keyWord: 'salty', style: DEFAULT_STYLE, pipPose: 'spark' };
      const c = await renderCover({ jobDir, serveUrl, props, gl: resolveGl('auto'), logger });
      expect(c.coverPath).toBe(path.join(jobDir, 'cover.jpg'));
      const p = await probe(c.coverPath);
      expect(p.width).toBe(1080);
      expect(p.height).toBe(1920);
      expect(c.bytes).toBe((await stat(c.coverPath)).size);
      expect(c.bytes).toBeLessThanOrEqual(2097152);
      expect(COVER_MAX_BYTES).toBe(2097152);
      expect(c.coverSha256).toBe(await sha256File(c.coverPath));
      // DEFAULT_STYLE puts Pip on the left: his 3D canvas box (x 70..570, y 820..1420) is not flat.
      expect(await regionStddev(c.coverPath, { x: 120, y: 900, w: 400, h: 480 })).toBeGreaterThan(12);
      // Debug aid: ELI5_STILLS_DIR=<dir> keeps the cover for a visual check.
      const keep = process.env.ELI5_STILLS_DIR;
      if (keep) {
        await mkdir(keep, { recursive: true });
        await copyFile(c.coverPath, path.join(keep, 'cover-spark.jpg'));
      }
    },
    180_000,
  );

  it(
    'a long question on a right-side style still renders inside the limit (wave pose)',
    async () => {
      const question = 'Why do we get goosebumps when we are cold or when a song gives us the chills?';
      const style = { ...DEFAULT_STYLE, seed: { ...DEFAULT_STYLE.seed, pipSide: 'right' as const } };
      const props: CoverProps = { question, keyWord: coverKeyWord(question, 'goosebumps'), style, pipPose: 'wave' };
      expect(props.keyWord).toBe('goosebumps');
      const out = await mkdtemp(path.join(jobDir, 'long-'));
      const c = await renderCover({ jobDir: out, serveUrl, props, gl: resolveGl('auto'), logger });
      const p = await probe(c.coverPath);
      expect([p.width, p.height]).toEqual([1080, 1920]);
      expect(c.bytes).toBeLessThanOrEqual(2097152);
      const keep = process.env.ELI5_STILLS_DIR;
      if (keep) await copyFile(c.coverPath, path.join(keep, 'cover-long-wave.jpg'));
    },
    180_000,
  );

  it('rejects props whose keyWord is not in the question before rendering', async () => {
    const props = { question: 'Why is the ocean salty?', keyWord: 'sea', style: DEFAULT_STYLE, pipPose: 'spark' } as CoverProps;
    await expect(renderCover({ jobDir, serveUrl, props, gl: resolveGl('auto'), logger })).rejects.toThrow(/keyWord/);
  });
});

/** The only job of a fresh test container (its run dir name is the job id; _stock-fake holds the fake clip). */
async function onlyJob(deps: TestDeps['deps']) {
  const [id, ...rest] = (await readdir(deps.config.paths.runsDir)).filter((d) => d.startsWith('j_'));
  expect(rest).toEqual([]);
  const job = await deps.repo.jobs.get(id!);
  expect(job).not.toBeNull();
  return job!;
}

describe('cover stage in the pipeline (D-19)', () => {
  let t: TestDeps | undefined;
  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  it(
    'a run with fakes stores cover.jpg, and a resumed run reuses the cached cover stage',
    async () => {
      t = await makeTestDeps();
      const { deps } = t;
      await expect(runPipeline(deps, { dryRun: true, crashAfter: 'cover' })).rejects.toThrow(/simulated crash after cover/);
      const job = await onlyJob(deps);
      const coverRow = await deps.repo.stages.get(job.id, 'cover');
      expect(coverRow?.status).toBe('done');
      const coverFile = path.join(job.dir, 'cover.jpg');
      expect(await exists(coverFile)).toBe(true);
      const sha = await sha256File(coverFile);

      const summary = await runPipeline(deps, { jobId: job.id, dryRun: true });
      expect(summary.outcome).toBe('dry_run_complete');
      expect((await deps.repo.stages.get(job.id, 'cover'))?.finishedAt).toBe(coverRow?.finishedAt);
      expect(await sha256File(coverFile)).toBe(sha);
    },
    300_000,
  );

  it(
    'a cover failure warns and never blocks the video',
    async () => {
      t = await makeTestDeps();
      const { deps } = t;
      const alert = vi.spyOn(deps.notifier, 'alert');
      // An unwritable job dir entry: cover.jpg is a directory, so the still cannot be written.
      const before = runPipeline(deps, { dryRun: true, crashAfter: 'render' });
      await expect(before).rejects.toThrow(/simulated crash after render/);
      const job = await onlyJob(deps);
      await mkdir(path.join(job.dir, 'cover.jpg', 'blocker'), { recursive: true });
      await writeFile(path.join(job.dir, 'cover.jpg', 'blocker', 'x'), 'x');
      const summary = await runPipeline(deps, { jobId: job.id, dryRun: true });
      expect(summary.outcome).toBe('dry_run_complete');
      expect(alert).toHaveBeenCalledWith(expect.objectContaining({ level: 'warn', stage: 'cover' }));
    },
    300_000,
  );
});
