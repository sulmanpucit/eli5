import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DIAGRAM_SCENES, SceneTypeSchema, beatRanges, cueMs, rendererFor, type Caption } from '../src/index.js';

const readFixture = (f: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
/** Phase 2 live job j_20261203095426_0ee289: its 211 sped-up captions and its approved script's beats. */
const captions = (readFixture('phase2-qa.json') as { captions: Caption[] }).captions;
const live = readFixture('phase2-beats.json') as { beats: Array<{ id: string; narration: string; emphasis: string }> };
const durationMs = captions.at(-1)!.endMs + 1200;

function caps(words: string[], stepMs = 400): Caption[] {
  return words.map((w, i) => ({ text: (i === 0 ? '' : ' ') + w, startMs: i * stepMs, endMs: i * stepMs + stepMs - 20, timestampMs: null, confidence: null }));
}

describe('beatRanges (VID-02, Pattern 1)', () => {
  it('splits the Phase 2 live script into 7 ranges covering all 211 captions', () => {
    const ranges = beatRanges(live, captions, durationMs);
    expect(captions).toHaveLength(211);
    expect(ranges).toHaveLength(7);
    expect(ranges[0]!.startMs).toBe(0);
    expect(ranges[0]!.firstWord).toBe(0);
    expect(ranges.at(-1)!.lastWord).toBe(210);
    for (let i = 1; i < ranges.length; i++) {
      const r = ranges[i]!;
      expect(r.firstWord).toBe(ranges[i - 1]!.lastWord + 1);
      expect(r.startMs).toBeCloseTo(captions[r.firstWord]!.startMs - 120, 6);
      expect(ranges[i - 1]!.endMs).toBe(r.startMs);
    }
    expect(ranges.at(-1)!.endMs).toBe(durationMs);
    for (const r of ranges) expect(r.speechEndMs).toBe(captions[r.lastWord]!.endMs);
  });

  it('throws when the script has one word more than the captions', () => {
    const beats = live.beats.map((b, i) => (i === 3 ? { ...b, narration: b.narration + ' extra' } : b));
    expect(() => beatRanges({ beats }, captions, durationMs)).toThrow(/212 words but there are 211 captions/);
  });

  it('does not shift ranges for an em dash token (Pitfall 3)', () => {
    const script = { beats: [{ id: 'b1', narration: 'Salt is — sneaky.' }, { id: 'b2', narration: 'Rain falls down.' }] };
    const c = caps(['Salt', 'is', 'sneaky.', 'Rain', 'falls', 'down.']);
    const r = beatRanges(script, c, 5000);
    expect(r[0]).toMatchObject({ firstWord: 0, lastWord: 2 });
    expect(r[1]).toMatchObject({ firstWord: 3, lastWord: 5, startMs: 1200 - 120 });
  });

  it('never starts a beat before 0 ms', () => {
    const r = beatRanges({ beats: [{ id: 'b1', narration: 'Hi' }, { id: 'b2', narration: 'there' }] }, caps(['Hi', 'there'], 50), 500);
    expect(r[1]!.startMs).toBe(0);
  });
});

describe('cueMs', () => {
  const c = caps(['Rivers', 'keep', 'adding', 'Salt.', 'The', 'sea', 'keeps', 'it.']);
  const range = { firstWord: 0, lastWord: 7 };

  it('finds a multi-word phrase case-insensitively, ignoring punctuation', () => {
    expect(cueMs(c, range, 'adding salt')).toBe(800);
    expect(cueMs(c, range, 'THE SEA')).toBe(1600);
  });

  it('returns null when the phrase is not in the beat', () => {
    expect(cueMs(c, range, 'mountains')).toBeNull();
    expect(cueMs(c, { firstWord: 4, lastWord: 7 }, 'rivers')).toBeNull();
    expect(cueMs(c, range, '—')).toBeNull();
  });

  it('finds the live emphasis words of the Phase 2 script', () => {
    const ranges = beatRanges(live, captions, durationMs);
    const found = live.beats.map((b, i) => cueMs(captions, ranges[i]!, b.emphasis));
    expect(found.filter((x) => x !== null).length).toBeGreaterThanOrEqual(5);
    expect(found[0]).not.toBeNull();
  });
});

describe('rendererFor (Pattern 3)', () => {
  it('maps the diagram scenes to diagram2d and the framing scenes to 3d', () => {
    for (const s of DIAGRAM_SCENES) expect(rendererFor(s)).toBe('diagram2d');
    for (const s of ['title_card', 'analogy_scene', 'character_moment'] as const) expect(rendererFor(s)).toBe('3d');
    expect(SceneTypeSchema.options.filter((s) => rendererFor(s) === 'diagram2d')).toHaveLength(4);
  });
});
