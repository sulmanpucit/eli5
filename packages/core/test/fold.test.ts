import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FalTimestampChunkSchema, alignCaptionsToScript, foldCharTimings } from '../src/index.js';

const chunks = FalTimestampChunkSchema.array().parse(
  JSON.parse(readFileSync(new URL('./fixtures/chris-timestamps.json', import.meta.url), 'utf8')),
);
const skyBlue = (JSON.parse(readFileSync(new URL('./fixtures/chris-sky-blue-text.json', import.meta.url), 'utf8')) as { text: string }).text;

describe('foldCharTimings (D-02, AUD-02)', () => {
  const folded = foldCharTimings(chunks);

  it('folds the real Chris take into 220 words', () => {
    expect(chunks.length).toBeGreaterThan(1);
    expect(folded).toHaveLength(220);
  });

  it('has monotonic start times and a last word ending at about 78.48 s', () => {
    for (let i = 1; i < folded.length; i++) expect(folded[i]!.startMs).toBeGreaterThanOrEqual(folded[i - 1]!.startMs);
    expect(folded.at(-1)!.endMs).toBeCloseTo(78480, -1);
    for (const c of folded) expect(c.endMs).toBeGreaterThanOrEqual(c.startMs);
  });

  it('applies the leading-space rule and keeps punctuation', () => {
    expect(folded[0]!.text).toBe('Why');
    for (const c of folded.slice(1)) expect(c.text.startsWith(' ')).toBe(true);
    expect(folded[4]!.text).toBe(' blue?');
    expect(folded.every((c) => c.confidence === null && c.timestampMs === (c.startMs + c.endMs) / 2)).toBe(true);
  });

  it('aligns 1:1 with the sky-blue script', () => {
    const aligned = alignCaptionsToScript(folded, skyBlue);
    expect(aligned).toHaveLength(220);
    expect(aligned.map((c) => c.text.trim())).toEqual(skyBlue.split(/\s+/).filter(Boolean));
  });

  it('handles a word split across two chunks', () => {
    const caps = foldCharTimings([
      { characters: ['H', 'i', ' ', 't'], character_start_times_seconds: [0, 0.1, 0.2, 0.3], character_end_times_seconds: [0.1, 0.2, 0.3, 0.4] },
      { characters: ['h', 'e', 'r', 'e', '.'], character_start_times_seconds: [0.4, 0.5, 0.6, 0.7, 0.8], character_end_times_seconds: [0.5, 0.6, 0.7, 0.8, 1.2] },
    ]);
    expect(caps.map((c) => c.text)).toEqual(['Hi', ' there.']);
    expect(caps[1]).toMatchObject({ startMs: 300, endMs: 1200 });
  });

  it('rejects a chunk whose arrays differ in length (T-02-14)', () => {
    expect(
      FalTimestampChunkSchema.safeParse({ characters: ['a', 'b'], character_start_times_seconds: [0], character_end_times_seconds: [0, 1] }).success,
    ).toBe(false);
  });
});
