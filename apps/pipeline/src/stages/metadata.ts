import type { PublishMetadata, Script, Topic } from '@eli5/core';

const TITLE_MAX = 90;

/** T-01-11: YouTube rejects '<' and '>' in titles and descriptions; stripping also limits markup injection. */
const stripAngles = (s: string): string => s.replace(/[<>]/g, '');

/**
 * Basic metadata (full CONT-05 metadata arrives in plan 02-04): the question as title, the script's
 * summary as description, and fixed hashtags.
 */
export function buildBasicMetadata(script: Script, topic: Topic, _channelName: string): PublishMetadata {
  const title = stripAngles(topic.question).trim().slice(0, TITLE_MAX).trim();
  const body = script.summary.trim();
  const description = stripAngles(`${body}\n#Shorts #ELI5`);
  return { title, description, tags: ['eli5', 'explained', topic.category] };
}
