import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { ffmpegHasFilter, tempoFilter, timeStretch, type TempoEngine } from './audio/ffmpeg.js';

export interface VoiceSampleOptions {
  input: string;
  factors: number[];
  engines: TempoEngine[];
  outDir: string;
}

export interface VoiceSampleReport {
  written: string[];
  /** Engines missing from the local ffmpeg, with the exact filter to run elsewhere (e.g. in Docker). */
  skipped: Array<{ engine: TempoEngine; factor: string; filter: string }>;
}

const ENGINES: readonly TempoEngine[] = ['atempo', 'rubberband'];

/** Parse "1.00,1.05" into factors (each 0.9-1.2, the audio.speed range). */
export function parseFactors(raw: string): number[] {
  const out = raw.split(',').map((s) => s.trim()).filter(Boolean).map(Number);
  if (out.length === 0 || out.some((f) => !Number.isFinite(f) || f < 0.9 || f > 1.2)) {
    throw new Error(`--factors must be comma-separated numbers between 0.9 and 1.2 (got "${raw}")`);
  }
  return out;
}

export function parseEngines(raw: string): TempoEngine[] {
  const out = raw.split(',').map((s) => s.trim()).filter(Boolean);
  const bad = out.filter((e) => !ENGINES.includes(e as TempoEngine));
  if (out.length === 0 || bad.length > 0) throw new Error(`--engines must be atempo and/or rubberband (got "${raw}")`);
  return out as TempoEngine[];
}

/**
 * D-05: labelled speed-up samples of an existing narration (no network, no paid call). Writes
 * chris-<engine>-<factor>.wav for engines the local ffmpeg has; reports the others as skipped with
 * their filter string.
 */
export async function makeVoiceSamples(opts: VoiceSampleOptions): Promise<VoiceSampleReport> {
  await mkdir(opts.outDir, { recursive: true });
  const report: VoiceSampleReport = { written: [], skipped: [] };
  for (const engine of opts.engines) {
    const available = engine === 'atempo' || (await ffmpegHasFilter(engine));
    for (const factor of opts.factors) {
      const label = factor.toFixed(2);
      if (!available) {
        report.skipped.push({ engine, factor: label, filter: tempoFilter(factor, engine) });
        continue;
      }
      const file = path.join(opts.outDir, `chris-${engine}-${label}.wav`);
      await timeStretch(opts.input, file, factor, engine);
      report.written.push(file);
    }
  }
  return report;
}
