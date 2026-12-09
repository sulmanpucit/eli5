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
  /** Audio channel count of the first audio stream (WR-02). */
  channels: number | null;
  /** VID-06: r_frame_rate of the first video stream, e.g. "30/1". */
  frameRate: string | null;
  /** VID-06: pixel format of the first video stream, e.g. "yuv420p". */
  pixFmt: string | null;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  sample_rate?: string;
  channels?: number;
  r_frame_rate?: string;
  pix_fmt?: string;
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
    channels: audio?.channels ?? null,
    frameRate: video?.r_frame_rate ?? null,
    pixFmt: video?.pix_fmt ?? null,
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
  const i = parseLevel(summary.match(/\bI:\s+(-?(?:inf|[\d.]+))\s+LUFS/i)?.[1]);
  const p = parseLevel(summary.match(/\bPeak:\s+(-?(?:inf|[\d.]+))\s+dBFS/i)?.[1]);
  if (i === null || p === null) throw new Error('could not parse ebur128 summary');
  return { integratedLufs: i, truePeakDb: p };
}

/** Container-level metadata tags (lower-cased keys), e.g. title / artist of an MP3. */
export async function probeTags(file: string): Promise<Record<string, string>> {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format_tags', '-of', 'json', file]);
  const tags = (JSON.parse(stdout) as { format?: { tags?: Record<string, unknown> } }).format?.tags ?? {};
  return Object.fromEntries(Object.entries(tags).map(([k, v]) => [k.toLowerCase(), String(v)]));
}

/** D-16: music gain so the bed sits `underDb` below the voice: voiceLufs - underDb - musicLufs. */
export function musicGainDb(voiceLufs: number, musicLufs: number, underDb: number): number {
  return Math.round((voiceLufs - underDb - musicLufs) * 10) / 10;
}

export interface MixSettings {
  fadeInSec: number;
  fadeOutSec: number;
  targetLufs: number;
  limiterDb: number;
  lufsTolerance: number;
  /** WR-07: true-peak ceiling (dBTP) of the shipped file. */
  truePeakDb: number;
}

export interface MixMusicInput {
  /** Voice-only render (video.voice.mp4); only its video stream is used (copied). */
  video: string;
  /** Narration WAV (the voice input; never the AAC inside the video). null = silent video. */
  narration: string | null;
  track: { file: string; startSec: number; gainDb: number } | null;
  /** Probed video duration; the output audio is exactly this long. */
  durationSec: number;
  mix: MixSettings;
  /** Final MP4 (written to <out>.tmp.mp4, then renamed). */
  out: string;
}

export interface MixMusicResult extends LoudnessResult {
  /** Mastering passes used (1..MAX_MASTER_PASSES). */
  passes: number;
  masterGainDb: number;
  /** WR-01 / WR-07: the shipped file is within targetLufs +/- lufsTolerance and at or under truePeakDb (false for silence). */
  withinTarget: boolean;
}

/** WR-01: mastering passes cap (each pass re-limits, re-encodes and re-measures the final MP4). */
export const MAX_MASTER_PASSES = 5;
/** First-step estimate of dB loudness gained per dB of gain through the limiter (secant after). */
const INITIAL_LIMITER_SLOPE = 0.9;

const fmt = (n: number): string => String(Math.round(n * 1000) / 1000);

function assertNum(name: string, n: number): void {
  if (!Number.isFinite(n)) throw new RangeError(`invalid ${name}: ${n}`);
}

/**
 * AUD-04 / D-16 / D-19 (RESEARCH Pattern 10, Pitfalls 6-8). T-02-19: execFile argument arrays only;
 * every number in a filter string is validated first.
 *   Pass 1 (premaster): voice padded to D, split as sidechain key; the bed trimmed to D, gained, faded
 *     in/out and sidechain-ducked under the voice; amix without normalization.
 *   Pass 2 (master): gain to targetLufs, 4x-oversampled alimiter at limiterDb (auto-level OFF), back to
 *     48 kHz, then mux (video stream copied, stereo AAC 192k 48 kHz, +faststart; WR-02).
 *   WR-01: the muxed MP4 is measured and the master re-run with a secant-corrected gain until it is
 *     within lufsTolerance / 2 of targetLufs or MAX_MASTER_PASSES is reached; withinTarget reports
 *     whether the shipped file is inside targetLufs +/- lufsTolerance.
 *   WR-07: a true peak above mix.truePeakDb lowers the limiter by the overshoot and re-masters.
 */
