import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AppConfigSchema,
  DEFAULT_STYLE,
  FactCheckSchema,
  RenderPropsSchema,
  RunSummarySchema,
  ScriptSchema,
  countWords,
  factCheckPasses,
  failingClaims,
  scriptToNarration,
  type FactCheck,
} from '../src/index.js';

const claim = (label: FactCheck['claims'][number]['label'], text = 'c') => ({
  claim: text,
  label,
  reason: 'r',
  fix: null,
  beatId: 'b1',
  where: 'narration' as const,
});

describe('factCheckPasses (D-09)', () => {
  it('passes when every claim is accurate', () => {
    const fc = FactCheckSchema.parse({ claims: [claim('accurate'), claim('accurate')], summary: 's' });
    expect(factCheckPasses(fc)).toBe(true);
    expect(failingClaims(fc)).toEqual([]);
  });

  it('passes for mixed accurate and oversimplified_but_fair', () => {
    const fc = FactCheckSchema.parse({
      claims: [claim('accurate'), claim('oversimplified_but_fair')],
      summary: 's',
    });
    expect(factCheckPasses(fc)).toBe(true);
  });

  it('fails when any claim is misleading', () => {
    const fc = FactCheckSchema.parse({ claims: [claim('accurate'), claim('misleading', 'm')], summary: 's' });
    expect(factCheckPasses(fc)).toBe(false);
    expect(failingClaims(fc).map((c) => c.claim)).toEqual(['m']);
  });

  it('fails when any claim is false', () => {
    const fc = FactCheckSchema.parse({ claims: [claim('false', 'f'), claim('accurate')], summary: 's' });
    expect(factCheckPasses(fc)).toBe(false);
    expect(failingClaims(fc).map((c) => c.claim)).toEqual(['f']);
  });

  it('fails for zero claims (broken verifier)', () => {
    const fc = FactCheckSchema.parse({ claims: [], summary: 's' });
    expect(factCheckPasses(fc)).toBe(false);
  });

  it('rejects unknown labels', () => {
    expect(() => FactCheckSchema.parse({ claims: [{ ...claim('accurate'), label: 'meh' }], summary: 's' })).toThrow();
  });
});

describe('RenderPropsSchema', () => {
  // v2 shape (03-03); the full v2 contract is tested in render-props.test.ts.
  const base = {
    fps: 30,
    audioFile: 'narration.wav',
    captions: [],
    captionPaging: { mode: 'sentence', windowMs: 1400, minWords: 3, maxWords: 5 },
    hiddenUntilMs: 0,
    beats: [],
    style: DEFAULT_STYLE,
    icons: {},
    clips: {},
    durationMs: 3000,
  };

  it('accepts valid props', () => {
    expect(RenderPropsSchema.parse(base).durationMs).toBe(3000);
  });

  it('rejects a negative durationMs', () => {
    expect(() => RenderPropsSchema.parse({ ...base, durationMs: -1 })).toThrow();
  });

  it('rejects a URL or absolute audioFile (T-01-03)', () => {
    expect(() => RenderPropsSchema.parse({ ...base, audioFile: 'https://x.test/a.mp3' })).toThrow();
    expect(() => RenderPropsSchema.parse({ ...base, audioFile: '/etc/passwd' })).toThrow();
    expect(() => RenderPropsSchema.parse({ ...base, audioFile: '../secret.wav' })).toThrow();
  });

  it('accepts a null audioFile', () => {
    expect(RenderPropsSchema.parse({ ...base, audioFile: null }).audioFile).toBeNull();
  });
});

