import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  CaptionSchema,
  ScriptSchema,
  beatRanges,
  cutawayShowMs,
  pickStyle,
  scriptToNarration,
  type AppConfig,
  type Clip,
  type MusicTrack,
  type RenderProps,
  type Script,
  type StyleSeed,
} from '@eli5/core';
import { z } from 'zod';
import { loadStyleCatalog } from './adapters/llm/prompts.js';
import { transcodeClip } from './audio/ffmpeg.js';
import { buildContainer, type Deps } from './container.js';
import type { Logger } from './logger.js';
import { writeJsonAtomic } from './orchestrator/checkpoint.js';
import { coverKeyWord, renderCover } from './stages/cover.js';
import { chooseTrack, mixVideo } from './stages/mix.js';
import { buildRenderProps } from './stages/props.js';
import { runQa, type QaArtifact } from './stages/qa.js';
import { bundleComposition, renderVideo, resolveGl } from './stages/render.js';
import { CARD_SIZE, clipsForProps, fetchCutaways } from './stages/stock.js';
import { SpeedArtifactSchema, type SpeedArtifact } from './stages/speed.js';

const execFileP = promisify(execFile);

/**
 * D-05 / D-06: one command that measures the whole render path (props, bundle, render, cover, mix, QA)
 * on a committed real-run fixture. No LLM, TTS or paid call is ever made: the narration and its word
 * timings are recorded files, the stock clip is a committed synthetic file (unless --stock live), and
 * the state lives in a throw-away `file:` DB (never Turso, never .data/state.db).
 */

/** D-05: the render budget for one video on a 2-vCPU runner. */
export const RENDER_BUDGET_MS = 30 * 60 * 1000;
export const BENCH_JOB_ID = 'bench';

export const FIXTURE_FILES = {
  script: 'script.json',
  captions: 'captions.json',
  narration: 'narration.m4a',
  clip: 'clip.mp4',
  topic: 'topic.json',
} as const;

export const BenchCaptionsSchema = z.object({
  factor: z.number().positive(),
  engine: z.enum(['atempo', 'rubberband']),
  durationMs: z.number().positive(),
  captions: z.array(CaptionSchema).min(1),
});

export const BenchTopicSchema = z.object({
  id: z.string(),
  question: z.string().min(1),
  category: z.string(),
});

export interface BenchFixture {
  script: Script;
  captions: z.infer<typeof BenchCaptionsSchema>;
  topic: z.infer<typeof BenchTopicSchema>;
  narrationFile: string;
  clipFile: string;
}

/** Read and validate the committed fixture (schemas only; the lint check lives in the test). */
export function loadBenchFixture(fixtureDir: string): BenchFixture {
  const read = (f: string): unknown => JSON.parse(readFileSync(path.join(fixtureDir, f), 'utf8'));
  return {
    script: ScriptSchema.parse(read(FIXTURE_FILES.script)),
    captions: BenchCaptionsSchema.parse(read(FIXTURE_FILES.captions)),
    topic: BenchTopicSchema.parse(read(FIXTURE_FILES.topic)),
    narrationFile: path.join(fixtureDir, FIXTURE_FILES.narration),
    clipFile: path.join(fixtureDir, FIXTURE_FILES.clip),
  };
}

export type BenchStock = 'fixture' | 'live';

export interface RunBenchOptions {
  fixtureDir: string;
  outDir: string;
  stock: BenchStock;
  /** Style pick seed (the cover/look variety); default "bench". */
  styleSeed?: string;
  config: AppConfig;
  logger: Logger;
  env: Readonly<Record<string, string | undefined>>;
}

export interface BenchReport {
  fixture: string;
  stock: BenchStock;
  styleSeed: string;
  style: StyleSeed;
  host: {
    platform: NodeJS.Platform;
    arch: string;
    cpuModel: string;
    nproc: number;
    /** Linux cgroup v2 CPU limit (cpu.max quota / period), e.g. 2 under `docker run --cpus=2`; null when unlimited or unknown. */
    cpuQuota: number | null;
    totalMemMb: number;
    node: string;
  };
  render: { concurrency: number; x264Preset: string; gl: 'angle' | 'swangle'; fps: number; jpegQuality: number };
  durationMs: number;
  frames: number;
  framesByRenderer: Record<string, number>;
  cutawayFrames: number;
  cutaways: Array<{ beatId: string; provider: string; showMs: number }>;
  bundleMs: number;
  renderMs: number;
  sPerFrame: number;
  coverMs: number | null;
  coverError: string | null;
  mixMs: number;
  musicTrack: string | null;
  integratedLufs: number;
  truePeakDb: number;
  qa: { passed: boolean; qaMs: number; checks: QaArtifact['checks'] };
  totalMs: number;
  budgetMs: number;
  withinBudget: boolean;
  passed: boolean;
}

