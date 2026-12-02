/**
 * script-audit.md §4.2: a faithful port of the calibrated reference
 * (.planning/phases/02-content-and-voice-quality/fixtures/readability.py). Heuristic syllable counter,
 * sentence split on . ! ? (and ...), Flesch-Kincaid grade. Pure, no dependencies.
 */

const WORD_RE = /[A-Za-z][A-Za-z'-]*/g;

/** Vowel groups minus silent final e and -ed/-es; contractions stripped; words of 3 letters or fewer count 1. */
export function countSyllables(word: string): number {
  let w = word.toLowerCase().replace(/^'+|'+$/g, '');
  w = w.replace(/'s$|n't$|'re$|'ll$|'ve$|'d$/, '');
  if (w.length === 0) return 1;
  if (w.length <= 3) return 1;
  let w2 = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '');
  w2 = w2.replace(/^y/, '');
  const n = (w2.match(/[aeiouy]{1,2}/g) ?? []).length;
  return Math.max(1, n);
}

/** Words as the reference counts them (letters, apostrophes and hyphens; digits are not words). */
export function readabilityWords(text: string): string[] {
  return normalize(text).match(WORD_RE) ?? [];
}

/** Sentences: split after . ! ? followed by whitespace, and on "..."; keep only pieces with a letter. */
export function splitSentences(text: string): string[] {
  return normalize(text)
    .split(/(?<=[.!?])\s+|\.\.\./)
    .filter((s) => /[A-Za-z]/.test(s));
}

function normalize(text: string): string {
  return text.replace(/[‘’]/g, "'");
}

export interface ReadabilityStats {
  words: number;
  sentences: number;
  syllables: number;
  /** Flesch-Kincaid grade: 0.39 * W/S + 11.8 * Y/W - 15.59. */
  fkGrade: number;
  avgSentenceWords: number;
  maxSentenceWords: number;
  /** Percent of words with 3+ syllables, not counting longWordAllowlist entries. */
  pctLongWords: number;
  /** Distinct lowercase 3+ syllable words that counted (allowlist excluded). */
  longWords: string[];
}

export function readability(text: string, opts: { longWordAllowlist?: readonly string[] } = {}): ReadabilityStats {
  const words = readabilityWords(text);
  const sentences = splitSentences(text);
  const syl = words.map(countSyllables);
  const W = words.length;
  const S = sentences.length;
  const Y = syl.reduce((a, b) => a + b, 0);
  if (W === 0 || S === 0) {
    return { words: W, sentences: S, syllables: Y, fkGrade: 0, avgSentenceWords: 0, maxSentenceWords: 0, pctLongWords: 0, longWords: [] };
  }
  const allow = new Set((opts.longWordAllowlist ?? []).map((w) => w.toLowerCase()));
  const long = words.map((w) => w.toLowerCase()).filter((w, i) => syl[i]! >= 3 && !allow.has(w));
  return {
    words: W,
    sentences: S,
    syllables: Y,
    fkGrade: 0.39 * (W / S) + 11.8 * (Y / W) - 15.59,
    avgSentenceWords: W / S,
    maxSentenceWords: Math.max(...sentences.map((s) => readabilityWords(s).length)),
    pctLongWords: (100 * long.length) / W,
    longWords: [...new Set(long)].sort(),
  };
}
