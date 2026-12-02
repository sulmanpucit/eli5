import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countSyllables, readability, scriptToNarration, splitSentences, ScriptSchema } from '../src/index.js';
import { JARGON } from './fixtures/jargon.js';

const sky = ScriptSchema.parse(JSON.parse(readFileSync(new URL('./fixtures/sky-blue-script.json', import.meta.url), 'utf8')));

describe('readability (port of fixtures/readability.py)', () => {
  it('matches the reference on the approved sky-blue narration (220 words, 27 sentences, FK 1.80)', () => {
    const s = readability(scriptToNarration(sky), { longWordAllowlist: JARGON.longWordAllowlist });
    expect(s.words).toBe(220);
    expect(s.sentences).toBe(27);
    expect(s.syllables).toBe(265);
    // readability.py: fk_grade 1.801..., wps 8.148...
    expect(Math.abs(s.fkGrade - 1.8014)).toBeLessThan(0.3);
    expect(Math.abs(s.avgSentenceWords - 8.148)).toBeLessThan(0.2);
    expect(s.maxSentenceWords).toBe(19);
    expect(s.pctLongWords).toBe(0);
  });

  it('counts the 3+ syllable words when no allowlist is given (reference: 2.7%)', () => {
    const s = readability(scriptToNarration(sky));
    expect(s.pctLongWords).toBeCloseTo(2.7, 1);
    expect(s.longWords).toEqual(['direction', 'every', 'together']);
  });

  it('syllable heuristic matches readability.py word by word', () => {
    expect(countSyllables('the')).toBe(1);
    expect(countSyllables('blue')).toBe(1);
    expect(countSyllables('bounced')).toBe(1);
    expect(countSyllables("isn't")).toBe(1);
    expect(countSyllables('molecule')).toBe(4); // same as the reference heuristic
    expect(countSyllables('atmosphere')).toBe(3);
    expect(countSyllables('banana')).toBe(3);
  });

  it('splits sentences after . ! ? and on ...', () => {
    expect(splitSentences('One. Two! Three? Four...five')).toEqual(['One.', 'Two!', 'Three?', 'Four', 'five']);
  });
});
