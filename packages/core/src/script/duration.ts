import type { DurationConfig } from '../schemas/config/index.js';

export type DurationDecision =
  | { kind: 'ok' }
  | { kind: 'nudge'; factor: number }
  | { kind: 'revise'; direction: 'tighten' | 'extend'; words: number };

export interface SpeedState {
  /** Factor the measured take was sped up with. */
  factor: number;
  /** Owner-approved factor (audio.speed.factor); nudges stay within nudgeBand of it. */
  baseFactor: number;
  /** Largest allowed |nudged factor - baseFactor|; 0 disables nudging. */
  nudgeBand: number;
}

export interface DurationCheckConfig extends Pick<DurationConfig, 'windowMs' | 'targetSec' | 'wordsPerSec'> {
  /** Silent tail after the last word (render.tailMs). It does not scale with the tempo. Default 0. */
  tailMs?: number;
}

/** Safety margin inside the window that a nudge aims for (1 s). */
const MARGIN_MS = 1000;
const MIN_REVISE_WORDS = 10;

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * AUD-03 / D-08 (RESEARCH Pattern 9): decide what to do with a take whose final video length is
 * `durationMs` (last word end after the speed-up + tail).
 * - Inside windowMs: ok.
 * - Too long / short: a tempo nudge (no re-voice) when a factor within nudgeBand of the approved one
 *   lands the video inside the window. The ideal factor aims 1 s inside the window edge
 *   (f' = factor x durationMs / (edge -/+ 1000)); when that is outside the band, the band edge is used if
 *   it still lands inside the window.
 * - Otherwise one length revision: words = round(|actualSec - mean(targetSec)| x wordsPerSec x factor), at least 10.
 */
export function checkDuration(durationMs: number, cfg: DurationCheckConfig, speed: SpeedState): DurationDecision {
  const [lo, hi] = cfg.windowMs;
  if (durationMs >= lo && durationMs <= hi) return { kind: 'ok' };
  const tooLong = durationMs > hi;
  const tail = cfg.tailMs ?? 0;
  const speech = Math.max(durationMs - tail, 1);
  /** Video length if this take were sped up with `f` instead of speed.factor. */
  const projected = (f: number): number => (speech * speed.factor) / f + tail;
  const inside = (ms: number): boolean => ms >= lo && ms <= hi;

  if (speed.nudgeBand > 0) {
    const goal = tooLong ? hi - MARGIN_MS : lo + MARGIN_MS;
    const raw = (speed.factor * speech) / Math.max(goal - tail, 1);
    // Round away from the window edge (faster when too long, slower when too short) to keep the margin.
    const ideal = tooLong ? Math.ceil(raw * 1000 - 1e-6) / 1000 : Math.floor(raw * 1000 + 1e-6) / 1000;
    const minF = speed.baseFactor - speed.nudgeBand;
    const maxF = speed.baseFactor + speed.nudgeBand;
    if (ideal >= minF - 1e-9 && ideal <= maxF + 1e-9 && inside(projected(ideal))) return { kind: 'nudge', factor: ideal };
    const edge = round3(tooLong ? maxF : minF);
    if (edge !== round3(speed.factor) && inside(projected(edge)) && (tooLong ? edge > speed.factor : edge < speed.factor)) {
      return { kind: 'nudge', factor: edge };
    }
  }

  const actualSec = durationMs / 1000;
  const targetMid = (cfg.targetSec[0] + cfg.targetSec[1]) / 2;
  const words = Math.max(MIN_REVISE_WORDS, Math.round(Math.abs(actualSec - targetMid) * cfg.wordsPerSec * speed.factor));
  return { kind: 'revise', direction: tooLong ? 'tighten' : 'extend', words };
}

/** D-08: writer feedback for a length revision. */
export function lengthFeedback(decision: Extract<DurationDecision, { kind: 'revise' }>, actualMs: number, windowMs: readonly [number, number]): string {
  const sec = (actualMs / 1000).toFixed(1);
  const win = `${windowMs[0] / 1000}-${windowMs[1] / 1000} s`;
  return decision.direction === 'tighten'
    ? `The narration ran ${sec} s, longer than the ${win} window. Tighten by about ${decision.words} words: cut repetition and side details, keep every beat, the facts and the structure.`
    : `The narration ran ${sec} s, shorter than the ${win} window. Extend by about ${decision.words} words by adding one concrete sentence to the wow or callback beat; do not add new claims elsewhere.`;
}
