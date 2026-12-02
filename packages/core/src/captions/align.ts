import { TtsError } from '../errors.js';
import type { Caption } from '../schemas/caption.js';

/** Comparison form of a word: lower case, curly apostrophe folded, only [a-z0-9']. */
export function normWord(w: string): string {
  return w
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[^a-z0-9']/g, '');
}

/**
 * D-20 / AUD-02: assert the timed words match the script words 1:1, in order, and return captions whose
 * display text is the script word (punctuation kept, as written). Words whose normal form is empty
 * (a stray dash) are dropped from both sides. Throws TtsError kind 'timings' naming the first mismatch,
 * so a take can never silently drop or shift a caption.
 */
export function alignCaptionsToScript(captions: readonly Caption[], narration: string): Caption[] {
  const words = narration.split(/\s+/).filter((w) => normWord(w) !== '');
  const timed = captions.filter((c) => normWord(c.text) !== '');
  const n = Math.min(words.length, timed.length);
  for (let i = 0; i < n; i++) {
    const a = normWord(words[i]!);
    const b = normWord(timed[i]!.text);
    if (a !== b) {
      throw new TtsError(`caption/script word ${i} mismatch: script "${words[i]}" vs timed "${timed[i]!.text.trim()}"`, 'timings');
    }
  }
  if (words.length !== timed.length) {
    throw new TtsError(`caption/script word count mismatch at word ${n}: script ${words.length} vs timed ${timed.length}`, 'timings');
  }
  return timed.map((c, i) => ({ ...c, text: (i === 0 ? '' : ' ') + words[i]! }));
}

/** D-05 / Pitfall 9: captions for audio sped up by `factor` (every time divided by the same factor). */
export function scaleCaptions(captions: readonly Caption[], factor: number): Caption[] {
  if (!(factor > 0)) throw new RangeError(`invalid speed factor ${factor}`);
  return captions.map((c) => ({
    ...c,
    startMs: c.startMs / factor,
    endMs: c.endMs / factor,
    timestampMs: c.timestampMs === null ? null : c.timestampMs / factor,
  }));
}
