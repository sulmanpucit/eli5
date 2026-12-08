import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import pino from 'pino';
import { renderStill, selectComposition } from '@remotion/renderer';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_STYLE, RenderPropsSchema, beatRanges, type Caption, type RenderBeat, type RenderProps } from '@eli5/core';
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

/**
 * 03-06: one beat of each of the 7 scene types, with diagram data the way the writer emits it. Every
 * template must draw something non-flat from this data alone.
 */
const ALL_BEATS: Array<{ id: string; role: RenderBeat['role']; scene: RenderBeat['scene']; words: string; emphasis: string; cast: string[]; diagram: RenderBeat['diagram'] }> = [
  { id: 'b1', role: 'hook', scene: 'title_card', words: 'Why is the sky blue?', emphasis: 'blue', cast: [], diagram: null },
  { id: 'b2', role: 'picture', scene: 'analogy_scene', words: 'Picture sunlight as a crowd of runners racing down', emphasis: 'runners', cast: ['sunbeam', 'airBit', 'drop', 'rainbow'], diagram: null },
  {
    id: 'b3',
    role: 'question',
    scene: 'labeled_diagram',
    words: 'Sunlight is a mix of every colour at once',
    emphasis: 'every colour',
    cast: ['sunbeam', 'rainbow'],
    diagram: { subject: 'sunbeam', items: [{ label: 'Red', value: null, cast: null }, { label: 'Blue', value: null, cast: null }, { label: 'Every colour', value: null, cast: 'rainbow' }] },
  },
  {
    id: 'b4',
    role: 'reveal',
    scene: 'process_flow',
    words: 'Light enters the air, hits tiny bits, scatters, then reaches your eyes',
    emphasis: 'scatters',
    cast: ['sunbeam', 'airBit', 'eyes'],
    diagram: {
      subject: null,
      items: [
        { label: 'Light enters', value: null, cast: 'sunbeam' },
        { label: 'Hits air bits', value: null, cast: 'airBit' },
        { label: 'Scatters', value: null, cast: null },
        { label: 'Your eyes', value: null, cast: 'eyes' },
      ],
    },
  },
  {
    id: 'b5',
    role: 'wow',
    scene: 'comparison',
    words: 'Blue bounces five times more than red does',
    emphasis: 'five times',
    cast: ['drop'],
    diagram: { subject: null, items: [{ label: 'Red', value: '1x', cast: null }, { label: 'Blue', value: '5x', cast: 'drop' }] },
  },
  {
    id: 'b6',
    role: 'wrong_guess',
    scene: 'scale_zoom',
    words: 'Zoom from the whole sky down to one tiny air bit',
    emphasis: 'tiny',
    cast: ['earth', 'airBit'],
    diagram: { subject: 'earth', items: [{ label: 'Whole sky', value: null, cast: 'earth' }, { label: 'A cloud', value: null, cast: 'cloud' }, { label: 'Air bit', value: '1 billionth', cast: 'airBit' }] },
  },
  { id: 'b7', role: 'close', scene: 'character_moment', words: 'So the blue light fills the whole sky for you', emphasis: 'blue light', cast: ['sunbeam'], diagram: null },
];

