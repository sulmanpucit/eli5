import { CaptionSchema, countWords, scriptToNarration, type Script, type TtsResult } from '@eli5/core';
import { z } from 'zod';
import type { StageMeta } from '../db/repo.js';
import type { Deps } from '../container.js';

/** Narrate the script through the TtsProvider port into jobDir; captions are re-validated. */
export async function synthesizeNarration(deps: Deps, script: Script, jobDir: string): Promise<TtsResult> {
  const res = await deps.tts.synthesize({ text: scriptToNarration(script), outDir: jobDir });
  const captions = z.array(CaptionSchema).min(1).parse(res.captions);
  return { ...res, captions };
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
