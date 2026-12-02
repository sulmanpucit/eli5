import { buildYouTubeMetadata, type MusicTrackEntry, type PublishMetadata, type Script, type Topic } from '@eli5/core';

/**
 * CONT-05 (D-17 / D-18): the question as title, the script summary as description, the music credit
 * line only when the track requires attribution (D-15), the AI-voice line and 3 hashtags.
 */
export function buildMetadata(
  script: Pick<Script, 'summary'>,
  topic: Pick<Topic, 'question' | 'category'>,
  track: Pick<MusicTrackEntry, 'attributionRequired' | 'creditLine'> | null,
): PublishMetadata {
  const creditLine = track?.attributionRequired ? track.creditLine : null;
  return buildYouTubeMetadata({ question: topic.question, category: topic.category, summary: script.summary, creditLine });
}