export async function mixMusic({ video, narration, track, durationSec: D, mix, out }: MixMusicInput): Promise<MixMusicResult> {
  for (const [k, v] of Object.entries({ D, ...mix, startSec: track?.startSec ?? 0, gainDb: track?.gainDb ?? 0 })) assertNum(k, v);
  if (D <= 0) throw new RangeError(`invalid duration ${D}`);
  const premaster = `${out}.premaster.wav`;
  const master = `${out}.master.wav`;
  const tmpMp4 = `${out}.tmp.mp4`;
  const q = ['-y', '-hide_banner', '-loglevel', 'error'];
  try {
    // WR-02: the shipped audio is stereo. The mono narration is upmixed (same signal on both channels)
    // and the bed keeps its stereo image; without an explicit layout amix would settle on mono.
    const voiceIn = narration ? ['-i', narration] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'];
    const voice = `[0:a]aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${fmt(D)},atrim=0:${fmt(D)}`;
    let args: string[];
    if (track) {
      const fadeOutStart = Math.max(0, D - mix.fadeOutSec);
      const graph = [
        `${voice},asplit=2[v][vk]`,
        `[1:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${fmt(D)},asetpts=N/SR/TB,volume=${fmt(track.gainDb)}dB,` +
          `afade=t=in:d=${fmt(mix.fadeInSec)},afade=t=out:st=${fmt(fadeOutStart)}:d=${fmt(mix.fadeOutSec)}[m]`,
        '[m][vk]sidechaincompress=threshold=0.03:ratio=4:attack=30:release=500:makeup=1[md]',
        '[v][md]amix=inputs=2:normalize=0:duration=first[a]',
      ].join(';');
      args = [...q, ...voiceIn, '-ss', fmt(track.startSec), '-i', track.file, '-filter_complex', graph];
    } else {
      args = [...q, ...voiceIn, '-filter_complex', `${voice}[a]`];
    }
    await run('ffmpeg', [...args, '-map', '[a]', '-t', fmt(D), '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2', premaster]);

    const pre = await measureLoudness(premaster);
    let limiterDb = mix.limiterDb;
    // Silence (or near-silence) is not gained up.
    let gain = Number.isFinite(pre.integratedLufs) && pre.integratedLufs > -60 ? mix.targetLufs - pre.integratedLufs : 0;
    let passes = 0;
    let final: LoudnessResult = pre;
    let prev: { gain: number; lufs: number } | null = null;
    // WR-01: iterate to convergence (bounded) and measure the encoded AAC that actually ships, not the
    // intermediate WAV. The limiter eats part of every gain increase, so the step uses the measured
    // slope (secant) instead of assuming 1 dB in = 1 dB out.
    for (;;) {
      passes++;
      const limit = fmt(Math.pow(10, limiterDb / 20));
      const filter = `volume=${fmt(gain)}dB,aresample=192000,alimiter=limit=${limit}:attack=5:release=50:level=0,aresample=48000`;
      await run('ffmpeg', [...q, '-i', premaster, '-af', filter, '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2', master]);
      await run('ffmpeg', [
        ...q, '-i', video, '-i', master,
        '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
        '-movflags', '+faststart', tmpMp4,
      ]);
      final = await measureLoudness(tmpMp4);
      const miss = mix.targetLufs - final.integratedLufs;
      // WR-07: the AAC encode can overshoot the limiter; a true peak above the ceiling lowers the
      // limiter by the overshoot (plus a margin) and re-masters.
      const peakOver = final.truePeakDb - mix.truePeakDb;
      const loudOk = !Number.isFinite(miss) || Math.abs(miss) <= mix.lufsTolerance / 2 || gain === 0;
      if (passes >= MAX_MASTER_PASSES || (loudOk && !(peakOver > 0))) break;
      if (peakOver > 0) {
        limiterDb -= peakOver + 0.2;
        // Lowering the ceiling changes the gain/loudness curve; restart the secant from here.
        prev = null;
        continue;
      }
      let slope = INITIAL_LIMITER_SLOPE;
      if (prev && prev.gain !== gain) slope = (final.integratedLufs - prev.lufs) / (gain - prev.gain);
      slope = Math.min(1, Math.max(0.3, Number.isFinite(slope) ? slope : INITIAL_LIMITER_SLOPE));
      prev = { gain, lufs: final.integratedLufs };
      gain += miss / slope;
    }

    await rename(tmpMp4, out);
    const withinTarget =
      Number.isFinite(final.integratedLufs) && Math.abs(mix.targetLufs - final.integratedLufs) <= mix.lufsTolerance && final.truePeakDb <= mix.truePeakDb;
    return { ...final, passes, masterGainDb: Math.round(gain * 10) / 10, withinTarget };
  } finally {
    await Promise.all([premaster, master, tmpMp4].map((f) => rm(f, { force: true })));
  }
}

