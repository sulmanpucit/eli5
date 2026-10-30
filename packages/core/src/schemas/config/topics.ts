import { z } from 'zod';

export const FakeTopicsConfigSchema = z.object({
  provider: z.literal('fake'),
});

/** D-08: next unused seed from paths.seedsFile, in file order, tracked in libSQL. */
export const SeedFileTopicsConfigSchema = z.object({
  provider: z.literal('seed-file'),
});

/** Topic source config. Later plans add variants (e.g. reddit, llm topic bank) to this union. */
export const TopicsConfigSchema = z.discriminatedUnion('provider', [FakeTopicsConfigSchema, SeedFileTopicsConfigSchema]);
export type TopicsConfig = z.infer<typeof TopicsConfigSchema>;
