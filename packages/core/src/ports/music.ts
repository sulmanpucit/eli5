/** Interface only in Phase 1; music-bed adapters arrive in Phase 2 (AUD-05). */
export interface MusicTrack {
  id: string;
  provider: string;
  filePath: string;
  durationSec: number;
  license: string;
  attribution: string | null;
}

export interface MusicPickInput {
  mood: string;
  minDurationSec: number;
}

export interface MusicSource {
  pick(input: MusicPickInput): Promise<MusicTrack | null>;
}
