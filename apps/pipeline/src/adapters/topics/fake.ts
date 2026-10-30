import { createHash } from 'node:crypto';
import type { Topic, TopicSource } from '@eli5/core';

export function createFakeTopicSource(): TopicSource {
  return {
    async next({ override }: { override?: string | null }): Promise<Topic> {
      const q = override?.trim();
      if (q) {
        const id = 'cli-' + createHash('sha1').update(q).digest('hex').slice(0, 8);
        return { id, question: q, category: 'cli', source: 'cli' };
      }
      return { id: 'fake-001', question: 'Why is the sky blue?', category: 'science-nature', source: 'fake' };
    },
  };
}
