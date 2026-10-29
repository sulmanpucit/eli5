import { z } from 'zod';

export const FakeLlmConfigSchema = z.object({
  provider: z.literal('fake'),
  /** Make the fake verifier return a failing fact-check (topic-loop tests). */
  failFactCheck: z.boolean().default(false),
});

/** LLM config. Later plans add the anthropic variant to this union. */
export const LlmConfigSchema = z.discriminatedUnion('provider', [FakeLlmConfigSchema]);
export type LlmConfig = z.infer<typeof LlmConfigSchema>;
