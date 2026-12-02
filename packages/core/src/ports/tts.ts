import type { Caption } from '../schemas/caption.js';

export interface TtsInput {
  text: string;
  /** Directory the provider writes its audio file into. */
  outDir: string;
}

export interface TtsResult {
  /** Basename of the audio file inside outDir (e.g. "narration.mp3"). */
  audioFile: string;
  captions: Caption[];
  provider: string;
  voice: string;
  /** Characters sent to a paid provider (D-04 cost tracking). */
  chars?: number;
  /** D-04: estimated provider cost for this take in USD. */
  estimatedCostUsd?: number;
  /** Provider request id (fal queue request_id), for support and repudiation (T-02-17). */
  requestId?: string;
}

export interface TtsProvider {
  synthesize(input: TtsInput): Promise<TtsResult>;
}
