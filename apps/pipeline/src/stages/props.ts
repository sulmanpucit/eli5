import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { RenderPropsSchema, type RenderProps, type Script, type TtsResult } from '@eli5/core';
import type { Deps } from '../container.js';

/**
 * Build validated RenderProps and stage the narration into <jobDir>/public/ so the composition's
 * staticFile(audioFile) resolves against the per-job publicDir (T-01-03).
 */
export async function buildRenderProps(deps: Deps, script: Script, tts: TtsResult, jobDir: string): Promise<RenderProps> {
  const last = tts.captions.at(-1);
  if (!last) throw new Error('TTS returned no captions');

  const props = RenderPropsSchema.parse({
    // D-09: no on-screen summary text; the hook beat's narration is the title text.
    hook: script.beats[0]?.narration ?? '',
    audioFile: tts.audioFile,
    captions: tts.captions,
    durationMs: last.endMs + deps.config.render.tailMs,
    theme: deps.config.render.theme,
  });

  const publicDir = path.join(jobDir, 'public');
  await mkdir(publicDir, { recursive: true });
  await copyFile(path.join(jobDir, tts.audioFile), path.join(publicDir, props.audioFile!));
  return props;
}
