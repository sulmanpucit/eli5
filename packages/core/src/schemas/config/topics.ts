import { z } from 'zod';
import { SeedCategorySchema } from '../topic.js';

/** D-11 category rotation order. */
export const DEFAULT_ROTATION = ['science-nature', 'tech-how-things-work', 'everyday-life-body', 'history-society'] as const;

/** Topic selection settings shared by every topic source. */
const TopicSelectionShape = {
  /** D-14: warn when fewer unused topics than this remain; at 0 the slot is skipped. */
  lowWater: z.number().int().nonnegative().default(20),
  /** D-11: category rotation order. */
  rotation: z.array(SeedCategorySchema).min(1).default([...DEFAULT_ROTATION]),
  /** D-12: Jaccard floor of the grey band that goes to the LLM tie-break (score 1 = duplicate). */
  dedupe: z.object({ grey: z.number().min(0).max(1).default(0.3) }).prefault({}),
};

export const FakeTopicsConfigSchema = z.object({
  provider: z.literal('fake'),
  ...TopicSelectionShape,
});

/** D-10/D-11: next unused seed from paths.seedsFile in category rotation, tracked in libSQL. */
export const SeedFileTopicsConfigSchema = z.object({
  provider: z.literal('seed-file'),
  ...TopicSelectionShape,
});

/** Topic source config. Later plans add variants (e.g. reddit) to this union. */
export const TopicsConfigSchema = z.discriminatedUnion('provider', [FakeTopicsConfigSchema, SeedFileTopicsConfigSchema]);
export type TopicsConfig = z.infer<typeof TopicsConfigSchema>;
