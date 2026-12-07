import { normWord } from '../captions/align.js';
import { activePageIndex, toCaptionPages, type CaptionPagingOptions } from '../captions/pages.js';
import type { Caption } from '../schemas/caption.js';

export interface CaptionCoverage {
  /** Narration words (normWord(w) !== '' only, as alignCaptionsToScript counts them). */
  total: number;
  /** Captions whose normalized text equals the narration word at the same index. */
  matched: number;
  /** Matched words that are on screen at their startMs (or covered by the title card). */
  visible: number;
  /** Word indices that are mismatched, missing or not on screen while spoken. */
  missing: number[];
}

/**
 * VID-06 / D-18: every-word caption coverage (port of spike03 check-captions.ts), pure.
 * 1. The captions are 1:1 with the narration words, normalized text equal per index.
 * 2. Paged with the renderer's options (RENDER_CAPTION_PAGING), every word's page is the active page
 *    (activePageIndex, the renderer's rule) at the word's startMs. Words starting before hiddenUntilMs
 *    are on the title card (WR-03), so they count as visible.
 */
export function captionCoverage(
  narration: string,
  captions: readonly Caption[],
  paging: CaptionPagingOptions,
  hiddenUntilMs = 0,
): CaptionCoverage {
  const words = narration.split(/\s+/).filter((w) => normWord(w) !== '');
  const missing = new Set<number>();
  let matched = 0;
  const n = Math.min(words.length, captions.length);
  for (let i = 0; i < n; i++) {
    if (normWord(words[i]!) === normWord(captions[i]!.text)) matched++;
    else missing.add(i);
  }
  for (let i = n; i < Math.max(words.length, captions.length); i++) missing.add(i);

  const pages = toCaptionPages(captions, paging);
  const pageOf: number[] = [];
  pages.forEach((p, pi) => p.tokens.forEach(() => pageOf.push(pi)));

  let visible = 0;
  for (let i = 0; i < n; i++) {
    if (missing.has(i)) continue;
    const at = captions[i]!.startMs;
    const shown = at < hiddenUntilMs || activePageIndex(pages, at) === pageOf[i];
    if (shown) visible++;
    else missing.add(i);
  }
  return { total: words.length, matched, visible, missing: [...missing].sort((a, b) => a - b) };
}
