import { buildYouTubeMetadata, type MusicTrackEntry, type PublishMetadata, type Script, type Topic } from '@eli5/core';
import type { StockClipRow } from '../db/schema.js';

/** What a footage credit needs from a stock_clips row. */
export type FootageCredit = Pick<StockClipRow, 'provider' | 'author'>;

/**
 * D-11: one description line per clip author: 'Footage: <Author> / Pexels (pexels.com)' or
 * 'Footage: <Author> / Pixabay'. The fake source gets a test line, so fake runs exercise the credit
 * path. No on-screen credit. Author text is cleaned (no < > or emoji) by buildYouTubeMetadata (T-03-35).
 */
export function footageCreditLine(clip: FootageCredit): string {
  const author = clip.author?.trim() || 'unknown author';
  switch (clip.provider) {
    case 'pexels':
      return `Footage: ${author} / Pexels (pexels.com)`;
    case 'pixabay':
      return `Footage: ${author} / Pixabay`;
    default:
      return `Footage: ${author} (test clip)`;
  }
}

/**
 * CONT-05 (D-17 / D-18): the question as title, the script summary as description, the music credit
 * line only when the track requires attribution (D-15), the footage credit lines (D-11), the AI-voice
 * line and 3 hashtags.
 */
export function buildMetadata(
  script: Pick<Script, 'summary'>,
  topic: Pick<Topic, 'question' | 'category'>,
  track: Pick<MusicTrackEntry, 'attributionRequired' | 'creditLine'> | null,
  footage: readonly FootageCredit[] = [],
): PublishMetadata {
  const creditLines: string[] = [];
  if (track?.attributionRequired && track.creditLine) creditLines.push(track.creditLine);
  creditLines.push(...footage.map(footageCreditLine));
  return buildYouTubeMetadata({ question: topic.question, category: topic.category, summary: script.summary, creditLines });
}