// ---------------------------------------------------------------------------------------------------
// VID-06 / D-18 QA detectors (RESEARCH Pattern 7). T-03-09: argument arrays only, every interpolated
// number checked with assertNum, output names come from code. T-03-11: every detector run passes
// -nostdin (without a TTY ffmpeg otherwise waits on stdin and hangs).
// ---------------------------------------------------------------------------------------------------

export interface VideoDetectConfig {
  black: { minSec: number; pixTh: number; picTh: number };
  freeze: { noise: number; minSec: number };
}

export interface TimeInterval {
  start: number;
  /** null when the detector reported a start but no end (runs to the end of the file). */
  end: number | null;
}

export interface VideoDetectResult {
  /** blackdetect intervals (seconds). */
  black: TimeInterval[];
  /** freezedetect intervals (seconds). */
  freezes: TimeInterval[];
}

const nums = (re: RegExp, text: string): number[] => [...text.matchAll(re)].map((m) => Number(m[1]));

/** Pair start/end values in order; a trailing start without an end gets end null. */
function pairIntervals(starts: number[], ends: number[]): TimeInterval[] {
  return starts.map((start, i) => ({ start, end: ends[i] ?? null }));
}

/** blackdetect + freezedetect in one decode pass over the first video stream. */
export async function detectVideo(file: string, cfg: VideoDetectConfig): Promise<VideoDetectResult> {
  const { black, freeze } = cfg;
  for (const [k, v] of Object.entries({ ...black, freezeNoise: freeze.noise, freezeMinSec: freeze.minSec })) assertNum(k, v);
  const vf =
    `blackdetect=d=${fmt(black.minSec)}:pic_th=${fmt(black.picTh)}:pix_th=${fmt(black.pixTh)},` +
    `freezedetect=n=${fmt(freeze.noise)}:d=${fmt(freeze.minSec)}`;
  const { stderr } = await run('ffmpeg', ['-nostdin', '-hide_banner', '-nostats', '-i', file, '-map', '0:v:0', '-vf', vf, '-an', '-f', 'null', '-']);
  const blackIntervals = [...stderr.matchAll(/black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)/g)].map((m) => ({
    start: Number(m[1]),
    end: Number(m[2]),
  }));
  const freezes = pairIntervals(nums(/freeze_start:\s*([\d.]+)/g, stderr), nums(/freeze_end:\s*([\d.]+)/g, stderr));
  return { black: blackIntervals, freezes };
}

export interface SilenceDetectConfig {
  noiseDb: number;
  minSilenceSec: number;
}

export interface SpeechOnsetsResult {
  /** Speech onsets (seconds): silence_end values, without the one at end of file. */
  onsets: number[];
  /** Silence intervals (seconds); a silence running to the end of the file ends at durationSec. */
  silences: Array<{ start: number; end: number }>;
  /** Probed duration of the file (seconds). */
  durationSec: number;
}

/** A silence_end this close to the end of the file is the EOF row, not a speech onset. */
const EOF_EPSILON_SEC = 0.05;

/** silencedetect on the first audio stream: speech onsets and silence intervals. */
export async function speechOnsets(file: string, cfg: SilenceDetectConfig): Promise<SpeechOnsetsResult> {
  assertNum('noiseDb', cfg.noiseDb);
  assertNum('minSilenceSec', cfg.minSilenceSec);
  const durationSec = (await probe(file)).durationSec;
  if (durationSec === null) throw new Error('could not probe the media duration');
  const { stderr } = await run('ffmpeg', [
    '-nostdin', '-hide_banner', '-nostats', '-i', file, '-map', '0:a:0',
    '-af', `silencedetect=n=${fmt(cfg.noiseDb)}dB:d=${fmt(cfg.minSilenceSec)}`, '-f', 'null', '-',
  ]);
  const silences = pairIntervals(nums(/silence_start:\s*(-?[\d.]+)/g, stderr), nums(/silence_end:\s*([\d.]+)/g, stderr)).map((s) => ({
    start: Math.max(0, s.start),
    end: s.end ?? durationSec,
  }));
  const onsets = silences.map((s) => s.end).filter((t) => t < durationSec - EOF_EPSILON_SEC);
  return { onsets, silences, durationSec };
}

