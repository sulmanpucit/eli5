import path from 'node:path';
import { CaptionSchema, scaleCaptions, type Caption } from '@eli5/core';
import { z } from 'zod';
import { timeStretch, type TempoEngine } from '../audio/ffmpeg.js';
import type { Deps } from '../container.js';

/**
 * D-05 / Pitfall 9: the sped-up narration of one take. `factor` is stored with the artifact and both the
 * audio and the captions derive from it, so they can never drift apart.
 */
export const SpeedArtifactSchema = z.object({
  /** WAV relative to the job dir. */
  audioFile: z.string().min(1),
  captions: z.array(CaptionSchema).min(1),
  factor: z.number().positive(),
  engine: z.enum(['atempo', 'rubberband']),
  /** Final video length for this take: last caption end + render.tailMs. */
  durationMs: z.number().positive(),
});
export type SpeedArtifact = z.infer<typeof SpeedArtifactSchema>;

export interface SpeedInput {
  jobDir: string;
  /** The tts take: audio file relative to jobDir and its unscaled captions. */
  tts: { audioFile: string; captions: Caption[] };
  factor: number;
  engine: TempoEngine;
  /** Output WAV name inside jobDir (e.g. narration.t1.v1.wav). */
  outFile: string;
}

/** Time-stretch one take with ffmpeg (pitch kept) and scale its captions by the same factor. */
export async function speedUp(deps: Deps, input: SpeedInput): Promise<SpeedArtifact> {
  await timeStretch(path.join(input.jobDir, input.tts.audioFile), path.join(input.jobDir, input.outFile), input.factor, input.engine);
  const captions = scaleCaptions(input.tts.captions, input.factor);
  const last = captions.at(-1);
  if (!last) throw new Error('speed stage got no captions');
  return {
    audioFile: input.outFile,
    captions,
    factor: input.factor,
    engine: input.engine,
    durationMs: last.endMs + deps.config.render.tailMs,
  };
}
