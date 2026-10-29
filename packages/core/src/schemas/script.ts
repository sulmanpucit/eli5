import { z } from 'zod';

export const BeatSchema = z.object({
  kind: z.enum(['explanation', 'analogy', 'twist']),
  narration: z.string().describe('Spoken narration for this beat, in plain friendly language'),
  diagramCue: z.string().nullable().describe('Optional visual cue for a diagram scene; unused until Phase 3'),
});
export type Beat = z.infer<typeof BeatSchema>;

export const ScriptSchema = z.object({
  hook: z
    .string()
    .describe('D-03: the seed question itself or a punchier rewording of it; spoken and shown in the first ~2s'),
  beats: z.array(BeatSchema).min(3).max(8),
  analogy: z.string().describe('The central everyday analogy the explanation relies on'),
  loopBackClose: z
    .string()
    .describe('D-04: final line that flows naturally back into the hook to invite a rewatch; no call to action'),
  estimatedWords: z.number().int().describe('Approximate total spoken word count'),
});
export type Script = z.infer<typeof ScriptSchema>;

/** The narration text sent to TTS: hook, then each beat, then the loop-back close. */
export function scriptToNarration(script: Script): string {
  return [script.hook, ...script.beats.map((b) => b.narration), script.loopBackClose]
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .join(' ');
}
