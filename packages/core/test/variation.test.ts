import { describe, expect, it } from 'vitest';
import { VariationCatalogSchema, isCompatible, pickVariation, type Variation } from '../src/index.js';
import { CATALOG } from './fixtures/jargon.js';

const catalog = VariationCatalogSchema.parse(CATALOG);
const key = (v: Variation): string => `${v.structure}|${v.hookStyle}|${v.analogyWorld}`;

describe('pickVariation (CONT-06, D-07)', () => {
  it('is deterministic for the same seed and history', () => {
    const h: Variation[] = [{ structure: 'A-classic', hookStyle: 'contrast', analogyWorld: 'kitchen' }];
    expect(pickVariation(catalog, h, 'job1topic1')).toEqual(pickVariation(catalog, h, 'job1topic1'));
  });

  it('different seeds spread across the catalog', () => {
    const picks = new Set(Array.from({ length: 40 }, (_, i) => key(pickVariation(catalog, [], `seed-${i}`))));
    expect(picks.size).toBeGreaterThan(20);
  });

  it('50 runs: never repeats a combo from the previous 5 and never shares structure+hook with the previous one', () => {
    const history: Variation[] = [];
    for (let i = 0; i < 50; i++) {
      const pick = pickVariation(catalog, history, `j_${i}:topic_${i % 7}`);
      expect(history.slice(0, 5).map(key)).not.toContain(key(pick));
      const prev = history[0];
      if (prev) expect(pick.structure === prev.structure && pick.hookStyle === prev.hookStyle).toBe(false);
      expect(isCompatible(catalog, pick)).toBe(true);
      history.unshift(pick);
    }
  });

  it('only pairs wrong_answer with B-myth-first', () => {
    for (let i = 0; i < 300; i++) {
      const p = pickVariation(catalog, [], `s${i}`);
      if (p.hookStyle === 'wrong_answer') expect(p.structure).toBe('B-myth-first');
    }
  });

  it('relaxes the previous-job rule, then the last-5 rule, but never returns an incompatible pair', () => {
    const tiny = VariationCatalogSchema.parse({
      structures: { 'A-classic': CATALOG.structures['A-classic'], 'B-myth-first': CATALOG.structures['B-myth-first'] },
      hookStyles: ['wrong_answer'],
      analogyWorlds: ['kitchen'],
      incompatible: [{ hookStyle: 'wrong_answer', onlyWith: 'B-myth-first' }],
    });
    const only: Variation = { structure: 'B-myth-first', hookStyle: 'wrong_answer', analogyWorld: 'kitchen' };
    expect(pickVariation(tiny, [only, only], 'x')).toEqual(only);
  });
});
