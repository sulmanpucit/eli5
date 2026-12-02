import { CaptionSchema, countWords, scriptToNarration, type Script, type TtsResult } from '@eli5/core';
import { z } from 'zod';
import type { StageMeta } from '../db/repo.js';
import type { Deps } from '../container.js';

/** One voiced take (tts.tN.vK). audioFile is relative to the job dir. */
export const TtsArtifactSchema = z.object({
  audioFile: z.string().min(1),
  captions: z.array(CaptionSchema).min(1),
  provider: z.string(),
  voice: z.string(),
  chars: z.number().optional(),
  estimatedCostUsd: z.number().optional(),
  requestId: z.string().optional(),
});
export type TtsArtifact = z.infer<typeof TtsArtifactSchema>;

/** Narrate `text` through the TtsProvider port into outDir; captions are re-validated. */
export async function synthesizeText(deps: Deps, text: string, outDir: string): Promise<TtsResult> {
  const res = await deps.tts.synthesize({ text, outDir });
  const captions = z.array(CaptionSchema).min(1).parse(res.captions);
  return { ...res, captions };
}

/** Narrate a script (scriptToNarration) into outDir. */
export async function synthesizeNarration(deps: Deps, script: Script, outDir: string): Promise<TtsResult> {
  return synthesizeText(deps, scriptToNarration(script), outDir);
}

/**
 * D-04 / T-02-17: what the tts stage row records: provider and voice, plus chars, estimated cost,
 * request id, word count and raw take length (for later pace calibration).
 */
export function ttsStageMeta(res: TtsResult, script: Script): StageMeta {
  return {
    provider: res.provider,
    model: res.voice,
    meta: {
      chars: res.chars ?? null,
      estimatedCostUsd: res.estimatedCostUsd ?? null,
      requestId: res.requestId ?? null,
      words: countWords(scriptToNarration(script)),
      durationMs: res.captions.at(-1)?.endMs ?? null,
    },
  };
}
