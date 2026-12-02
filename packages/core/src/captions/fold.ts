import { z } from 'zod';
import type { Caption } from '../schemas/caption.js';

/**
 * One chunk of fal ElevenLabs v4 `timestamps` (T-02-14: the three arrays must be the same length).
 * Chunks split at arbitrary character positions, even mid-word.
 */
export const FalTimestampChunkSchema = z
  .object({
    characters: z.array(z.string()),
    character_start_times_seconds: z.array(z.number()),
    character_end_times_seconds: z.array(z.number()),
  })
  .refine(
    (c) =>
      c.characters.length === c.character_start_times_seconds.length &&
      c.characters.length === c.character_end_times_seconds.length,
    { message: 'timestamp chunk arrays differ in length' },
  );
export type FalTimestampChunk = z.infer<typeof FalTimestampChunkSchema>;

/**
 * D-02 / AUD-02 (RESEARCH Pattern 7, port of the owner's check.py): concatenate every chunk, then split
 * on whitespace. A word starts at its first character's start time and ends at its last character's end
 * time; punctuation stays on the word ("blue?"). Leading-space rule: the first caption has no leading
 * space, every later caption starts with ' '.
 */
export function foldCharTimings(chunks: readonly FalTimestampChunk[]): Caption[] {
  const chars: string[] = [];
  const st: number[] = [];
  const en: number[] = [];
  for (const c of chunks) {
    chars.push(...c.characters);
    st.push(...c.character_start_times_seconds);
    en.push(...c.character_end_times_seconds);
  }

  const out: Caption[] = [];
  let cur = '';
  let s0 = 0;
  let last = 0;
  const flush = (): void => {
    if (!cur) return;
    const startMs = s0 * 1000;
    const endMs = last * 1000;
    out.push({ text: (out.length ? ' ' : '') + cur, startMs, endMs, timestampMs: (startMs + endMs) / 2, confidence: null });
    cur = '';
  };
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    if (/\s/.test(ch)) {
      flush();
    } else {
      if (!cur) s0 = st[i]!;
      cur += ch;
      last = en[i]!;
    }
  }
  flush();
  return out;
}
