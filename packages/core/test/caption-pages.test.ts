import { describe, expect, it } from 'vitest';
import { captionsHiddenUntilMs, toCaptionPages, type Caption } from '../src/index.js';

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

describe('toCaptionPages sentence mode (D-22)', () => {
  const words = 'Why is the sky blue? Not green. Sunlight looks white, but it is really every color mixed together all packed into one beam of light.'.split(' ');
  const captions: Caption[] = words.map((w, i) => ({
    text: (i ? ' ' : '') + w,
    startMs: i * 300,
    endMs: i * 300 + 250,
    timestampMs: i * 300 + 125,
    confidence: null,
  }));

  it('breaks after sentence ends, after a comma once the page has 3+ words, and at 5 words', () => {
    const pages = toCaptionPages(captions, { mode: 'sentence' });
    const text = pages.map((p) => p.tokens.map((t) => t.text.trim()).join(' '));
    expect(text.slice(0, 4)).toEqual(['Why is the sky blue?', 'Not green.', 'Sunlight looks white,', 'but it is really every']);
    for (const p of pages) expect(p.tokens.length).toBeLessThanOrEqual(5);
  });

  it('puts every token on exactly one page, in order (full coverage)', () => {
    for (const rate of [200, 300, 450, 700]) {
      const caps = captions.map((c, i) => ({ ...c, startMs: i * rate, endMs: i * rate + rate - 20 }));
      const flat = toCaptionPages(caps, { mode: 'sentence' }).flatMap((p) => p.tokens);
      expect(flat.map((t) => t.text)).toEqual(caps.map((c) => c.text));
      expect(flat.map((t) => t.fromMs)).toEqual(caps.map((c) => c.startMs));
    }
  });

  it('starts a new page 1400 ms after the page start', () => {
    const slow = captions.slice(5, 9).map((c, i) => ({ ...c, startMs: i * 800, endMs: i * 800 + 700 }));
    const pages = toCaptionPages(slow, { mode: 'sentence' });
    expect(pages.map((p) => p.tokens.length)).toEqual([2, 2]);
  });

  it('treats a closing quote after the period as a sentence end', () => {
    const q = ['He', 'said', '"stop."', 'Then', 'left.'].map((w, i) => ({ text: (i ? ' ' : '') + w, startMs: i * 200, endMs: i * 200 + 150, timestampMs: null, confidence: null }));
    expect(toCaptionPages(q, { mode: 'sentence' }).map((p) => p.tokens.length)).toEqual([3, 2]);
  });

  it('leaves the default (window) mode unchanged', () => {
    expect(toCaptionPages(captions)).toEqual(toCaptionPages(captions, { mode: 'window' }));
  });
});

describe('captionsHiddenUntilMs (WR-03)', () => {
  it('hides captions until the title card ends when the hook is still being spoken', () => {
    // 10 hook words at 340 ms each: the hook runs to ~3.4 s, past the 2 s card.
    expect(captionsHiddenUntilMs('Why is the sky blue? Not green. Not pink. Blue.', makeCaptions(40, 340), 2000)).toBe(2000);
  });

  it('stops hiding when the hook words end before the card, so later words are captioned', () => {
    const caps = makeCaptions(20, 300);
    // 3 hook words end at 2*300 + 270 = 870 ms.
    expect(captionsHiddenUntilMs('Why cats purr?', caps, 2000)).toBe(caps[2]!.endMs);
  });

  it('is 0 for an empty hook or no captions', () => {
    expect(captionsHiddenUntilMs('  ', makeCaptions(5, 300), 2000)).toBe(0);
    expect(captionsHiddenUntilMs('Why?', [], 2000)).toBe(0);
  });
});