export interface BenchResult {
  report: BenchReport;
  exitCode: 0 | 1;
  outDir: string;
}

/** cgroup v2 CPU limit (Docker --cpus, GitHub runner containers). */
function cgroupCpuQuota(): number | null {
  try {
    const [quota, period] = readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim().split(/\s+/);
    if (!quota || quota === 'max' || !period) return null;
    const q = Number(quota) / Number(period);
    return Number.isFinite(q) && q > 0 ? Math.round(q * 100) / 100 : null;
  } catch {
    return null;
  }
}

/** Frames per renderer type and the cutaway overlay frames, from the props the video was drawn with. */
export function frameCounts(props: Pick<RenderProps, 'fps' | 'durationMs' | 'beats' | 'clips'>): {
  frames: number;
  framesByRenderer: Record<string, number>;
  cutawayFrames: number;
} {
  const toFrames = (ms: number): number => Math.round((ms / 1000) * props.fps);
  const frames = Math.max(1, Math.ceil((props.durationMs / 1000) * props.fps));
  const framesByRenderer: Record<string, number> = {};
  for (const b of props.beats) framesByRenderer[b.renderer] = (framesByRenderer[b.renderer] ?? 0) + toFrames(b.endMs - b.startMs);
  const cutawayFrames = Object.values(props.clips).reduce((n, c) => n + toFrames(c.showMs ?? 0), 0);
  return { frames, framesByRenderer, cutawayFrames };
}

/** VID-03 fixture mode: the committed synthetic clip, cut and transcoded exactly like a downloaded one. */
async function fixtureClips(fixture: BenchFixture, jobDir: string, durationMs: number, stockCfg: AppConfig['stock']) {
  const ranges = beatRanges(fixture.script, fixture.captions.captions, durationMs);
  const clips: Record<string, Clip> = {};
  const used: BenchReport['cutaways'] = [];
  for (const beat of fixture.script.beats) {
    const c = beat.cutaway;
    if (!c) continue;
    const r = ranges.find((x) => x.beatId === beat.id);
    if (!r) continue;
    const showMs = Math.floor(cutawayShowMs(r.endMs - r.startMs, stockCfg.maxCutawaySec * 1000, stockCfg.maxCutawayShare));
    if (showMs < 500) continue;
    const size = CARD_SIZE[c.frame];
    const file = `clips/${beat.id}.mp4`;
    await mkdir(path.join(jobDir, 'public', 'clips'), { recursive: true });
    await transcodeClip(fixture.clipFile, path.join(jobDir, 'public', file), { ...size, seconds: Math.ceil(showMs / 100) / 10 });
    clips[beat.id] = { file, ...size, frame: c.frame, label: c.label, showMs };
    used.push({ beatId: beat.id, provider: 'fixture', showMs });
  }
  return { clips, used };
}

const r1 = (n: number): string => (Math.round(n * 10) / 10).toFixed(1);
const r3 = (n: number): string => (Math.round(n * 1000) / 1000).toFixed(3);
const min = (ms: number): string => `${r1(ms / 60000)} min`;

