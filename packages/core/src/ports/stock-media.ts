/**
 * VID-03 / D-07..D-09: stock footage search port. Pexels and Pixabay (real) or a fake source implement it.
 * No node types here: core stays portable. Ranking and download live in the pipeline.
 */

/** The card a cutaway is shown in (matches CutawaySchema.frame). */
export type StockFrame = 'phone' | 'window' | 'polaroid';

export type StockProviderId = 'pexels' | 'pixabay' | 'fake';

/** One downloadable file of a candidate clip. */
export interface StockRendition {
  /** https URL from the provider (file:// only for the fake source). */
  url: string;
  width: number;
  height: number;
  fps: number | null;
  /** MIME type, e.g. video/mp4. */
  fileType: string;
  sizeBytes: number | null;
}

/** One search hit, normalized across providers, with what attribution needs. */
export interface StockCandidate {
  provider: StockProviderId;
  providerId: string;
  /** The provider's human page for the clip (attribution, audit). */
  pageUrl: string;
  author: string;
  authorUrl: string | null;
  /** Licence name, e.g. 'pexels-license' / 'pixabay-content-license' / 'generated'. */
  license: string;
  durationSec: number;
  renditions: StockRendition[];
}

export interface StockSearchOptions {
  frame: StockFrame;
  /** Seconds of footage the cutaway needs. */
  minSec: number;
}

export interface StockSource {
  readonly provider: StockProviderId;
  search(query: string, opts: StockSearchOptions): Promise<StockCandidate[]>;
}
