import { z } from 'zod';

export const FakeTtsConfigSchema = z.object({
  provider: z.literal('fake'),
  /** Synthetic speech rate for the fake provider. */
  msPerWord: z.number().int().positive().default(400),
});

/** TTS config. Later plans add the edge variant to this union. */
export const TtsConfigSchema = z.discriminatedUnion('provider', [FakeTtsConfigSchema]);
export type TtsConfig = z.infer<typeof TtsConfigSchema>;
