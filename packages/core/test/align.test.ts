import { describe, expect, it } from 'vitest';
import { TtsError, alignCaptionsToScript, scaleCaptions, type Caption } from '../src/index.js';

function caps(words: string[]): Caption[] {
  return words.map((w, i) => ({ text: (i ? ' ' : '') + w, startMs: i * 300, endMs: i * 300 + 250, timestampMs: i * 300 + 125, confidence: null }));
}

describe('alignCaptionsToScript (D-20)', () => {
  it('uses the script word as display text with the leading-space rule', () => {
    const out = alignCaptionsToScript(caps(['why', 'is', 'the', 'sky', 'blue']), 'Why is the sky blue?');
    expect(out.map((c) => c.text)).toEqual(['Why', ' is', ' the', ' sky', ' blue?']);
    expect(out[4]!.startMs).toBe(1200);
  });

  it("folds curly apostrophes and drops punctuation-only words on both sides", () => {
    const out = alignCaptionsToScript(caps(['It’s', '-', 'blue.']), "It's blue.");
    expect(out.map((c) => c.text)).toEqual(["It's", ' blue.']);
  });

  it('throws TtsError kind timings naming the first mismatch index', () => {
    let e: unknown;
    try {
      alignCaptionsToScript(caps(['why', 'is', 'the', 'sky', 'blue']), 'Why is the sea blue?');
    } catch (err) {
      e = err;
    }
    expect(e).toBeInstanceOf(TtsError);
    expect((e as TtsError).kind).toBe('timings');
    expect((e as TtsError).message).toMatch(/word 3 mismatch.*"sea".*"sky"/);
  });

  it('throws on a word-count mismatch', () => {
    expect(() => alignCaptionsToScript(caps(['why', 'is']), 'Why is it')).toThrow(/count mismatch/);
  });
});

describe('scaleCaptions (D-05, Pitfall 9)', () => {
  it('divides every time by the factor', () => {
    const [c] = scaleCaptions(caps(['a', 'b']).slice(1), 1.05);
    expect(c!.startMs).toBeCloseTo(300 / 1.05, 9);
    expect(c!.endMs).toBeCloseTo(550 / 1.05, 9);
    expect(c!.timestampMs).toBeCloseTo(425 / 1.05, 9);
    expect(c!.text).toBe(' b');
  });

  it('keeps a null timestampMs and rejects a non-positive factor', () => {
    const c: Caption = { text: 'a', startMs: 0, endMs: 100, timestampMs: null, confidence: null };
    expect(scaleCaptions([c], 2)[0]!.timestampMs).toBeNull();
    expect(() => scaleCaptions([c], 0)).toThrow(RangeError);
  });
});
