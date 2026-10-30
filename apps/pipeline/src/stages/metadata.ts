import type { PublishMetadata, Script, Topic } from '@eli5/core';

const TITLE_MAX = 90;

/** T-01-11: YouTube rejects '<' and '>' in titles and descriptions; stripping also limits markup injection. */
const stripAngles = (s: string): string => s.replace(/[<>]/g, '');

/**
 * Crude Phase 1 metadata (CONT-05 refines it in Phase 2): the question as title, the hook plus the
 * first beat as description, and fixed hashtags.
 */
export function buildBasicMetadata(script: Script, topic: Topic, _channelName: string): PublishMetadata {
  const title = stripAngles(topic.question).trim().slice(0, TITLE_MAX).trim();
  const body = [script.hook, script.beats[0]?.narration].filter(Boolean).join(' ');
  const description = stripAngles(`${body}\n#Shorts #ELI5`);
  return { title, description, tags: ['eli5', 'explained', topic.category] };
}
