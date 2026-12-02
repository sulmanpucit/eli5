import { z } from 'zod';

export const ClaimLabelSchema = z.enum(['accurate', 'oversimplified_but_fair', 'misleading', 'false']);
export type ClaimLabel = z.infer<typeof ClaimLabelSchema>;

/** script-audit §4.5: claims point at a beat and a field so revisions can target one beat. */
export const ClaimWhereSchema = z.enum(['narration', 'visual', 'labels', 'analogy']);
export type ClaimWhere = z.infer<typeof ClaimWhereSchema>;

export const ClaimSchema = z.object({
  claim: z.string().describe('One factual claim made by the script, quoted or closely paraphrased'),
  label: ClaimLabelSchema,
  reason: z.string().describe('Why this label was chosen'),
  fix: z.string().nullable().describe('A corrected wording when the claim is misleading or false, otherwise null'),
  beatId: z.string().nullable().describe('Beat where the claim first appears (e.g. "b5"), or null for the top-level analogy'),
  where: ClaimWhereSchema.describe('Which part of the script carries the claim'),
});
export type Claim = z.infer<typeof ClaimSchema>;

export const FactCheckSchema = z.object({
  claims: z.array(ClaimSchema),
  summary: z.string(),
});
export type FactCheck = z.infer<typeof FactCheckSchema>;

const PASSING: ReadonlySet<ClaimLabel> = new Set<ClaimLabel>(['accurate', 'oversimplified_but_fair']);

/**
 * D-09: the verdict is computed in code, never by the verifier.
 * Passes only when there is at least one claim and every claim is accurate or oversimplified_but_fair.
 * Zero claims means a broken verifier and is a failure.
 */
export function factCheckPasses(fc: FactCheck): boolean {
  return fc.claims.length > 0 && fc.claims.every((c) => PASSING.has(c.label));
}

/** Claims labelled misleading or false (used as revision feedback and rejection reasons). */
export function failingClaims(fc: FactCheck): Claim[] {
  return fc.claims.filter((c) => !PASSING.has(c.label));
}
