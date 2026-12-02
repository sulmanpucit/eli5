import { z } from 'zod';
import { SAFETY_CATEGORIES } from '../topics/safety-prefilter.js';

/** Zod mirror of the Topic port type. Used as the checkpoint schema of the topic.tN stages. */
export const TopicSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  category: z.string().min(1),
  source: z.enum(['seed', 'cli', 'fake']),
});

/** D-05 subject areas. */
export const SeedCategorySchema = z.enum([
  'science-nature',
  'tech-how-things-work',
  'everyday-life-body',
  'history-society',
]);
export type SeedCategory = z.infer<typeof SeedCategorySchema>;

/** One entry of seeds/seeds.json (D-06, D-07). */
export const SeedSchema = z.object({
  id: z.string().regex(/^(sci|tech|life|hist)-\d{3}$/),
  question: z
    .string()
    .trim()
    .min(5)
    .refine((q) => q.endsWith('?'), { message: 'seed questions must end with "?"' }),
  category: SeedCategorySchema,
});
export type Seed = z.infer<typeof SeedSchema>;

export const SeedFileSchema = z.array(SeedSchema);

/** Every seed in seeds/seeds.json has been used or rejected. */
export class TopicsExhaustedError extends Error {
  override name = 'TopicsExhaustedError';
}

/** CONT-02 / D-13: classifier verdict. Closed enum: anything other than 'ok' rejects (T-02-08). */
export const SafetyVerdictSchema = z.enum(['ok', ...SAFETY_CATEGORIES]);
export type SafetyVerdict = z.infer<typeof SafetyVerdictSchema>;

export const TopicSafetySchema = z.object({
  verdict: SafetyVerdictSchema,
  reason: z.string(),
});
export type TopicSafety = z.infer<typeof TopicSafetySchema>;

/** D-12 grey-band tie-break: would one 75-second explainer fully answer both questions? */
export const SameQuestionSchema = z.object({
  same: z.boolean(),
  reason: z.string(),
});
export type SameQuestion = z.infer<typeof SameQuestionSchema>;

/** Checkpoint of the safety.cN stage. status 'error' = classifier failure (fail closed, not cached on the topic). */
export const SafetyCheckSchema = z.object({
  status: z.enum(['ok', 'unsafe', 'error']),
  verdict: SafetyVerdictSchema.nullable(),
  reason: z.string(),
  source: z.enum(['cache', 'prefilter', 'classifier']),
});
export type SafetyCheck = z.infer<typeof SafetyCheckSchema>;

/** Checkpoint of the dedupe.cN stage. */
export const DedupeCheckSchema = z.object({
  duplicateOf: z.string().nullable(),
  score: z.number().min(0).max(1).nullable(),
  via: z.enum(['exact', 'llm']).nullable(),
  checked: z.number().int().nonnegative(),
});
export type DedupeCheck = z.infer<typeof DedupeCheckSchema>;
