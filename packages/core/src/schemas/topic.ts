import { z } from 'zod';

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
