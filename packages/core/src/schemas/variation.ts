import { z } from 'zod';
import { BeatRoleSchema } from './script.js';

/** CONT-06 / D-07: the per-video pick, chosen in code and recorded on the job. */
export const VariationSchema = z.object({
  structure: z.string().min(1),
  hookStyle: z.string().min(1),
  analogyWorld: z.string().min(1),
});
export type Variation = z.infer<typeof VariationSchema>;

/** config/variation.yaml: role sequences per structure id, hook styles, analogy worlds and pairing limits. */
export const VariationCatalogSchema = z
  .object({
    structures: z.record(z.string().min(1), z.array(BeatRoleSchema).min(3)),
    hookStyles: z.array(z.string().min(1)).min(1),
    analogyWorlds: z.array(z.string().min(1)).min(1),
    incompatible: z.array(z.object({ hookStyle: z.string().min(1), onlyWith: z.string().min(1) })).default([]),
  })
  .refine((c) => Object.keys(c.structures).length > 0, { message: 'at least one structure is required' });
export type VariationCatalog = z.infer<typeof VariationCatalogSchema>;
