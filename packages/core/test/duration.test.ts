import { describe, expect, it } from 'vitest';
import { checkDuration, lengthFeedback } from '../src/index.js';

const cfg = { windowMs: [62000, 88000] as [number, number], targetSec: [70, 78] as [number, number], wordsPerSec: 2.8 };
const speed = { factor: 1.06, baseFactor: 1.06, nudgeBand: 0.02 };

describe('checkDuration (AUD-03, D-08)', () => {
  it('ok inside the 62-88 s window (edges included)', () => {
    expect(checkDuration(76000, cfg, speed)).toEqual({ kind: 'ok' });
    expect(checkDuration(62000, cfg, speed)).toEqual({ kind: 'ok' });
    expect(checkDuration(88000, cfg, speed)).toEqual({ kind: 'ok' });
  });

  it('a slightly long take is nudged to the factor that lands 1 s inside the window', () => {
    const d = checkDuration(88500, cfg, speed);
    expect(d.kind).toBe('nudge');
    if (d.kind !== 'nudge') return;
    expect(d.factor).toBeLessThanOrEqual(1.08);
    expect((88500 * 1.06) / d.factor).toBeLessThanOrEqual(87000 + 5);
  });

  it('89.5 s: the ideal factor is outside the band, so the band edge (1.08) is used when it lands inside the window', () => {
    const d = checkDuration(89500, { ...cfg, tailMs: 1200 }, speed);
    expect(d).toEqual({ kind: 'nudge', factor: 1.08 });
    expect(((89500 - 1200) * 1.06) / 1.08 + 1200).toBeLessThanOrEqual(88000);
  });

  it('a slightly short take is nudged slower', () => {
    const d = checkDuration(61500, cfg, speed);
    expect(d.kind).toBe('nudge');
    if (d.kind === 'nudge') expect(d.factor).toBeLessThan(1.06);
  });

  it('104 s → revise tighten with words = round((104 - 74) * 2.8 * factor)', () => {
    expect(checkDuration(104000, cfg, speed)).toEqual({ kind: 'revise', direction: 'tighten', words: Math.round(30 * 2.8 * 1.06) });
  });

  it('55 s → revise extend', () => {
    expect(checkDuration(55000, cfg, speed)).toEqual({ kind: 'revise', direction: 'extend', words: Math.round(19 * 2.8 * 1.06) });
  });

  it('nudgeBand 0 never nudges', () => {
    expect(checkDuration(88500, cfg, { ...speed, nudgeBand: 0 }).kind).toBe('revise');
    expect(checkDuration(61900, cfg, { ...speed, nudgeBand: 0 }).kind).toBe('revise');
  });

  it('asks for at least 10 words', () => {
    const d = checkDuration(88100, cfg, { ...speed, nudgeBand: 0 });
    expect(d).toMatchObject({ kind: 'revise', words: 42 });
    const e = checkDuration(61990, { ...cfg, targetSec: [62, 62] }, { ...speed, nudgeBand: 0 });
    expect(e).toMatchObject({ kind: 'revise', words: 10 });
  });

  it('lengthFeedback names the direction and word count', () => {
    expect(lengthFeedback({ kind: 'revise', direction: 'tighten', words: 89 }, 104000, [62000, 88000])).toMatch(/Tighten by about 89 words/);
    expect(lengthFeedback({ kind: 'revise', direction: 'extend', words: 56 }, 55000, [62000, 88000])).toMatch(
      /Extend by about 56 words by adding one concrete sentence to the wow or callback beat; do not add new claims elsewhere/,
    );
  });
});
