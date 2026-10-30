import { CaptionSchema, scriptToNarration, type Script, type TtsResult } from '@eli5/core';
import { z } from 'zod';
import type { Deps } from '../container.js';

/** Narrate the script through the TtsProvider port into jobDir; captions are re-validated. */
export async function synthesizeNarration(deps: Deps, script: Script, jobDir: string): Promise<TtsResult> {
  const res = await deps.tts.synthesize({ text: scriptToNarration(script), outDir: jobDir });
  const captions = z.array(CaptionSchema).min(1).parse(res.captions);
  return { ...res, captions };
}