function allScenesProps(): RenderProps {
  const words = ALL_BEATS.flatMap((b) => b.words.split(' '));
  const caps: Caption[] = words.map((w, i) => ({ text: (i === 0 ? '' : ' ') + w, startMs: i * 400, endMs: i * 400 + 380, timestampMs: null, confidence: null }));
  const durationMs = words.length * 400 + 800;
  const ranges = beatRanges({ beats: ALL_BEATS.map((b) => ({ id: b.id, narration: b.words })) }, caps, durationMs);
  const beats = ALL_BEATS.map((b, i) => {
    const r = ranges[i]!;
    const n = b.diagram?.items.length ?? 0;
    const span = r.speechEndMs - r.startMs;
    const ew = b.words.split(' ').findIndex((w) => w.toLowerCase().startsWith(b.emphasis.split(' ')[0]!.toLowerCase()));
    return {
      ...r,
      id: b.id,
      role: b.role,
      scene: b.scene,
      renderer: b.diagram ? 'diagram2d' : '3d',
      narration: b.words,
      emphasis: b.emphasis,
      emphasisMs: ew < 0 ? null : caps[r.firstWord + ew]!.startMs,
      cast: b.cast.map((id) => ({ id, label: id === 'airBit' ? 'Air bit' : id[0]!.toUpperCase() + id.slice(1) })),
      diagram: b.diagram,
      itemCuesMs: Array.from({ length: n }, (_, k) => Math.round(r.startMs + 300 + (span * 0.8 * k) / Math.max(1, n))),
      cutaway: null,
    };
  });
  return RenderPropsSchema.parse({
    fps: FPS,
    durationMs,
    audioFile: null,
    captions: caps,
    captionPaging: { mode: 'sentence', windowMs: 1400, minWords: 3, maxWords: 5 },
    hiddenUntilMs: 2000,
    beats,
    style: DEFAULT_STYLE,
    icons: resolveCastIcons([
      { id: 'sunbeam', emoji: '☀️' },
      { id: 'airBit', emoji: '🫧' },
      { id: 'drop', emoji: '💧' },
      { id: 'rainbow', emoji: '🌈' },
      { id: 'eyes', emoji: '👀' },
      { id: 'earth', emoji: '🌍' },
      { id: 'cloud', emoji: '☁️' },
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

/** Mean RGB of a region of a still. */
async function regionMeanRgb(png: string, crop: { x: number; y: number; w: number; h: number }): Promise<[number, number, number]> {
  const vf = `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},scale=${Math.round(crop.w / 4)}:${Math.round(crop.h / 4)},format=rgb24`;
  const { stdout } = await execFileAsync('ffmpeg', ['-v', 'error', '-i', png, '-vf', vf, '-f', 'rawvideo', '-'], {
    encoding: 'buffer',
    maxBuffer: 64 * 1024 * 1024,
  });
  const px = stdout as Buffer;
  const sum = [0, 0, 0];
  for (let i = 0; i < px.length; i++) sum[i % 3]! += px[i]!;
  const n = px.length / 3;
  return [sum[0]! / n, sum[1]! / n, sum[2]! / n];
}

/** runs/stills at the repo root (gitignored): every scene still is kept there for review. */
const STILLS_DIR = path.resolve(import.meta.dirname, '../../../runs/stills');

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

  async function still(name: string, ms: number, inputProps: RenderProps = props, frameOverride?: number): Promise<string> {
    const composition = await selectComposition({ serveUrl, id: COMPOSITION_ID, inputProps, chromiumOptions });
    const output = path.join(jobDir, `${name}.png`);
    const frame = frameOverride ?? Math.round((ms / 1000) * FPS);
    await renderStill({ composition, serveUrl, output, frame, inputProps, chromiumOptions, imageFormat: 'png', licenseKey: 'free-license' });
    // Every still is kept in runs/stills for review; ELI5_STILLS_DIR=<dir> keeps a second copy.
    await mkdir(STILLS_DIR, { recursive: true });
    await copyFile(output, path.join(STILLS_DIR, `${name}.png`));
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
      // 3500 ms: after both item cues and before the paper wipe into b3 (which starts 6 frames early).
      const png = await still('diagram', 3500);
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

  // 03-06: one still per scene type (7), each late in its beat so every item has appeared.
  const all = allScenesProps();
  for (const beat of all.beats) {
    it(
      `scene ${beat.id} ${beat.scene} renders non-flat from its beat data`,
      async () => {
        const at = beat.startMs + Math.max(400, (beat.speechEndMs - beat.startMs) * 0.75);
        const png = await still(`scene-${beat.id}-${beat.scene}`, at, all);
        expect(await regionStddev(png, { x: 0, y: 0, w: 1080, h: 1920 })).toBeGreaterThan(8);
        // The upper key-content area (above the middle captions) carries the scene itself.
        expect(await regionStddev(png, { x: 60, y: 240, w: 840, h: 860 })).toBeGreaterThan(8);
      },
      300_000,
    );
  }

  it(
    'a beat boundary is covered by the palette paper wipe (no crossfade)',
    async () => {
      const b2 = all.beats[1]!;
      const frame = Math.round((b2.startMs / 1000) * FPS);
      const png = await still('wipe-b1-b2', 0, all, frame);
      const [r, g, b] = await regionMeanRgb(png, { x: 100, y: 600, w: 880, h: 400 });
      const hex = all.style.palette.accent1;
      const want = [1, 3, 5].map((o) => parseInt(hex.slice(o, o + 2), 16));
      expect(Math.abs(r - want[0]!)).toBeLessThan(20);
      expect(Math.abs(g - want[1]!)).toBeLessThan(20);
      expect(Math.abs(b - want[2]!)).toBeLessThan(20);
    },
    300_000,
  );
});
