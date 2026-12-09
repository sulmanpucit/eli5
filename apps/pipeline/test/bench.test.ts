import { statSync } from 'node:fs';
import path from 'node:path';
import { beatRanges, countWords, lintScript, rendererFor, scriptToNarration, targetWordRange, DIAGRAM_SCENES } from '@eli5/core';
import { describe, expect, it } from 'vitest';
import { loadJargon, loadVariationCatalog } from '../src/adapters/llm/prompts.js';
import { RENDER_BUDGET_MS, benchConfig, benchMarkdown, frameCounts, loadBenchFixture, type BenchReport } from '../src/bench.js';
import { loadConfig } from '../src/config.js';
import { repoRoot } from './helpers/deps.js';

const fixtureDir = path.join(repoRoot, 'apps/video/fixtures/bench');
const config = loadConfig({ root: repoRoot, env: {} });

describe('bench fixture (real run j_20261203095426_0ee289)', () => {
  const fx = loadBenchFixture(fixtureDir);

  it('passes lintScript with zero errors against its structure, the word targets and jargon', () => {
    const structure = loadVariationCatalog(config.paths.variationFile).structures['A-classic'];
    expect(structure).toBeDefined();
    const issues = lintScript(fx.script, {
      structure: structure!,
      targets: targetWordRange(config.pipeline.duration, config.audio.speed.factor),
      jargon: loadJargon(config.paths.promptsDir),
    });
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('has one caption per spoken word (211) and the 7 recorded beats', () => {
    expect(fx.script.beats).toHaveLength(7);
    expect(countWords(scriptToNarration(fx.script))).toBe(211);
    expect(fx.captions.captions).toHaveLength(211);
    const last = fx.captions.captions.at(-1)!;
    expect(() => beatRanges(fx.script, fx.captions.captions, last.endMs + 1200)).not.toThrow();
  });

  it('uses 3D and 2D beats, at least 3 diagram types, one cutaway (not the hook) and an emoji per cast member', () => {
    const scenes = fx.script.beats.map((b) => b.visual.scene);
    const renderers = new Set(scenes.map(rendererFor));
    expect(renderers).toEqual(new Set(['3d', 'diagram2d']));
    expect(new Set(scenes.filter((s) => DIAGRAM_SCENES.includes(s))).size).toBeGreaterThanOrEqual(3);
    const cutaways = fx.script.beats.filter((b) => b.cutaway !== null);
    expect(cutaways).toHaveLength(1);
    expect(cutaways[0]!.role).not.toBe('hook');
    for (const c of fx.script.cast) expect(c.emoji.length).toBeGreaterThan(0);
  });

  it('keeps the committed media small (narration at most 2 MB)', () => {
    expect(statSync(fx.narrationFile).size).toBeLessThanOrEqual(2048 * 1024);
    expect(statSync(fx.clipFile).size).toBeLessThan(2048 * 1024);
  });
});

describe('benchConfig', () => {
  it('forces fake LLM, TTS and publisher and a throw-away file: DB, whatever the overlay says', () => {
    const real = {
      ...config,
      db: { url: 'libsql://example.turso.io', authToken: 'x' },
      llm: { ...config.llm, provider: 'anthropic' },
      tts: { ...config.tts, provider: 'fal' },
      publisher: { youtube: { ...config.publisher.youtube, provider: 'youtube' } },
    } as typeof config;
    const c = benchConfig(real, 'fixture', '/tmp/eli5-bench-x');
    expect(c.llm.provider).toBe('fake');
    expect(c.tts.provider).toBe('fake');
    expect(c.publisher.youtube.provider).toBe('fake');
    expect(c.stock.provider).toBe('fake');
    expect(c.db).toEqual({ url: 'file:/tmp/eli5-bench-x/bench.db' });
    expect(benchConfig(real, 'live', '/tmp/x').stock.provider).toBe('real');
  });
});

describe('frameCounts and benchMarkdown', () => {
  const props = {
    fps: 30,
    durationMs: 10_000,
    beats: [
      { renderer: '3d', startMs: 0, endMs: 4000 },
      { renderer: 'diagram2d', startMs: 4000, endMs: 10_000 },
    ],
    clips: { b2: { file: 'clips/b2.mp4', width: 720, height: 540, frame: 'window', label: 'Real pot', showMs: 2000 } },
  } as unknown as Parameters<typeof frameCounts>[0];

  it('counts frames per renderer type and the cutaway overlay', () => {
    expect(frameCounts(props)).toEqual({ frames: 300, framesByRenderer: { '3d': 120, diagram2d: 180 }, cutawayFrames: 60 });
  });

  it('renders a table with s/frame and the verdict', () => {
    const report = {
      fixture: 'apps/video/fixtures/bench',
      stock: 'fixture',
      styleSeed: 'bench',
      style: { paletteId: 'p', settingId: 's', captionStyle: 'pop', captionPosition: 'top', cameraStyle: 'orbit', pipSide: 'left' },
      host: { platform: 'linux', arch: 'x64', cpuModel: 'cpu', nproc: 2, cpuQuota: null, totalMemMb: 8000, node: 'v24' },
      render: { concurrency: 2, x264Preset: 'veryfast', gl: 'swangle', fps: 30, jpegQuality: 80 },
      durationMs: 10_000,
      frames: 300,
      framesByRenderer: { '3d': 120, diagram2d: 180 },
      cutawayFrames: 60,
      cutaways: [],
      bundleMs: 1000,
      renderMs: 60_000,
      sPerFrame: 0.2,
      coverMs: 500,
      coverError: null,
      mixMs: 2000,
      musicTrack: null,
      integratedLufs: -14,
      truePeakDb: -1.5,
      qa: { passed: true, qaMs: 3000, checks: [{ id: 'coverage', passed: true, value: '211/211 visible, 211 matched', rule: '', atSec: [] }] },
      totalMs: 70_000,
      budgetMs: RENDER_BUDGET_MS,
      withinBudget: true,
      passed: true,
    } as unknown as BenchReport;
    const md = benchMarkdown(report);
    expect(md).toContain('s/frame');
    expect(md).toContain('| Verdict | PASS |');
    expect(md).toContain('211/211 visible');
    expect(benchMarkdown({ ...report, passed: false, withinBudget: false })).toContain('over the 30 min budget');
  });
});
