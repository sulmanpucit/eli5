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
}

export interface TtsProvider {
  synthesize(input: TtsInput): Promise<TtsResult>;
}
