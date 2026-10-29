import { describe, expect, it } from 'vitest';
import {
  AppConfigSchema,
  FactCheckSchema,
  RenderPropsSchema,
  RunSummarySchema,
  ScriptSchema,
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
  const base = {
    hook: 'Why is the sky blue?',
    audioFile: 'narration.wav',
    captions: [],
    durationMs: 3000,
    theme: { bgFrom: '#000000', bgTo: '#111111', text: '#FFFFFF', accent: '#FFD400', fontFamily: 'Inter' },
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

describe('ScriptSchema / scriptToNarration', () => {
  const script = ScriptSchema.parse({
    hook: 'Why is the sky blue?',
    beats: [
      { kind: 'explanation', narration: 'Sunlight is many colors.', diagramCue: null },
      { kind: 'analogy', narration: 'Like a pinball machine.', diagramCue: null },
      { kind: 'twist', narration: 'Sunsets are red for the same reason.', diagramCue: 'sunset' },
    ],
    analogy: 'pinball',
    loopBackClose: 'And that is why the sky is blue.',
    estimatedWords: 25,
  });

  it('joins hook, beats and loopBackClose in order with single spaces', () => {
    expect(scriptToNarration(script)).toBe(
      'Why is the sky blue? Sunlight is many colors. Like a pinball machine. Sunsets are red for the same reason. And that is why the sky is blue.',
    );
  });

  it('requires at least 3 beats', () => {
    expect(() => ScriptSchema.parse({ ...script, beats: script.beats.slice(0, 2) })).toThrow();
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
    expect(cfg.render.captions).toEqual({ windowMs: 1600, minWords: 3, maxWords: 5 });
    expect(cfg.render.fps).toBe(30);
    expect(cfg.render.tailMs).toBe(1200);
  });

  it('applies fake provider defaults', () => {
    const cfg = AppConfigSchema.parse({});
    if (cfg.llm.provider === 'fake') expect(cfg.llm.failFactCheck).toBe(false);
    if (cfg.tts.provider === 'fake') expect(cfg.tts.msPerWord).toBe(400);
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
