import { z } from 'zod';

/**
 * D-05: Chris through fal has no speed parameter, so narration is time-stretched after synthesis.
 * The owner approves the factor and engine from samples in plan 03; 1.06 is the provisional value.
 */
export const AudioSpeedConfigSchema = z.object({
  factor: z.number().min(0.9).max(1.2).default(1.06),
  engine: z.enum(['atempo', 'rubberband']).default('atempo'),
  /** Largest tempo nudge (either way) the duration loop may apply without a re-voice. */
  nudgeBand: z.number().min(0).max(0.05).default(0.02),
});

/**
 * D-16 / D-19: post-render music mix. The bed sits musicUnderVoiceDb below the voice (sidechain-ducked,
 * faded in/out), then the whole mix is mastered to targetLufs with a gentle limiter at limiterDb.
 * truePeakDb is the ceiling for the shipped (AAC) file: a higher measured true peak lowers the limiter
 * and re-masters (WR-07).
 */
export const AudioMixConfigSchema = z.object({
  musicUnderVoiceDb: z.number().min(0).max(40).default(17),
  fadeInSec: z.number().min(0).max(10).default(0.8),
  fadeOutSec: z.number().min(0).max(10).default(3),
  targetLufs: z.number().min(-30).max(-8).default(-14),
  truePeakDb: z.number().min(-6).max(0).default(-1.5),
  limiterDb: z.number().min(-12).max(0).default(-2),
  lufsTolerance: z.number().positive().max(3).default(0.5),
});
export type AudioMixConfig = z.infer<typeof AudioMixConfigSchema>;

export const AudioConfigSchema = z.object({
  speed: AudioSpeedConfigSchema.prefault({}),
  mix: AudioMixConfigSchema.prefault({}),
});
export type AudioConfig = z.infer<typeof AudioConfigSchema>;
