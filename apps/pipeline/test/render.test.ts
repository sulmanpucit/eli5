import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ThemeSchema, type Caption } from '@eli5/core';
import { renderVideo } from '../src/stages/render.js';
import { probe } from './helpers/ffprobe.js';

const WORDS = 'Why is the sky blue? Light hits tiny air bits and scatters'.split(' ');

/** 12 hand-made word captions at 400 ms/word with the leading-space rule (Pitfall 10). */
function fixtureCaptions(): Caption[] {
  return WORDS.map((w, i) => {
    const startMs = i * 400;
    const endMs = startMs + 400;
    return { text: (i === 0 ? '' : ' ') + w, startMs, endMs, timestampMs: startMs + 200, confidence: null };
  });
}

describe('renderVideo', () => {
  let jobDir: string;

  beforeAll(async () => {
    jobDir = await mkdtemp(path.join(os.tmpdir(), 'eli5-render-'));
  });

  afterAll(async () => {
    if (jobDir) await rm(jobDir, { recursive: true, force: true });
  });

  it(
    'renders fixture props to a 1080x1920 H.264 MP4',
    async () => {
      expect(fixtureCaptions()).toHaveLength(12);
      const res = await renderVideo({
        jobDir,
        logger: pino({ level: 'silent' }),
        props: {
          hook: 'Why is the sky blue?',
          audioFile: null,
          captions: fixtureCaptions(),
          durationMs: 5000,
          theme: ThemeSchema.parse({}),
        },
      });
      // The render writes the voice-only master; the mix stage writes video.mp4 next to it.
      expect(res.videoPath).toBe(path.join(jobDir, 'video.voice.mp4'));
      expect(existsSync(res.videoPath)).toBe(true);
      expect(res.bundleMs).toBeGreaterThanOrEqual(0);
      expect(res.renderMs).toBeGreaterThan(0);

      const info = await probe(res.videoPath);
      expect(info.width).toBe(1080);
      expect(info.height).toBe(1920);
      expect(info.videoCodec).toBe('h264');
    },
    300_000,
  );
});
