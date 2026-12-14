import { z } from 'zod';

export const FakeLlmConfigSchema = z.object({
  provider: z.literal('fake'),
  /** Make the fake verifier return a failing fact-check (topic-loop tests). */
  failFactCheck: z.boolean().default(false),
});

export const LlmEffortSchema = z.enum(['low', 'medium', 'high']);

/**
 * CONT-03 / CONT-04: Haiku writes, a stronger Sonnet verifies. Model ids are config values, never
 * hard-coded in the adapter. No sampling parameters exist here on purpose (API 2026-10-21 rejects them).
 */
export const AnthropicLlmConfigSchema = z.object({
  provider: z.literal('anthropic'),
  writerModel: z.string().min(1).default('claude-haiku-5-5'),
  verifierModel: z.string().min(1).default('claude-sonnet-5-5'),
  writerEffort: LlmEffortSchema.default('low'),
  verifierEffort: LlmEffortSchema.default('high'),
  /** CONT-02 / D-12: topic safety classifier and near-duplicate tie-break. */
  classifierModel: z.string().min(1).default('claude-haiku-5-5'),
  classifierEffort: LlmEffortSchema.default('low'),
  /**
   * CR-02: per-role output budgets. Adaptive thinking counts against max_tokens, and the writer emits a
   * large structured script (6-9 beats with visuals), so it needs the biggest budget.
   */
  writerMaxTokens: z.number().int().min(1024).default(16000),
  verifierMaxTokens: z.number().int().min(1024).default(16000),
  classifierMaxTokens: z.number().int().min(1024).default(4000),
  /**
   * D-19 / OPS-06: USD per million tokens by model id, used only for the per-video cost ESTIMATE in
   * video_log (never for billing). A model missing here costs 0 and is listed as unpriced.
   */
  pricing: z
    .record(z.string(), z.object({ inputPerMTok: z.number().nonnegative(), outputPerMTok: z.number().nonnegative() }))
    .default({
      'claude-haiku-5-5': { inputPerMTok: 0.1, outputPerMTok: 0.5 },
      'claude-sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10 },
    }),
});

/** LLM config: fake (default, offline) or anthropic. */
export const LlmConfigSchema = z.discriminatedUnion('provider', [FakeLlmConfigSchema, AnthropicLlmConfigSchema]);
export type LlmConfig = z.infer<typeof LlmConfigSchema>;
