import type { DurationConfig } from '../schemas/config/index.js';

export interface WordTargets {
  /** Soft target (prompt and lint warning). */
  min: number;
  max: number;
  /** Hard gate (lint error): the soft range widened by 5% each way. */
  hardMin: number;
  hardMax: number;
}

/**
 * D-08: word targets from the voiceover target seconds and the measured pace after the speed-up.
 * min/max = round(targetSec * wordsPerSec * factor); hardMin = ceil(min * 0.95), hardMax = floor(max * 1.05).
 */
export function targetWordRange(
  duration: Pick<DurationConfig, 'targetSec' | 'wordsPerSec'>,
  factor: number,
): WordTargets {
  const pace = duration.wordsPerSec * factor;
  const min = Math.round(duration.targetSec[0] * pace);
  const max = Math.round(duration.targetSec[1] * pace);
  return { min, max, hardMin: Math.ceil(min * 0.95), hardMax: Math.floor(max * 1.05) };
}
