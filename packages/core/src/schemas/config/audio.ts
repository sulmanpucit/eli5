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

export const AudioConfigSchema = z.object({
  speed: AudioSpeedConfigSchema.prefault({}),
});
export type AudioConfig = z.infer<typeof AudioConfigSchema>;
