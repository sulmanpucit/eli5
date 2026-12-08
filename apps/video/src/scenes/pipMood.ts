import type { RenderBeat } from '@eli5/core';
import { life, type Vec3 } from '../timeline';

/**
 * D-02 / RESEARCH Pattern 3: Pip's mood follows the beat role. A pure map from (role, emphasis cue,
 * beat-local time) to PipLite's props plus a head-look offset (PipLite has no nod/look-up prop, so the
 * look target moves instead: up for "curious", a short up-down for "nod").
 *
 *  - hook, question  -> curious: looks up (at the question in the sky)
 *  - wrong_guess     -> squint
 *  - reveal, wow     -> spark on the emphasis word
 *  - callback        -> nod on the emphasis word (or mid-beat)
 *  - close           -> wave goodbye at the end
 *  - picture / other -> idle (PipLite's own bob and blinks keep him moving, Pitfall 2)
 */
export interface PipMoodProps {
  spark: number;
  squint: number;
  wave: number;
  /** Added to the look target's height (world units): + looks up, a sine for a nod. */
  lookUp: number;
}

export type MoodBeat = Pick<RenderBeat, 'role' | 'startMs' | 'endMs' | 'emphasisMs'>;

export function pipMood(beat: MoodBeat, t: number): PipMoodProps {
  const durS = Math.max(0.5, (beat.endMs - beat.startMs) / 1000);
  const cue = beat.emphasisMs === null ? null : Math.max(0, (beat.emphasisMs - beat.startMs) / 1000);
  const mood: PipMoodProps = { spark: 0, squint: 0, wave: 0, lookUp: 0 };
  switch (beat.role) {
    case 'hook':
    case 'question':
      mood.lookUp = 2.2 * life(t, 0.1, Math.max(0.6, durS - 0.5), 0.5, 0.5);
      break;
    case 'wrong_guess':
      mood.squint = life(t, 0.3, Math.max(0.6, durS - 0.4), 0.25, 0.3);
      break;
    case 'reveal':
    case 'wow': {
      const at = cue ?? durS * 0.4;
      mood.spark = life(t, at - 0.1, at + 1.3, 0.2, 0.4);
      break;
    }
    case 'callback': {
      const at = cue ?? durS * 0.4;
      const k = life(t, at - 0.05, at + 1.1, 0.1, 0.2);
      mood.lookUp = k * Math.sin((t - at) * Math.PI * 4) * 1.4;
      break;
    }
    case 'close':
      mood.wave = life(t, Math.max(0, durS - 2.4), durS + 1, 0.25, 0.3);
      break;
    default:
      break;
  }
  return mood;
}

/**
 * The look target with the mood's look-up / nod offset applied. The offset scales with the target's
 * distance from Pip so the head tilt is about the same in the mini canvas and on the island.
 */
export function moodLook(base: Vec3, mood: PipMoodProps, pipPos: Vec3 = [0, 0, 0]): Vec3 {
  const dist = Math.hypot(base[0] - pipPos[0], base[2] - pipPos[2]);
  return [base[0], base[1] + mood.lookUp * Math.max(1, dist / 3), base[2]];
}
