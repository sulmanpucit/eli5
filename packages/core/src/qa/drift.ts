import type { Caption } from '../schemas/caption.js';

export interface OnsetDrift {
  /** Onsets matched to a caption start within 1 s. */
  n: number;
  medianAbsMs: number;
  p90AbsMs: number;
  /** median(delta, last quarter) - median(delta, first quarter): a drifting caption track grows this. */
  trendMs: number;
}

const median = (xs: readonly number[]): number => [...xs].sort((a, b) => a - b)[xs.length >> 1] ?? 0;

/** A caption whose previous word closes a sentence or clause: where the voice pauses and restarts. */
const CLAUSE_END = /[.?!,;:]["'’”)\]]*$/;

/**
 * Caption starts that a speech onset can belong to. Speech onsets (silencedetect silence_end values)
 * follow pauses, and the voice pauses at punctuation, so only clause starts are candidates. Matching
 * against every word start does not work: words are ~300 ms apart, so even a 6 % timing error finds a
 * "nearest" word within ~150 ms and the drift is invisible (measured on the Phase 2 job). With no
 * punctuation at all (fewer than 2 anchors) every word start is a candidate.
 */
function anchorStarts(captions: readonly Caption[]): number[] {
  const anchors = captions.filter((c, i) => i === 0 || CLAUSE_END.test(captions[i - 1]!.text.trim())).map((c) => c.startMs);
  return anchors.length >= 2 ? anchors : captions.map((c) => c.startMs);
}

/**
 * VID-06 / D-18 caption-audio drift (RESEARCH "Onset drift"), pure. Each detected speech onset is paired
 * with the nearest clause-start caption; delta = startMs - onset. Onsets with no candidate within 1 s are
 * not clause onsets and are dropped. Calibrated on the Phase 2 live job: median 37 ms, p90 83 ms, trend
 * -17 ms; the same captions off by a 1.06 speed factor give median ~420 ms and trend ~-240 ms.
 */
export function onsetDrift(onsetsMs: readonly number[], captions: readonly Caption[]): OnsetDrift {
  const starts = anchorStarts(captions);
  const d = onsetsMs
    .map((o) => {
      let best = Infinity;
      for (const s of starts) if (Math.abs(s - o) < Math.abs(best)) best = s - o;
      return best;
    })
    .filter((x) => Math.abs(x) < 1000);
  const abs = d.map(Math.abs).sort((a, b) => a - b);
  const q = Math.max(1, Math.floor(d.length / 4));
  return {
    n: d.length,
    medianAbsMs: abs[abs.length >> 1] ?? 0,
    p90AbsMs: abs[Math.floor(abs.length * 0.9)] ?? 0,
    trendMs: d.length === 0 ? 0 : median(d.slice(-q)) - median(d.slice(0, q)),
  };
}
