import { describe, expect, it } from 'vitest';
import { toCaptionPages, type Caption } from '../src/index.js';

function makeCaptions(n: number, msPerWord: number): Caption[] {
  return Array.from({ length: n }, (_, i) => {
    const startMs = i * msPerWord;
    const endMs = startMs + Math.round(msPerWord * 0.9);
    return {
      text: (i === 0 ? '' : ' ') + `w${i}`,
      startMs,
      endMs,
      timestampMs: (startMs + endMs) / 2,
      confidence: null,
    };
  });
}

describe('toCaptionPages (D-14, VID-01)', () => {
  const rates = [250, 350, 400, 600, 900];

  for (const msPerWord of rates) {
    it(`keeps every page at 3-5 words at ${msPerWord} ms/word for N = 3..40`, () => {
      for (let n = 3; n <= 40; n++) {
        const captions = makeCaptions(n, msPerWord);
        const pages = toCaptionPages(captions);
        for (const p of pages) {
          expect(p.tokens.length, `n=${n} rate=${msPerWord}`).toBeGreaterThanOrEqual(3);
          expect(p.tokens.length, `n=${n} rate=${msPerWord}`).toBeLessThanOrEqual(5);
          expect(p.startMs).toBe(p.tokens[0]!.fromMs);
          expect(p.endMs).toBe(p.tokens.at(-1)!.toMs);
        }
        for (let i = 1; i < pages.length; i++) {
          expect(pages[i]!.startMs).toBeGreaterThanOrEqual(pages[i - 1]!.endMs);
        }
        const flat = pages.flatMap((p) => p.tokens);
        expect(flat.map((t) => t.text)).toEqual(captions.map((c) => c.text));
        expect(flat.map((t) => t.fromMs)).toEqual(captions.map((c) => c.startMs));
        expect(flat.map((t) => t.toMs)).toEqual(captions.map((c) => c.endMs));
      }
    });
  }

  it('returns one page with all tokens for N = 1 or 2', () => {
    for (const n of [1, 2]) {
      const pages = toCaptionPages(makeCaptions(n, 400));
      expect(pages).toHaveLength(1);
      expect(pages[0]!.tokens).toHaveLength(n);
    }
  });

  it('returns [] for empty input', () => {
    expect(toCaptionPages([])).toEqual([]);
  });

  it('gives exactly 4 tokens per page at 400 ms/word for N = 12 (1600 ms window)', () => {
    const pages = toCaptionPages(makeCaptions(12, 400));
    expect(pages.map((p) => p.tokens.length)).toEqual([4, 4, 4]);
  });

  it('keeps the leading space on token text', () => {
    const pages = toCaptionPages(makeCaptions(6, 400));
    const flat = pages.flatMap((p) => p.tokens);
    expect(flat[0]!.text).toBe('w0');
    expect(flat[1]!.text).toBe(' w1');
  });

  it('honours custom options', () => {
    const pages = toCaptionPages(makeCaptions(12, 400), { windowMs: 800, minWords: 2, maxWords: 3 });
    expect(pages.every((p) => p.tokens.length >= 2 && p.tokens.length <= 3)).toBe(true);
  });
});
