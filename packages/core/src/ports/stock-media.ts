/** Interface only in Phase 1; Pexels/Pixabay adapters arrive in Phase 3 (VID-03). */
export interface StockClip {
  id: string;
  provider: string;
  url: string;
  width: number;
  height: number;
  durationSec: number;
  attribution: string | null;
}

export interface StockMediaQuery {
  terms: string[];
  orientation: 'portrait' | 'any';
  minDurationSec: number;
}

export interface StockMediaSource {
  search(query: StockMediaQuery): Promise<StockClip[]>;
}
