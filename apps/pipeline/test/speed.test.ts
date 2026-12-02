import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ffmpegHasFilter, probe, tempoFilter, timeStretch } from '../src/audio/ffmpeg.js';
import { makeVoiceSamples, parseEngines, parseFactors } from '../src/voice-sample.js';

const execFileAsync = promisify(execFile);

describe('tempoFilter (D-05)', () => {
  it('builds the atempo and rubberband filter strings', () => {
    expect(tempoFilter(1.06, 'atempo')).toBe('aresample=48000,atempo=1.06');
    expect(tempoFilter(1.06, 'rubberband')).toBe('aresample=48000,rubberband=tempo=1.06:pitchq=quality:transients=mixed:formant=preserved');
    expect(tempoFilter(1, 'atempo')).toBe('aresample=48000');
  });

  it('rejects a non-numeric or out-of-range factor (T-02-15)', () => {
    expect(() => tempoFilter(Number.NaN, 'atempo')).toThrow(RangeError);
    expect(() => tempoFilter(3, 'atempo')).toThrow(RangeError);
  });
});

describe('timeStretch with system ffmpeg', () => {
  let dir: string;
  let tone: string;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'eli5-speed-'));
    tone = path.join(dir, 'tone.wav');
    await execFileAsync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=24000:duration=10', '-ac', '1', tone]);
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('a 10.0 s WAV at 1.05 (atempo) becomes 9.52 s ± 0.05 at 48 kHz pcm_s16le, written atomically', async () => {
    const out = path.join(dir, 'fast.wav');
    await timeStretch(tone, out, 1.05, 'atempo');
    const info = await probe(out);
    expect(info.durationSec!).toBeGreaterThan(10 / 1.05 - 0.05);
    expect(info.durationSec!).toBeLessThan(10 / 1.05 + 0.05);
    expect(info.audioCodec).toBe('pcm_s16le');
    expect(info.sampleRate).toBe(48000);
    expect(readdirSync(dir).filter((f) => f.includes('.tmp'))).toEqual([]);
  });

  it('factor 1.0 only resamples', async () => {
    const out = path.join(dir, 'same.wav');
    await timeStretch(tone, out, 1, 'atempo');
    expect((await probe(out)).durationSec!).toBeCloseTo(10, 1);
  });

  it('rubberband without the filter is an error naming the engine', async () => {
    if (await ffmpegHasFilter('rubberband')) return; // the Docker image has it
    await expect(timeStretch(tone, path.join(dir, 'rb.wav'), 1.05, 'rubberband')).rejects.toThrow(/rubberband/);
  });

  it('voice-sample writes labelled atempo files and reports a missing rubberband as skipped', async () => {
    const out = path.join(dir, 'samples');
    const report = await makeVoiceSamples({ input: tone, factors: parseFactors('1.00,1.05'), engines: parseEngines('atempo,rubberband'), outDir: out });
    expect(report.written.map((f) => path.basename(f))).toEqual(
      (await ffmpegHasFilter('rubberband'))
        ? ['chris-atempo-1.00.wav', 'chris-atempo-1.05.wav', 'chris-rubberband-1.00.wav', 'chris-rubberband-1.05.wav']
        : ['chris-atempo-1.00.wav', 'chris-atempo-1.05.wav'],
    );
    for (const f of report.written) expect(existsSync(f)).toBe(true);
    if (!(await ffmpegHasFilter('rubberband'))) {
      expect(report.skipped).toEqual([
        { engine: 'rubberband', factor: '1.00', filter: 'aresample=48000' },
        { engine: 'rubberband', factor: '1.05', filter: tempoFilter(1.05, 'rubberband') },
      ]);
    }
  });

  it('voice-sample validates its options', () => {
    expect(() => parseFactors('1.5')).toThrow(/factors/);
    expect(() => parseFactors('x')).toThrow(/factors/);
    expect(() => parseEngines('sox')).toThrow(/engines/);
  });
});
