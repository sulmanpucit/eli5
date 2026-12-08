import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_STYLE, normWord, scriptToNarration, type Caption, type Script } from '@eli5/core';
import { buildRenderProps } from '../src/stages/props.js';
import { FALLBACK_ICON, iconNameFor, resolveCastIcons, resolveIcon } from '../src/stages/icons.js';
import { resolveGl } from '../src/stages/render.js';
import type { SpeedArtifact } from '../src/stages/speed.js';
import { makeTestDeps, type TestDeps } from './helpers/deps.js';
import { skyBlue } from './helpers/scripts.js';

/** Word captions 1:1 with the script narration (what alignCaptionsToScript guarantees), 300 ms per word. */
function captionsFor(script: Script): Caption[] {
  const words = scriptToNarration(script).split(/\s+/).filter((w) => normWord(w) !== '');
  return words.map((w, i) => ({ text: (i === 0 ? '' : ' ') + w, startMs: i * 300, endMs: i * 300 + 280, timestampMs: null, confidence: null }));
}

describe('icons (Fluent Emoji Flat, resolved in the pipeline)', () => {
  it('resolves 🧂 to the salt SVG body', () => {
    expect(iconNameFor('🧂')).toBe('salt');
    const icon = resolveIcon('🧂');
    expect(icon.body).toContain('<path');
    expect(icon.width).toBeGreaterThan(0);
    expect(icon.height).toBeGreaterThan(0);
  });

  it('resolves an emoji written with the FE0F variation selector (☀️)', () => {
    expect(iconNameFor('☀️')).toBe('sun');
  });

  it('falls back to "sparkles" for an unknown emoji', () => {
    expect(iconNameFor('x')).toBeNull();
    expect(resolveIcon('x')).toEqual(resolveIcon('✨'));
    expect(iconNameFor('✨')).toBe(FALLBACK_ICON);
  });

  it('keys icons by cast id', () => {
    const icons = resolveCastIcons([{ id: 'salt', emoji: '🧂' }, { id: 'odd', emoji: 'x' }]);
    expect(Object.keys(icons)).toEqual(['salt', 'odd']);
  });
});

describe('resolveGl (Pitfall 4)', () => {
  it('auto is angle on macOS and swangle elsewhere; explicit values pass through', () => {
    expect(resolveGl('auto', 'darwin')).toBe('angle');
    expect(resolveGl('auto', 'linux')).toBe('swangle');
    expect(resolveGl('swangle', 'darwin')).toBe('swangle');
    expect(resolveGl('angle', 'linux')).toBe('angle');
  });
});

describe('buildRenderProps v2', () => {
  let t: TestDeps;
  let jobDir: string;

  beforeAll(async () => {
    t = await makeTestDeps({
      config: (c) => {
        c.render.fps = 25;
        c.render.captions = { mode: 'window', windowMs: 1600, minWords: 3, maxWords: 4 };
      },
    });
    jobDir = await mkdtemp(path.join(os.tmpdir(), 'eli5-props-'));
    await writeFile(path.join(jobDir, 'narration.t1.v1.wav'), 'RIFF');
  });

  afterAll(async () => {
    await t?.cleanup();
    if (jobDir) await rm(jobDir, { recursive: true, force: true });
  });

  async function build(script: Script) {
    const captions = captionsFor(script);
    const speed: SpeedArtifact = { audioFile: 'narration.t1.v1.wav', captions, factor: 1, engine: 'atempo', durationMs: captions.at(-1)!.endMs + 1200 };
    return buildRenderProps(t.deps, { script, speed, style: DEFAULT_STYLE, clips: {} }, jobDir);
  }

  it('builds one timed beat per script beat, with fps and paging from config (WR-10)', async () => {
    const script = skyBlue();
    const props = await build(script);
    expect(props.fps).toBe(25);
    expect(props.captionPaging).toEqual({ mode: 'window', windowMs: 1600, minWords: 3, maxWords: 4 });
    expect(props.beats.map((b) => b.id)).toEqual(script.beats.map((b) => b.id));
    expect(props.beats[0]!.startMs).toBe(0);
    expect(props.beats.at(-1)!.endMs).toBe(props.durationMs);
    expect(props.beats.at(-1)!.lastWord).toBe(props.captions.length - 1);
    expect(props.style).toEqual(DEFAULT_STYLE);
    expect(props.audioFile).toBe('narration.t1.v1.wav');
    expect(existsSync(path.join(jobDir, 'public', 'narration.t1.v1.wav'))).toBe(true);
  });

  it('maps renderers, emphasis cues and diagram item cues', async () => {
    const props = await build(skyBlue());
    for (const b of props.beats) {
      expect(b.renderer).toBe(['labeled_diagram', 'process_flow', 'comparison', 'scale_zoom'].includes(b.scene) ? 'diagram2d' : '3d');
      if (b.emphasisMs !== null) {
        expect(b.emphasisMs).toBeGreaterThanOrEqual(props.captions[b.firstWord]!.startMs);
        expect(b.emphasisMs).toBeLessThanOrEqual(props.captions[b.lastWord]!.startMs);
      }
      expect(b.itemCuesMs).toHaveLength(b.diagram?.items.length ?? 0);
      for (const cue of b.itemCuesMs) {
        expect(cue).toBeGreaterThanOrEqual(b.startMs);
        expect(cue).toBeLessThanOrEqual(b.endMs);
      }
    }
    // "five times" is spoken in b5 and is its emphasis.
    const b5 = props.beats.find((b) => b.id === 'b5')!;
    expect(b5.emphasisMs).not.toBeNull();
  });

  it('resolves cast emoji to icons, with the fallback for an unknown one', async () => {
    const script = skyBlue();
    script.cast[0]!.emoji = '🧂';
    script.cast[1]!.emoji = 'x';
    const props = await build(script);
    expect(props.icons[script.cast[0]!.id]).toEqual(resolveIcon('🧂'));
    expect(props.icons[script.cast[1]!.id]).toEqual(resolveIcon('✨'));
    expect(Object.keys(props.icons)).toHaveLength(script.cast.length);
    // Beat cast carries labels for the sticker cards.
    const withCast = props.beats.find((b) => b.cast.length > 0)!;
    expect(withCast.cast[0]!.label).toBe(script.cast.find((c) => c.id === withCast.cast[0]!.id)!.label);
  });

  it('hides the hook captions while a title_card first beat shows the question', async () => {
    const props = await build(skyBlue());
    expect(props.beats[0]!.scene).toBe('title_card');
    expect(props.hiddenUntilMs).toBeGreaterThan(0);
    expect(props.hiddenUntilMs).toBeLessThanOrEqual(2000);
  });

  it('throws when the captions do not match the script words', async () => {
    const script = skyBlue();
    const captions = captionsFor(script).slice(1);
    const speed: SpeedArtifact = { audioFile: 'narration.t1.v1.wav', captions, factor: 1, engine: 'atempo', durationMs: 1 };
    await expect(buildRenderProps(t.deps, { script, speed, style: DEFAULT_STYLE, clips: {} }, jobDir)).rejects.toThrow(/captions/);
  });
});
