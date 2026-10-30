import { z } from 'zod';

export const FakeTtsConfigSchema = z.object({
  provider: z.literal('fake'),
  /** Synthetic speech rate for the fake provider. */
  msPerWord: z.number().int().positive().default(400),
});

/**
 * Edge neural TTS (free, unofficial endpoint). The default voice is natural and warm, matching the
 * "smart friend" narrator (D-02). Word boundaries are always requested (captions need them).
 */
export const EdgeTtsConfigSchema = z.object({
  provider: z.literal('edge'),
  voice: z.string().min(1).default('en-US-AndrewMultilingualNeural'),
  outputFormat: z.enum(['audio-24khz-48kbitrate-mono-mp3']).default('audio-24khz-48kbitrate-mono-mp3'),
});

/** TTS config: fake (default, offline) or edge. */
export const TtsConfigSchema = z.discriminatedUnion('provider', [FakeTtsConfigSchema, EdgeTtsConfigSchema]);
export type TtsConfig = z.infer<typeof TtsConfigSchema>;
