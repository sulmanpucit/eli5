import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { MusicPickInput, MusicSource, MusicTrack } from '@eli5/core';
import { writeWav } from '../tts/wav.js';

const SAMPLE_RATE = 24000;
const MIN_SEC = 120;

/** A quiet, deterministic two-tone bed (A3 + E4 with a slow swell). */
export function fakeBedSamples(seconds: number): Int16Array {
  const n = Math.ceil(seconds * SAMPLE_RATE);
  const out = new Int16Array(n);
  const amp = 0.12 * 32767;
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE;
    const swell = 0.75 + 0.25 * Math.sin(2 * Math.PI * 0.25 * t);
    const v = 0.6 * Math.sin(2 * Math.PI * 220 * t) + 0.4 * Math.sin(2 * Math.PI * 329.63 * t);
    out[i] = Math.round(amp * swell * v);
  }
  return out;
}

export interface FakeMusicSourceInput {
  /** Absolute runs dir; the bed is written into <runsDir>/<seed = job id>/. */
  runsDir: string;
}

/**
 * FND-01: a fresh clone needs no committed tracks. Always returns the generated 'fake-bed' (it is the
 * only track, so the no-repeat rule cannot apply), long enough for the video.
 */
export function createFakeMusicSource({ runsDir }: FakeMusicSourceInput): MusicSource {
  return {
    async pick(input: MusicPickInput): Promise<MusicTrack> {
      const seconds = Math.max(MIN_SEC, Math.ceil(input.minDurationSec + 2));
      const dir = path.join(runsDir, input.seed);
      await mkdir(dir, { recursive: true });
      const filePath = path.join(dir, 'music-fake-bed.wav');
      await writeFile(filePath, writeWav(fakeBedSamples(seconds), SAMPLE_RATE));
      return {
        id: 'fake-bed',
        file: 'music/fake-bed.wav',
        title: 'Fake bed',
        artist: 'ELI5 test tones',
        source: 'generated',
        license: 'generated',
        attributionRequired: false,
        creditLine: null,
        durationSec: seconds,
        loudnessLufs: null,
        startSec: 0,
        allowedPlatforms: ['youtube'],
        filePath,
      };
    },
  };
}