/** The human summary (also appended to the GitHub Actions step summary). */
export function benchMarkdown(r: BenchReport): string {
  const renderers = Object.entries(r.framesByRenderer)
    .map(([k, v]) => `${k} ${v}`)
    .join(', ');
  const failed = r.qa.checks.filter((c) => !c.passed).map((c) => `${c.id} (${c.value})`);
  const coverage = r.qa.checks.find((c) => c.id === 'coverage');
  const rows: Array<[string, string]> = [
    ['Verdict', r.passed ? 'PASS' : `FAIL${r.withinBudget ? '' : ' (over the 30 min budget)'}${r.qa.passed ? '' : ' (QA failed)'}`],
    ['Host', `${r.host.platform}/${r.host.arch}, ${r.host.cpuModel}, nproc ${r.host.nproc}${r.host.cpuQuota !== null ? `, cgroup cpus ${r.host.cpuQuota}` : ''}, ${r.host.totalMemMb} MB`],
    ['Render settings', `concurrency ${r.render.concurrency}, x264 ${r.render.x264Preset}, gl ${r.render.gl}, ${r.render.fps} fps, jpeg ${r.render.jpegQuality}`],
    ['Video', `${r1(r.durationMs / 1000)} s, ${r.frames} frames (${renderers}; cutaway overlay ${r.cutawayFrames})`],
    ['Bundle', `${r1(r.bundleMs / 1000)} s`],
    ['Render', `${r1(r.renderMs / 1000)} s (${min(r.renderMs)}), ${r3(r.sPerFrame)} s/frame`],
    ['Cover', r.coverMs !== null ? `${r1(r.coverMs / 1000)} s` : `failed: ${r.coverError ?? 'unknown'}`],
    ['Mix', `${r1(r.mixMs / 1000)} s, ${r.integratedLufs} LUFS, ${r.truePeakDb} dBTP, music ${r.musicTrack ?? 'none'}`],
    ['QA', `${r.qa.passed ? 'passed' : `failed: ${failed.join('; ')}`} in ${r1(r.qa.qaMs / 1000)} s${coverage ? `; coverage ${coverage.value}` : ''}`],
    ['Total', `${r1(r.totalMs / 1000)} s (budget ${min(r.budgetMs)} for the render)`],
    ['Style', `${r.style.paletteId} / ${r.style.settingId} / ${r.style.captionStyle} ${r.style.captionPosition} / camera ${r.style.cameraStyle} / Pip ${r.style.pipSide} (seed ${r.styleSeed}), stock ${r.stock}`],
  ];
  return ['## Render benchmark', '', '| | |', '|---|---|', ...rows.map(([k, v]) => `| ${k} | ${v.replace(/\|/g, '\\|')} |`), ''].join('\n');
}

async function writeTextAtomic(file: string, text: string): Promise<void> {
  const tmp = `${file}.tmp`;
  await writeFile(tmp, text, 'utf8');
  await rename(tmp, file);
}

/** Bench config: every content provider fake (no LLM/TTS/publish call), stock fake or real, a throw-away DB. */
export function benchConfig(config: AppConfig, stock: BenchStock, tmp: string): AppConfig {
  return {
    ...config,
    paths: { ...config.paths, runsDir: path.join(tmp, 'runs') },
    db: { url: `file:${path.join(tmp, 'bench.db')}` },
    llm: { ...config.llm, provider: 'fake' },
    tts: { ...config.tts, provider: 'fake' },
    stock: { ...config.stock, provider: stock === 'live' ? 'real' : 'fake' },
    publisher: { ...config.publisher, youtube: { ...config.publisher.youtube, provider: 'fake' } },
  } as AppConfig;
}

