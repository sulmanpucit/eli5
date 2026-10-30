import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Caption, FakeTtsConfigSchema, TtsProvider, TtsResult } from '@eli5/core';
import type { z } from 'zod';
import { writeWav } from './wav.js';

type FakeTtsConfig = z.infer<typeof FakeTtsConfigSchema>;

const SAMPLE_RATE = 24000;
const BLIP_MS = 120;
const BLIP_HZ = 220;
const FADE_MS = 15;
const AMPLITUDE = 0.25 * 32767;

/**
 * Deterministic fake narration: msPerWord per word, a soft 220 Hz blip at each word start so the
 * video is audibly synced, and Caption[] with the leading-space rule (Pitfall 10).
 */
export function createFakeTtsProvider(cfg: FakeTtsConfig): TtsProvider {
  const msPerWord = cfg.msPerWord;
  return {
    async synthesize({ text, outDir }): Promise<TtsResult> {
      const words = text.split(/\s+/).filter(Boolean);
      const captions: Caption[] = words.map((w, i) => {
        const startMs = i * msPerWord;
        const endMs = startMs + msPerWord;
        return { text: (i === 0 ? '' : ' ') + w, startMs, endMs, timestampMs: (startMs + endMs) / 2, confidence: null };
      });

      const totalMs = Math.max(words.length * msPerWord, msPerWord);
      const samples = new Int16Array(Math.ceil((totalMs / 1000) * SAMPLE_RATE));
      const blipLen = Math.round((BLIP_MS / 1000) * SAMPLE_RATE);
      const fadeLen = Math.round((FADE_MS / 1000) * SAMPLE_RATE);
      for (const c of captions) {
        const start = Math.round((c.startMs / 1000) * SAMPLE_RATE);
        for (let j = 0; j < blipLen && start + j < samples.length; j++) {
          const env = Math.min(1, j / fadeLen, (blipLen - j) / fadeLen);
          samples[start + j] = Math.round(AMPLITUDE * env * Math.sin((2 * Math.PI * BLIP_HZ * j) / SAMPLE_RATE));
        }
      }

      await mkdir(outDir, { recursive: true });
      const audioFile = 'narration.wav';
      await writeFile(path.join(outDir, audioFile), writeWav(samples, SAMPLE_RATE));
      return { audioFile, captions, provider: 'fake', voice: 'fake-blip' };
    },
  };
}
