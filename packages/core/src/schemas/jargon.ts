import { z } from 'zod';

/**
 * D-06 / script-audit.md §4.2-4.3: the single word-list source shared by the writer prompt and lintScript.
 * The pipeline loads it from config/prompts/jargon.yaml; core never reads files.
 */
export const JargonConfigSchema = z.object({
  /** Always a lint error. Matched as whole words plus the inflections s|es|ed|ing|ic|ical. */
  banned: z.array(z.object({ word: z.string().min(1), say: z.string().min(1) })).min(1),
  /** Allowed at most once and only with an everyday definition (prompt guidance; not linted in this phase). */
  explainOnce: z.array(z.string().min(1)).default([]),
  /** Made-for-Kids guard: addressing the viewer as a child is a lint error (whole word/phrase). */
  kidDirected: z.array(z.string().min(1)).default([]),
  /** No call to action of any kind (whole word/phrase). */
  cta: z.array(z.string().min(1)).default([]),
  /** Common long words that do not count toward the long-word percentage. */
  longWordAllowlist: z.array(z.string().min(1)).default([]),
});
export type JargonConfig = z.infer<typeof JargonConfigSchema>;
