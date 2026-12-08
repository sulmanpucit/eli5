import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_STYLE, beatRanges, type Caption, type RenderProps } from '@eli5/core';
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

/** RenderProps v2 for two beats (a title card and a diagram scene) over the 12 fixture words. */
function fixtureProps(): RenderProps {
  const captions = fixtureCaptions();
  const script = { beats: [{ id: 'b1', narration: WORDS.slice(0, 5).join(' ') }, { id: 'b2', narration: WORDS.slice(5).join(' ') }] };
  const [r1, r2] = beatRanges(script, captions, 5000);
  const beat = { cast: [], diagram: null, itemCuesMs: [], cutaway: null, emphasisMs: null };
  return {
    fps: 30,
    durationMs: 5000,
    audioFile: null,
    captions,
    captionPaging: { mode: 'sentence', windowMs: 1400, minWords: 3, maxWords: 5 },
    hiddenUntilMs: 0,
    beats: [
      { ...beat, ...r1!, id: 'b1', role: 'hook', scene: 'title_card', renderer: '3d', narration: script.beats[0]!.narration, emphasis: 'blue' },
      { ...beat, ...r2!, id: 'b2', role: 'reveal', scene: 'process_flow', renderer: 'diagram2d', narration: script.beats[1]!.narration, emphasis: 'scatters' },
    ],
    style: DEFAULT_STYLE,
    icons: {},
    clips: {},
  };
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
        render: { gl: 'auto', concurrency: 2, x264Preset: 'veryfast', jpegQuality: 80 },
        props: fixtureProps(),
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
