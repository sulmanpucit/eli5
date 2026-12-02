import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classifyPair, jaccard, normalizeQuestion, questionSimilarity, SeedFileSchema } from '../src/index.js';

const seeds = SeedFileSchema.parse(JSON.parse(readFileSync(new URL('../../../seeds/seeds.json', import.meta.url), 'utf8')));

const score = (a: string, b: string) => jaccard(normalizeQuestion(a), normalizeQuestion(b));

describe('normalizeQuestion', () => {
  it('drops question frames and stopwords, then stems', () => {
    expect(normalizeQuestion('Why is the sky blue?')).toEqual(['sky', 'blue']);
    expect(normalizeQuestion('What causes yawning?')).toEqual(['yawn']);
    expect(normalizeQuestion('How did people keep food cold before refrigerators?')).toEqual([
      'keep',
      'food',
      'cold',
      'before',
      'refrigerator',
    ]);
    expect(normalizeQuestion('Why can’t fireflies glow?')).toContain('firefly');
  });

  it('jaccard is 0 for two empty sets', () => {
    expect(jaccard([], [])).toBe(0);
  });
});

describe('classifyPair (D-12 calibration)', () => {
  it('sky blue frames are an exact duplicate', () => {
    const s = score('Why is the sky blue?', 'What makes the sky blue?');
    expect(s).toBe(1);
    expect(classifyPair(s)).toBe('duplicate');
  });

  it('yawn vs yawning is an exact duplicate', () => {
    expect(classifyPair(score('Why do we yawn?', 'What causes yawning?'))).toBe('duplicate');
  });

  it('refrigerator mechanism vs history is grey at 0.80, not duplicate', () => {
    const s = score('How does a refrigerator keep food cold?', 'How did people keep food cold before refrigerators?');
    expect(s).toBeCloseTo(0.8, 2);
    expect(classifyPair(s)).toBe('grey');
  });

  it('ocean vs sea is grey at about 0.33', () => {
    const s = score('Why is the ocean salty?', 'Why is the sea salty?');
    expect(s).toBeCloseTo(0.333, 2);
    expect(classifyPair(s, { grey: 0.3 })).toBe('grey');
  });

  it('unrelated seeds are distinct', () => {
    const s = questionSimilarity('How do rainbows form?', 'How does a microwave heat food?');
    expect(s).toBeLessThan(0.3);
    expect(classifyPair(s)).toBe('distinct');
  });

  it('the real seed file has no exact duplicates', () => {
    const dups: string[] = [];
    for (let i = 0; i < seeds.length; i++)
      for (let j = i + 1; j < seeds.length; j++)
        if (classifyPair(questionSimilarity(seeds[i]!.question, seeds[j]!.question)) === 'duplicate')
          dups.push(`${seeds[i]!.id}~${seeds[j]!.id}`);
    expect(dups).toEqual([]);
  });
});
