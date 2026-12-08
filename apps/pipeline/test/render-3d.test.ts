import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import pino from 'pino';
import { renderStill, selectComposition } from '@remotion/renderer';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_STYLE, RenderPropsSchema, beatRanges, type Caption, type RenderProps } from '@eli5/core';
import { resolveCastIcons } from '../src/stages/icons.js';
import { COMPOSITION_ID, bundleComposition, resolveGl } from '../src/stages/render.js';

const execFileAsync = promisify(execFile);

const WORDS = 'Why is the sky blue? Sunlight hits tiny air bits. Blue bounces the most.'.split(' ');
const FPS = 30;

/** 14 word captions at 400 ms/word (leading-space rule). */
function captions(): Caption[] {
  return WORDS.map((w, i) => ({ text: (i === 0 ? '' : ' ') + w, startMs: i * 400, endMs: i * 400 + 380, timestampMs: null, confidence: null }));
}

/**
 * Three beats: a lite-3D analogy scene with no cast (so only the WebGL canvas can make the upper frame
 * non-flat), a labeled diagram (2D paper + mini-Pip) and a character moment with two cast stickers.
 */
function fixtureProps(): RenderProps {
  const caps = captions();
  const narr = [WORDS.slice(0, 5), WORDS.slice(5, 10), WORDS.slice(10)].map((w) => w.join(' '));
  const durationMs = 7000;
  const [r1, r2, r3] = beatRanges({ beats: narr.map((narration, i) => ({ id: `b${i + 1}`, narration })) }, caps, durationMs);
  const none = { cast: [], diagram: null, itemCuesMs: [], cutaway: null };
  return RenderPropsSchema.parse({
    fps: FPS,
    durationMs,
    audioFile: null,
    captions: caps,
    captionPaging: { mode: 'sentence', windowMs: 1400, minWords: 3, maxWords: 5 },
    hiddenUntilMs: 0,
    beats: [
      { ...none, ...r1!, id: 'b1', role: 'picture', scene: 'analogy_scene', renderer: '3d', narration: narr[0], emphasis: 'blue', emphasisMs: 1600 },
      {
        ...none,
        ...r2!,
        id: 'b2',
        role: 'reveal',
        scene: 'labeled_diagram',
        renderer: 'diagram2d',
        narration: narr[1],
        emphasis: 'tiny air bits',
        emphasisMs: 2800,
        cast: [
          { id: 'sunbeam', label: 'Sunbeam' },
          { id: 'airBit', label: 'Air bit' },
        ],
        diagram: {
          subject: 'sunbeam',
          items: [
            { label: 'Sunlight', value: null, cast: 'sunbeam' },
            { label: 'Tiny air bits', value: '5x', cast: 'airBit' },
          ],
        },
        itemCuesMs: [2000, 2600],
      },
      {
        ...none,
        ...r3!,
        id: 'b3',
        role: 'wow',
        scene: 'character_moment',
        renderer: '3d',
        narration: narr[2],
        emphasis: 'the most',
        emphasisMs: 5200,
        cast: [
          { id: 'sunbeam', label: 'Sunbeam' },
          { id: 'airBit', label: 'Air bit' },
        ],
      },
    ],
    style: DEFAULT_STYLE,
    icons: resolveCastIcons([
      { id: 'sunbeam', emoji: '☀️' },
      { id: 'airBit', emoji: '🫧' },
    ]),
    clips: {},
    threeDpr: 0.75,
  });
}

/** Grey-level standard deviation of a region of a still (ffmpeg crop + scale to raw 8-bit grey). */
async function regionStddev(png: string, crop: { x: number; y: number; w: number; h: number }): Promise<number> {
  const vf = `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},scale=${Math.round(crop.w / 4)}:${Math.round(crop.h / 4)},format=gray`;
  const { stdout } = await execFileAsync('ffmpeg', ['-v', 'error', '-i', png, '-vf', vf, '-f', 'rawvideo', '-'], {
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

// Pitfall 4 / T-03-16: a blank WebGL canvas shows only the background colour. These stills prove the
// configured gl backend draws the 3D island and the mini-Pip, and the diagram draws its paper shapes.
describe('render stills: 3D and diagram frames are not flat (Pitfall 4)', () => {
  let jobDir: string;
  let serveUrl: string;
  const props = fixtureProps();
  const chromiumOptions = { gl: resolveGl('auto'), enableMultiProcessOnLinux: true };

  beforeAll(async () => {
    jobDir = await mkdtemp(path.join(os.tmpdir(), 'eli5-stills-'));
    ({ serveUrl } = await bundleComposition(jobDir, pino({ level: 'silent' })));
  }, 300_000);

  afterAll(async () => {
    if (jobDir) await rm(jobDir, { recursive: true, force: true });
  });

  async function still(name: string, ms: number): Promise<string> {
    const composition = await selectComposition({ serveUrl, id: COMPOSITION_ID, inputProps: props, chromiumOptions });
    const output = path.join(jobDir, `${name}.png`);
    await renderStill({ composition, serveUrl, output, frame: Math.round((ms / 1000) * FPS), inputProps: props, chromiumOptions, imageFormat: 'png', licenseKey: 'free-license' });
    // Debug aid: ELI5_STILLS_DIR=<dir> keeps the stills for a visual check.
    const keep = process.env.ELI5_STILLS_DIR;
    if (keep) {
      await mkdir(keep, { recursive: true });
      await copyFile(output, path.join(keep, `${name}.png`));
    }
    return output;
  }

  it(
    'a 3D beat draws the island and Pip (upper frame, no DOM overlays there)',
    async () => {
      const png = await still('3d', 1200);
      // Above the middle caption band (y 1150+); the beat has no cast, so only WebGL can vary here.
      const sd = await regionStddev(png, { x: 0, y: 0, w: 1080, h: 1100 });
      expect(sd).toBeGreaterThan(8);
    },
    300_000,
  );

  it(
    'the labeled-diagram beat draws its paper diagram and the mini-Pip canvas',
    async () => {
      const png = await still('diagram', 3800);
      expect(await regionStddev(png, { x: 0, y: 0, w: 1080, h: 1920 })).toBeGreaterThan(8);
      // DEFAULT_STYLE (pipSide left, captions middle): miniPipBox('left', diagramArea('middle').y1) is
      // x 40-400, y 670-1110. Crop its inner part (Pip's body) so the check is about the WebGL canvas.
      expect(await regionStddev(png, { x: 100, y: 760, w: 240, h: 320 })).toBeGreaterThan(8);
    },
    300_000,
  );

  it(
    'a character moment shows cast stickers over the 3D scene',
    async () => {
      const png = await still('stickers', 6600);
      expect(await regionStddev(png, { x: 0, y: 0, w: 1080, h: 1920 })).toBeGreaterThan(8);
    },
    300_000,
  );
});
