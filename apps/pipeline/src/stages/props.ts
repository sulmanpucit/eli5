import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { RenderPropsSchema, type RenderProps, type Script } from '@eli5/core';
import type { Deps } from '../container.js';
import type { SpeedArtifact } from './speed.js';

/**
 * Build validated RenderProps from the winning sped-up take and stage its narration into
 * <jobDir>/public/ so the composition's staticFile(audioFile) resolves against the per-job publicDir
 * (T-01-03). Captions are the scaled ones; durationMs is the take's final video length.
 */
export async function buildRenderProps(deps: Deps, script: Script, speed: SpeedArtifact, jobDir: string): Promise<RenderProps> {
  const last = speed.captions.at(-1);
  if (!last) throw new Error('speed stage returned no captions');

  const audioFile = path.basename(speed.audioFile);
  const props = RenderPropsSchema.parse({
    // D-09: no on-screen summary text; the hook beat's narration is the title text.
    hook: script.beats[0]?.narration ?? '',
    audioFile,
    captions: speed.captions,
    durationMs: last.endMs + deps.config.render.tailMs,
    theme: deps.config.render.theme,
  });

  const publicDir = path.join(jobDir, 'public');
  await mkdir(publicDir, { recursive: true });
  await copyFile(path.join(jobDir, speed.audioFile), path.join(publicDir, audioFile));
  return props;
}
