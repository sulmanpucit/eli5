import type { MusicTrackEntry } from '../schemas/music.js';

/** AUD-04 / D-15 / D-16: pick a music bed for one video. */
export interface MusicPickInput {
  /** Final video duration; the track must cover it from startSec plus 1 s. */
  minDurationSec: number;
  /** D-16: the previous job's track, never used twice in a row. */
  excludeTrackId: string | null;
  platform: 'youtube';
  /** Deterministic pick seed (the job id). */
  seed: string;
}

/** A manifest entry plus the absolute path of its audio file. */
export type MusicTrack = MusicTrackEntry & { filePath: string };

export interface MusicSource {
  /** null when no track qualifies (the video is then published voice-only with a warn alert). */
  pick(input: MusicPickInput): Promise<MusicTrack | null>;
}