/** Run ffmpeg writing <out>.tmp.<ext> (args end just before the output), then rename it to `out`. */
async function writeVia(out: string, ext: string, args: string[]): Promise<void> {
  const tmp = `${out}.tmp.${ext}`;
  try {
    await run('ffmpeg', [...args, tmp]);
    await rename(tmp, out);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

/** One JPEG frame at `sec` (D-17 QA frame grab). */
export async function grabFrame(file: string, sec: number, out: string): Promise<void> {
  assertNum('sec', sec);
  if (sec < 0) throw new RangeError(`invalid frame time ${sec}`);
  await writeVia(out, 'jpg', ['-nostdin', '-y', '-hide_banner', '-loglevel', 'error', '-ss', fmt(sec), '-i', file, '-frames:v', '1', '-q:v', '3']);
}

/** cols x rows contact sheet of evenly spaced frames, 270 px wide each (port of spike03 verify.sh). */
export async function contactSheet(file: string, out: string, cols = 6, rows = 2): Promise<void> {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1 || cols * rows > 100) {
    throw new RangeError(`invalid contact sheet grid ${cols}x${rows}`);
  }
  const durationSec = (await probe(file)).durationSec;
  if (durationSec === null || !(durationSec > 0)) throw new Error('could not probe the video duration');
  const rate = (cols * rows) / durationSec;
  assertNum('rate', rate);
  await writeVia(out, 'jpg', [
    '-nostdin', '-y', '-hide_banner', '-loglevel', 'error', '-i', file,
    '-vf', `fps=${String(Math.round(rate * 1e6) / 1e6)},scale=270:-2,tile=${cols}x${rows}`, '-frames:v', '1', '-q:v', '4',
  ]);
}

// ---------------------------------------------------------------------------------------------------
// VID-03 / T-03-30: stock cutaway clips. The downloaded file is untrusted: its codec is checked with
// ffprobe first, then it is re-encoded with system ffmpeg (execFile arrays, numbers checked) so the
// composition only ever decodes our own H.264 output.
// ---------------------------------------------------------------------------------------------------

/** Video codecs a downloaded stock clip may use (anything else is rejected before it is decoded further). */
export const ACCEPTED_CLIP_CODECS = ['h264', 'hevc', 'vp9'] as const;

/** ffprobe the first video stream; throws unless it is h264, hevc or vp9 with dimensions. */
export async function probeVideoCodec(file: string): Promise<ProbeResult & { videoCodec: string }> {
  let p: ProbeResult;
  try {
    p = await probe(file);
  } catch (e) {
    throw new Error(`clip probe failed: ${(e as Error).message.slice(0, 300)}`);
  }
  const codec = p.videoCodec;
  if (codec === null) throw new Error('clip has no video stream');
  if (!(ACCEPTED_CLIP_CODECS as readonly string[]).includes(codec)) throw new Error(`clip video codec ${codec} is not accepted`);
  if (!(p.width && p.height)) throw new Error('clip has no video dimensions');
  return { ...p, videoCodec: codec };
}

export interface TranscodeClipOptions {
  /** Card size in pixels. */
  width: number;
  height: number;
  /** Seconds of footage kept from the start (the output gets 0.5 s extra). */
  seconds: number;
}

/**
 * Cover-crop `input` to width x height at 30 fps, first `seconds + 0.5` s, no audio, H.264 yuv420p
 * (veryfast, CRF 24, GOP 30). Written to <output>.tmp.mp4, then renamed.
 */
export async function transcodeClip(input: string, output: string, { width, height, seconds }: TranscodeClipOptions): Promise<void> {
  assertNum('width', width);
  assertNum('height', height);
  assertNum('seconds', seconds);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16 || width > 4096 || height > 4096) {
    throw new RangeError(`invalid clip size ${width}x${height}`);
  }
  if (!(seconds > 0) || seconds > 120) throw new RangeError(`invalid clip seconds ${seconds}`);
  await writeVia(output, 'mp4', [
    '-nostdin', '-y', '-hide_banner', '-loglevel', 'error',
    '-ss', '0', '-t', fmt(seconds + 0.5), '-i', input,
    '-map', '0:v:0',
    '-vf', `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=30`,
    '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-g', '30', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
  ]);
}