export async function runBench(opts: RunBenchOptions): Promise<BenchResult> {
  const t0 = performance.now();
  const fixture = loadBenchFixture(opts.fixtureDir);
  const outDir = path.resolve(opts.outDir);
  await mkdir(outDir, { recursive: true });
  const log = opts.logger.child({ bench: true });
  const styleSeed = opts.styleSeed ?? 'bench';

  const tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-bench-'));
  const config = benchConfig(opts.config, opts.stock, tmp);
  let deps: Deps | null = null;
  try {
    deps = await buildContainer({ config, logger: log, env: opts.env });
    await deps.repo.jobs.create({ id: BENCH_JOB_ID, dir: outDir });

    // The recorded narration (AAC in git) decoded back to the WAV the pipeline would have.
    const narrationWav = 'narration.wav';
    await execFileP('ffmpeg', ['-v', 'error', '-y', '-i', fixture.narrationFile, '-c:a', 'pcm_s16le', path.join(outDir, narrationWav)]);
    const last = fixture.captions.captions.at(-1)!;
    const speed: SpeedArtifact = SpeedArtifactSchema.parse({
      audioFile: narrationWav,
      captions: fixture.captions.captions,
      factor: fixture.captions.factor,
      engine: fixture.captions.engine,
      durationMs: last.endMs + config.render.tailMs,
    });
    const durationMs = last.endMs + config.render.tailMs;

    const style = pickStyle(loadStyleCatalog(config.paths.styleFile), [], { question: fixture.topic.question, category: fixture.topic.category }, styleSeed);

    let clips: Record<string, Clip>;
    let cutaways: BenchReport['cutaways'];
    if (opts.stock === 'live') {
      const ranges = beatRanges(fixture.script, speed.captions, durationMs);
      const s = await fetchCutaways(deps, { jobId: BENCH_JOB_ID, jobDir: outDir, script: fixture.script, beatRanges: ranges, seed: BENCH_JOB_ID, logger: log });
      clips = clipsForProps(s);
      cutaways = s.clips.map((c) => ({ beatId: c.beatId, provider: c.provider, showMs: c.showMs }));
    } else {
      ({ clips, used: cutaways } = await fixtureClips(fixture, outDir, durationMs, config.stock));
    }

    const props = await buildRenderProps(deps, { script: fixture.script, speed, style, clips }, outDir);
    await writeJsonAtomic(path.join(outDir, 'props.json'), props);

    const { serveUrl, bundleMs } = await bundleComposition(outDir, log);
    const rendered = await renderVideo({ jobDir: outDir, props, logger: log, render: config.render, serveUrl });

    const gl = resolveGl(config.render.gl);
    let coverMs: number | null = null;
    let coverError: string | null = null;
    try {
      const hook = props.beats.find((b) => b.role === 'hook') ?? props.beats[0];
      const keyWord = coverKeyWord(fixture.topic.question, hook?.emphasis ?? '');
      const tc = performance.now();
      await renderCover({ jobDir: outDir, serveUrl, props: { question: fixture.topic.question, keyWord, style, pipPose: 'curious' }, gl, logger: log });
      coverMs = Math.round(performance.now() - tc);
    } catch (e) {
      coverError = (e as Error).message.slice(0, 300);
      log.warn({ stage: 'cover', error: coverError }, 'bench cover failed');
    }

    let track: MusicTrack | null = null;
    try {
      track = await chooseTrack(deps, BENCH_JOB_ID, rendered.videoPath);
    } catch (e) {
      log.warn({ stage: 'mix', error: (e as Error).message }, 'bench music pick failed; mixing voice-only');
    }
    const narrationPath = props.audioFile === null ? null : path.join(outDir, 'public', props.audioFile);
    const mixed = await mixVideo(deps, { jobDir: outDir, jobId: BENCH_JOB_ID, voiceVideoPath: rendered.videoPath, narrationPath, track, logger: log });

    const qa = await runQa(deps, {
      jobDir: outDir,
      videoPath: mixed.videoPath,
      voiceVideoPath: rendered.videoPath,
      captions: props.captions,
      narration: scriptToNarration(fixture.script),
      paging: props.captionPaging,
      hiddenUntilMs: props.hiddenUntilMs,
      logger: log,
    });

    const counts = frameCounts(props);
    const cpu = os.cpus()[0];
    const withinBudget = rendered.renderMs <= RENDER_BUDGET_MS;
    const report: BenchReport = {
      fixture: path.relative(process.cwd(), path.resolve(opts.fixtureDir)) || '.',
      stock: opts.stock,
      styleSeed,
      style: style.seed,
      host: {
        platform: process.platform,
        arch: process.arch,
        cpuModel: cpu?.model.trim() ?? 'unknown',
        nproc: os.availableParallelism(),
        cpuQuota: cgroupCpuQuota(),
        totalMemMb: Math.round(os.totalmem() / 1024 / 1024),
        node: process.version,
      },
      render: { concurrency: config.render.concurrency, x264Preset: config.render.x264Preset, gl, fps: props.fps, jpegQuality: config.render.jpegQuality },
      durationMs: props.durationMs,
      ...counts,
      cutaways,
      bundleMs,
      renderMs: rendered.renderMs,
      sPerFrame: Math.round((rendered.renderMs / 1000 / counts.frames) * 10000) / 10000,
      coverMs,
      coverError,
      mixMs: mixed.mixMs,
      musicTrack: mixed.trackId,
      integratedLufs: mixed.integratedLufs,
      truePeakDb: mixed.truePeakDb,
      qa: { passed: qa.passed, qaMs: qa.qaMs, checks: qa.checks },
      totalMs: Math.round(performance.now() - t0),
      budgetMs: RENDER_BUDGET_MS,
      withinBudget,
      passed: withinBudget && qa.passed,
    };
    await writeJsonAtomic(path.join(outDir, 'bench.json'), report);
    await writeTextAtomic(path.join(outDir, 'bench.md'), benchMarkdown(report));
    log.info({ renderMs: report.renderMs, sPerFrame: report.sPerFrame, qa: qa.passed, withinBudget }, 'bench finished');
    return { report, exitCode: report.passed ? 0 : 1, outDir };
  } finally {
    deps?.closeDb();
    await rm(tmp, { recursive: true, force: true });
  }
}

/** Test helper: read a bench.json back. */
export async function readBenchReport(outDir: string): Promise<BenchReport> {
  return JSON.parse(await readFile(path.join(outDir, 'bench.json'), 'utf8')) as BenchReport;
}
