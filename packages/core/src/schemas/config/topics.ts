import { z } from 'zod';

export const FakeTopicsConfigSchema = z.object({
  provider: z.literal('fake'),
});

/** Topic source config. Later plans add variants (e.g. seed file) to this union. */
export const TopicsConfigSchema = z.discriminatedUnion('provider', [FakeTopicsConfigSchema]);
export type TopicsConfig = z.infer<typeof TopicsConfigSchema>;
