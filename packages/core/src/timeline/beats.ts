import { normWord } from '../captions/align.js';
import type { Caption } from '../schemas/caption.js';
import { DIAGRAM_SCENES, type SceneType } from '../schemas/script.js';

/** Where one script beat sits on the timeline, in caption indices and milliseconds. */
export interface BeatRange {
  beatId: string;
  /** Index of the beat's first caption (word). */
  firstWord: number;
  /** Index of the beat's last caption (word), inclusive. */
  lastWord: number;
  /** Beat 1 starts at 0; every later beat starts leadMs before its first word. */
  startMs: number;
  /** The next beat's startMs; the last beat ends at durationMs. */
  endMs: number;
  /** When the beat's last word ends. */
  speechEndMs: number;
}

/** Only the parts of a script the timeline needs (older cached scripts still fit this shape). */
export interface TimelineScript {
  beats: readonly { id: string; narration: string }[];
}

/** Pitfall 3: count words exactly as alignCaptionsToScript does (a lone dash is not a word). */
function beatWords(narration: string): string[] {
  return narration.split(/\s+/).filter((w) => normWord(w) !== '');
}

/**
 * VID-02 / RESEARCH Pattern 1: beat time ranges taken from caption indices. Captions are 1:1 with the
 * narration words (alignCaptionsToScript), so beat i covers the next n_i captions. A total mismatch means
 * the script and captions diverged, so this throws instead of letting every later beat drift.
 */
export function beatRanges(script: TimelineScript, captions: readonly Caption[], durationMs: number, leadMs = 120): BeatRange[] {
  const total = script.beats.reduce((n, b) => n + beatWords(b.narration).length, 0);
  if (total !== captions.length) {
    throw new Error(`beat timeline: script has ${total} words but there are ${captions.length} captions`);
  }
  let idx = 0;
  const partial = script.beats.map((b, i) => {
    const n = beatWords(b.narration).length;
    if (n === 0) throw new Error(`beat timeline: beat ${b.id} has no spoken words`);
    const first = captions[idx]!;
    const last = captions[idx + n - 1]!;
    const range = {
      beatId: b.id,
      firstWord: idx,
      lastWord: idx + n - 1,
      startMs: i === 0 ? 0 : Math.max(0, first.startMs - leadMs),
      speechEndMs: last.endMs,
    };
    idx += n;
    return range;
  });
  return partial.map((r, i) => ({ ...r, endMs: partial[i + 1]?.startMs ?? durationMs }));
}

/**
 * The startMs of the first caption inside the beat where `phrase` begins (normalized, case-insensitive),
 * or null when the phrase is not spoken in that beat (the caller then spreads its cues evenly).
 */
export function cueMs(captions: readonly Caption[], range: { firstWord: number; lastWord: number }, phrase: string): number | null {
  const want = phrase.split(/\s+/).map(normWord).filter((w) => w !== '');
  if (want.length === 0) return null;
  for (let i = range.firstWord; i + want.length - 1 <= range.lastWord; i++) {
    let ok = true;
    for (let j = 0; j < want.length; j++) {
      const c = captions[i + j];
      if (!c || normWord(c.text) !== want[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return captions[i]!.startMs;
  }
  return null;
}

export type SceneRenderer = '3d' | 'diagram2d';

/** RESEARCH Pattern 3 / D-01: the four diagram scenes are 2D cut-paper; the framing scenes are lite 3D. */
export function rendererFor(scene: SceneType): SceneRenderer {
  return DIAGRAM_SCENES.includes(scene) ? 'diagram2d' : '3d';
}
