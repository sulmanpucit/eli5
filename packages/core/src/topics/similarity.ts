/**
 * D-12 near-duplicate detection for topic questions (RESEARCH Pattern 4).
 *
 * normalizeQuestion lowercases, folds curly quotes, strips punctuation, drops question-frame and
 * common stopwords BEFORE stemming, then stems with a small suffix stripper (ies->y, then ing, ed,
 * es, s; a stem must keep at least 3 characters). jaccard compares the resulting token sets.
 *
 * Calibration, measured on the real 100-seed file:
 * - score 1.0: "Why is the sky blue?" vs "What makes the sky blue?", "Why do we yawn?" vs
 *   "What causes yawning?" -> duplicate, no LLM call.
 * - 0.80: "How does a refrigerator keep food cold?" vs "How did people keep food cold before
 *   refrigerators?" is the highest real pair, and it is two DIFFERENT videos (mechanism vs history).
 *   That is why only an identical content set auto-skips; everything in the grey band goes to an
 *   LLM tie-break whose verdict is cached.
 * - 0.33: "Why is the ocean salty?" vs "Why is the sea salty?" (synonyms), which is why the grey
 *   floor sits at 0.30.
 * - below 0.30: distinct.
 */

const STOPWORDS = new Set([
  // question frames
  'why', 'how', 'what', 'when', 'where', 'who', 'which', 'does', 'do', 'did', 'is', 'are', 'was',
  'were', 'can', 'could', 'make', 'makes', 'made', 'cause', 'causes', 'caused',
  // people / pronouns
  'we', 'our', 'us', 'you', 'your', 'people', 'they', 'their', 'it', 'its', 'i', 'my', 'me',
  // articles, prepositions, conjunctions
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'but', 'so', 'at', 'by', 'as', 'with',
  'from', 'into', 'up', 'if', 'than', 'then',
  // common filler
  'be', 'been', 'being', 'there', 'this', 'that', 'these', 'those', 'all', 'some', 'very', 'get', 'gets',
  'got', 'much', 'many', 'thing', 'things', 'work', 'works', 'have', 'has', 'had', 'will', 'would', 'should', 'just',
]);

const MIN_STEM = 3;

function stem(word: string): string {
  if (word.endsWith('ies') && word.length - 3 + 1 >= MIN_STEM) return `${word.slice(0, -3)}y`;
  for (const suffix of ['ing', 'ed', 'es', 's']) {
    if (word.endsWith(suffix) && word.length - suffix.length >= MIN_STEM) return word.slice(0, -suffix.length);
  }
  return word;
}

/** Content tokens of a question: normalized, stopword-free, stemmed, de-duplicated (first-seen order). */
export function normalizeQuestion(q: string): string[] {
  const words = q
    .toLowerCase()
    .replace(/[‘’‛′]/g, "'")
    .replace(/'s\b/g, '')
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .replace(/['-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w));
  return [...new Set(words.map(stem))];
}

/** Jaccard similarity of two token lists treated as sets; 0 when both are empty. */
export function jaccard(a: readonly string[], b: readonly string[]): number {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size === 0 && sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}

export type PairClass = 'duplicate' | 'grey' | 'distinct';

/** score 1 -> duplicate; score >= grey floor -> grey (LLM tie-break); else distinct. */
export function classifyPair(score: number, opts: { grey: number } = { grey: 0.3 }): PairClass {
  if (score >= 1) return 'duplicate';
  if (score >= opts.grey) return 'grey';
  return 'distinct';
}

/** Convenience: jaccard of two raw questions. */
export function questionSimilarity(a: string, b: string): number {
  return jaccard(normalizeQuestion(a), normalizeQuestion(b));
}
