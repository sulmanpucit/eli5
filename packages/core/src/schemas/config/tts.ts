import { z } from 'zod';

export const FakeTtsConfigSchema = z.object({
  provider: z.literal('fake'),
  /** Synthetic speech rate (Pitfall 2: 340 ms/word keeps the 220-word fixture inside 62-88 s after the speed-up). */
  msPerWord: z.number().int().positive().default(340),
  /** Test hook for the duration loop: the first N takes of an adapter instance speak slowFactor times slower. */
  slowTakes: z.number().int().nonnegative().default(0),
  slowFactor: z.number().positive().default(1.5),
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

/**
 * D-01 / AUD-01 / AUD-05: ElevenLabs v4 through fal.ai's queue API, one channel voice (Chris) for every
 * video. `voices` is kept as a pool for later but the adapter always uses `voice`. D-03: no fallback to
 * another voice or provider; a failed take skips the slot.
 */
export const FalTtsConfigSchema = z.object({
  provider: z.literal('fal'),
  voice: z.string().min(1).default('Chris'),
  voices: z.array(z.string().min(1)).min(1).default(['Chris']),
  model: z.literal('elevenlabs/tts/eleven-v4').default('elevenlabs/tts/eleven-v4'),
  outputFormat: z.enum(['mp3_44100_128']).default('mp3_44100_128'),
  stability: z.number().min(0).max(1).optional(),
  similarityBoost: z.number().min(0).max(1).optional(),
  seed: z.number().int().nonnegative().optional(),
  /** D-04: USD per 1000 characters (fal price for eleven-v4). */
  costPer1kChars: z.number().nonnegative().default(0.08),
  pollIntervalMs: z.number().int().positive().default(1500),
  pollTimeoutMs: z.number().int().positive().default(300000),
  /** T-02-16: bounded retries for 429/5xx/network on status, result and download (WR-10: submit retries 429/5xx only). */
  retries: z.number().int().min(0).max(5).default(3),
  /** WR-05: per-request timeout for submit, status and result calls (a stalled socket is retried). */
  requestTimeoutMs: z.number().int().positive().default(30000),
  /** WR-05: timeout for the whole audio download (headers and body). */
  downloadTimeoutMs: z.number().int().positive().default(120000),
  /** T-02-13: download cap for the narration file. */
  maxDownloadBytes: z.number().int().positive().default(20000000),
});
export type FalTtsConfig = z.infer<typeof FalTtsConfigSchema>;

/** TTS config: fake (default, offline), edge (free dev voice) or fal (Chris, the channel voice). */
export const TtsConfigSchema = z.discriminatedUnion('provider', [FakeTtsConfigSchema, EdgeTtsConfigSchema, FalTtsConfigSchema]);
export type TtsConfig = z.infer<typeof TtsConfigSchema>;