describe('ScriptSchema / scriptToNarration (D-06, D-09, WR-06)', () => {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/sky-blue-script.json', import.meta.url), 'utf8'));
  const script = ScriptSchema.parse(raw);

  it('parses the approved sky-blue fixture without estimatedWords or onScreenText', () => {
    expect(script.beats).toHaveLength(8);
    expect(script).not.toHaveProperty('estimatedWords');
    expect(script.beats[0]).not.toHaveProperty('onScreenText');
    expect(script.summary.split(/\s+/).length).toBeLessThanOrEqual(30);
  });

  it('strips onScreenText from a beat that carries it', () => {
    const withText = structuredClone(raw);
    withText.beats[0].onScreenText = 'Why BLUE?';
    expect(ScriptSchema.parse(withText).beats[0]).not.toHaveProperty('onScreenText');
  });

  it('joins beat narrations in order with single spaces; countWords is a whitespace split', () => {
    const text = scriptToNarration(script);
    expect(text.startsWith('Why is the sky blue? Not green.')).toBe(true);
    expect(text.endsWith('looks up and asks you,')).toBe(true);
    expect(countWords(text)).toBe(220);
    expect(countWords('  a  b\nc ')).toBe(3);
  });

  it('rejects an unknown beat role', () => {
    const bad = structuredClone(raw);
    bad.beats[1].role = 'explanation';
    expect(() => ScriptSchema.parse(bad)).toThrow();
  });
});

describe('ScriptSchema diagram / cutaway / emoji fields (VID-02, VID-03)', () => {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/sky-blue-script.json', import.meta.url), 'utf8'));

  it('parses a script with diagram and cutaway set to null', () => {
    const s = structuredClone(raw);
    for (const b of s.beats) {
      b.visual.diagram = null;
      b.cutaway = null;
    }
    expect(() => ScriptSchema.parse(s)).not.toThrow();
  });

  it('fails when the cutaway key is missing', () => {
    const s = structuredClone(raw);
    delete s.beats[0].cutaway;
    expect(() => ScriptSchema.parse(s)).toThrow();
  });

  it('fails when a cast member has no emoji', () => {
    const s = structuredClone(raw);
    delete s.cast[0].emoji;
    expect(() => ScriptSchema.parse(s)).toThrow();
  });
});

describe('AppConfigSchema', () => {
  it('defaults everything to fakes from an empty object', () => {
    const cfg = AppConfigSchema.parse({});
    expect(cfg.llm.provider).toBe('fake');
    expect(cfg.tts.provider).toBe('fake');
    expect(cfg.topics.provider).toBe('fake');
    expect(cfg.channel.name).toBeTruthy();
    expect(cfg.paths.promptsDir).toBe('config/prompts');
    expect(cfg.paths.runsDir).toBe('runs');
    expect(cfg.paths.seedsFile).toBe('seeds/seeds.json');
    expect(cfg.render.captions).toEqual({ mode: 'sentence', windowMs: 1400, minWords: 3, maxWords: 5 });
    expect(cfg.render.fps).toBe(30);
    expect(cfg.render.tailMs).toBe(1200);
    expect(cfg.paths.variationFile).toBe('config/variation.yaml');
    expect(cfg.pipeline.maxLintRevisions).toBe(2);
    expect(cfg.pipeline.duration).toEqual({ windowMs: [62000, 88000], targetSec: [70, 78], wordsPerSec: 2.8, lengthRevisions: 1 });
    expect(cfg.audio.speed).toEqual({ factor: 1.06, engine: 'atempo', nudgeBand: 0.02 });
  });

  it('applies fake provider defaults', () => {
    const cfg = AppConfigSchema.parse({});
    if (cfg.llm.provider === 'fake') expect(cfg.llm.failFactCheck).toBe(false);
    if (cfg.tts.provider === 'fake') expect(cfg.tts.msPerWord).toBe(340);
  });

  it('rejects an unknown llm provider (T-01-01)', () => {
    expect(() => AppConfigSchema.parse({ llm: { provider: 'bogus' } })).toThrow();
  });

  it('keeps a configured channel name', () => {
    expect(AppConfigSchema.parse({ channel: { name: 'My Channel' } }).channel.name).toBe('My Channel');
  });
});

describe('RunSummarySchema', () => {
  it('parses a rendered summary with no uploads', () => {
    const s = RunSummarySchema.parse({
      outcome: 'rendered',
      jobId: 'j1',
      videoPath: '/tmp/v.mp4',
      timings: { bundleMs: 1, renderMs: 2 },
      uploads: [],
    });
    expect(s.outcome).toBe('rendered');
  });

  it('rejects an unknown outcome', () => {
    expect(() =>
      RunSummarySchema.parse({ outcome: 'nope', jobId: 'j', videoPath: null, timings: null, uploads: [] }),
    ).toThrow();
  });
});
