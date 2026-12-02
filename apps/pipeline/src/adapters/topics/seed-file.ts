import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { SeedFileSchema, TopicsExhaustedError, type Seed, type Topic, type TopicSource } from '@eli5/core';
import type { Repo } from '../../db/repo.js';

export interface SeedFileTopicSourceInput {
  seedsFile: string;
  repo: Repo;
}

/** T-01-10: the operator-editable seeds file is validated on every read. */
async function readSeeds(seedsFile: string): Promise<Seed[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(seedsFile, 'utf8'));
  } catch (e) {
    throw new Error(`could not read seeds file (${(e as Error).name}: ${(e as Error).message})`);
  }
  return SeedFileSchema.parse(raw);
}

/**
 * D-08: the next seed (file order) whose DB status is absent or 'new'. A `--topic` override is
 * recorded as a 'cli' topic instead.
 */
export function createSeedFileTopicSource({ seedsFile, repo }: SeedFileTopicSourceInput): TopicSource {
  return {
    async next({ override }): Promise<Topic> {
      const q = override?.trim();
      if (q) {
        const id = 'cli-' + createHash('sha1').update(q).digest('hex').slice(0, 8);
        return repo.topics.upsertCliTopic({ id, question: q, category: 'cli', source: 'cli' });
      }
      const seeds = await readSeeds(seedsFile);
      const status = await repo.topics.getStatusMap();
      // CR-02: a seed's question may already be stored under another id (an earlier --topic run).
      const byQuestion = await repo.topics.getStatusByQuestion();
      const seed = seeds.find((s) => {
        const st = status.get(s.id) ?? byQuestion.get(s.question);
        return st === undefined || st === 'new';
      });
      if (!seed) throw new TopicsExhaustedError(`all ${seeds.length} seeds are used or rejected`);
      return { id: seed.id, question: seed.question, category: seed.category, source: 'seed' };
    },
  };
}
