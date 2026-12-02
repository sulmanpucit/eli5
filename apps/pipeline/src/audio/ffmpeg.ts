import { execFile } from 'node:child_process';
import { rename, rm } from 'node:fs/promises';
import { promisify } from 'node:util';

/**
 * System ffmpeg / ffprobe helpers. T-02-15: execFile with argument arrays only (never a shell string);
 * the speed factor is a validated number and the engine an enum before it reaches a filter string.
 */
const execFileAsync = promisify(execFile);

export type TempoEngine = 'atempo' | 'rubberband';

export interface ProbeResult {
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  durationSec: number | null;
  sampleRate: number | null;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  sample_rate?: string;
}

interface FfprobeJson {
  streams?: FfprobeStream[];
  format?: { duration?: string };
}

/** Last few stderr lines of a failed ffmpeg/ffprobe call (enough to diagnose, no huge payloads). */
function tail(stderr: unknown, n = 5): string {
  return String(stderr ?? '')
    .trim()
    .split('\n')
    .slice(-n)
    .join('\n');
}

async function run(bin: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  try {
    return await execFileAsync(bin, args, { maxBuffer: 32 * 1024 * 1024 });
  } catch (e) {
    const err = e as Error & { stderr?: unknown; code?: unknown };
    throw new Error(`${bin} failed (${String(err.code ?? 'error')}): ${tail(err.stderr) || err.message}`);
  }
}

/** Probe a media file with ffprobe (must be on PATH) and return its key properties. */
export async function probe(file: string): Promise<ProbeResult> {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
  const json = JSON.parse(stdout) as FfprobeJson;
  const streams = json.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');
  const duration = json.format?.duration ? Number(json.format.duration) : null;
  const rate = audio?.sample_rate ? Number(audio.sample_rate) : null;
  return {
    width: video?.width ?? null,
    height: video?.height ?? null,
    videoCodec: video?.codec_name ?? null,
    audioCodec: audio?.codec_name ?? null,
    durationSec: duration !== null && Number.isFinite(duration) ? duration : null,
    sampleRate: rate !== null && Number.isFinite(rate) ? rate : null,
  };
}

const filterCache = new Map<string, Promise<boolean>>();

/** Whether the local ffmpeg build has the named audio filter (cached per process). */
export function ffmpegHasFilter(name: string): Promise<boolean> {
  let p = filterCache.get(name);
  if (!p) {
    p = run('ffmpeg', ['-hide_banner', '-filters']).then(
      ({ stdout }) => stdout.split('\n').some((l) => l.trim().split(/\s+/)[1] === name),
      () => false,
    );
    filterCache.set(name, p);
  }
  return p;
}

function assertFactor(factor: number): void {
  if (!Number.isFinite(factor) || factor < 0.5 || factor > 2) throw new RangeError(`invalid tempo factor ${factor}`);
}

/**
 * D-05 (RESEARCH Pattern 8): the -af filter for a pitch-preserving speed-up. Factor 1.0 only resamples.
 *   atempo:     aresample=48000,atempo=F
 *   rubberband: aresample=48000,rubberband=tempo=F:pitchq=quality:transients=mixed:formant=preserved
 */
export function tempoFilter(factor: number, engine: TempoEngine): string {
  assertFactor(factor);
  if (factor === 1) return 'aresample=48000';
  const f = String(Math.round(factor * 1000) / 1000);
  if (engine === 'rubberband') return `aresample=48000,rubberband=tempo=${f}:pitchq=quality:transients=mixed:formant=preserved`;
  return `aresample=48000,atempo=${f}`;
}

/**
 * Speed `input` up by `factor` into a 48 kHz mono 16-bit WAV at `output` (written to <output>.tmp.wav, then
 * renamed). 'rubberband' without the filter in the local ffmpeg is an error naming the engine.
 */
export async function timeStretch(input: string, output: string, factor: number, engine: TempoEngine): Promise<void> {
  const filter = tempoFilter(factor, engine);
  if (factor !== 1 && engine === 'rubberband' && !(await ffmpegHasFilter('rubberband'))) {
    throw new Error('tempo engine rubberband is not available in this ffmpeg build (use audio.speed.engine: atempo)');
  }
  const tmp = `${output}.tmp.wav`;
  try {
    await run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', input, '-af', filter, '-ac', '1', '-c:a', 'pcm_s16le', tmp]);
    await rename(tmp, output);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

export interface LoudnessResult {
  /** EBU R128 integrated loudness (LUFS). -Infinity for silence. */
  integratedLufs: number;
  /** True peak (dBTP). -Infinity for silence. */
  truePeakDb: number;
}

function parseLevel(s: string | undefined): number | null {
  if (s === undefined) return null;
  if (/^-?inf$/i.test(s)) return -Infinity;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * D-19: integrated loudness and true peak of the first audio stream via `ebur128=peak=true`
 * (the Summary block's "I:" and "Peak:" lines; the last occurrence wins).
 */
export async function measureLoudness(file: string): Promise<LoudnessResult> {
  const { stderr } = await run('ffmpeg', [
    '-hide_banner',
    '-nostats',
    '-i',
    file,
    '-map',
    '0:a:0',
    '-filter:a',
    'ebur128=peak=true',
    '-f',
    'null',
    '-',
  ]);
  const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
  const i = parseLevel(/\bI:\s+(-?(?:inf|[\d.]+))\s+LUFS/i.exec(summary)?.[1]);
  const p = parseLevel(/\bPeak:\s+(-?(?:inf|[\d.]+))\s+dBFS/i.exec(summary)?.[1]);
  if (i === null || p === null) throw new Error('could not parse ebur128 summary');
  return { integratedLufs: i, truePeakDb: p };
}

/** Container-level metadata tags (lower-cased keys), e.g. title / artist of an MP3. */
export async function probeTags(file: string): Promise<Record<string, string>> {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format_tags', '-of', 'json', file]);
  const tags = (JSON.parse(stdout) as { format?: { tags?: Record<string, unknown> } }).format?.tags ?? {};
  return Object.fromEntries(Object.entries(tags).map(([k, v]) => [k.toLowerCase(), String(v)]));
}
