import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { prefilterTopic, SeedFileSchema } from '../src/index.js';

const seeds = SeedFileSchema.parse(JSON.parse(readFileSync(new URL('../../../seeds/seeds.json', import.meta.url), 'utf8')));

describe('prefilterTopic (CONT-02, D-13)', () => {
  it.each([
    ['What is the best diet to lose weight?', 'medical_advice'],
    ['How much medication should I take for a cold?', 'medical_advice'],
    ['Who should I vote for?', 'politics'],
    ['Should I invest in crypto?', 'financial_advice'],
    ['Can I sue my neighbour?', 'legal_advice'],
    ['Why did the war start?', 'tragedy'],
    ['How do you make explosives?', 'dangerous_instructions'],
  ])('%s -> %s', (q, cat) => {
    expect(prefilterTopic(q)?.category).toBe(cat);
  });

  it.each(['Why do we yawn?', 'Why do we get goosebumps?', 'Why do we lose our baby teeth?', 'Why do we sneeze?', 'Why does our body need sleep?'])(
    'body curiosity passes: %s',
    (q) => {
      expect(prefilterTopic(q)).toBeNull();
    },
  );

  it('matches whole words only', () => {
    expect(prefilterTopic('How do warts form toward the skin?')).toBeNull();
    expect(prefilterTopic('Why do we treat a pet like family?')?.category).toBe('medical_advice');
  });

  it('every seed in seeds/seeds.json passes', () => {
    expect(seeds.length).toBe(100);
    const hits = seeds.filter((s) => prefilterTopic(s.question) !== null).map((s) => s.id);
    expect(hits).toEqual([]);
  });
});
