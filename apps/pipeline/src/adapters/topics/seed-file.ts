import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { SeedFileSchema, TopicsExhaustedError, type Seed, type Topic, type TopicSource } from '@eli5/core';
import type { Repo } from '../../db/repo.js';

export interface SeedFileTopicSourceInput {
  seedsFile: string;
  repo: Repo;
  /** D-11 category rotation order (config topics.rotation). */
  rotation: readonly string[];
}

/** T-01-10: the operator-editable seeds file is validated on every read. */
export async function readSeeds(seedsFile: string): Promise<Seed[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(seedsFile, 'utf8'));
  } catch (e) {
    throw new Error(`could not read seeds file (${(e as Error).name}: ${(e as Error).message})`);
  }
  return SeedFileSchema.parse(raw);
}

/**
 * D-10 / D-11: seeds only, in category rotation. The start category is the one after `afterCategory`
 * (the previous candidate in this run) or, failing that, after the category of the most recent seed
 * topic tried (DB). Categories are walked in rotation order; inside a category the first unused seed
 * (status absent or 'new') in file order wins; an empty category is skipped. A `--topic` override is
 * recorded as a 'cli' topic instead.
 */
export function createSeedFileTopicSource({ seedsFile, repo, rotation }: SeedFileTopicSourceInput): TopicSource {
  /** Seeds whose status (by id, or by question for CR-02) is absent or 'new'. */
  async function unusedSeeds(): Promise<Seed[]> {
    const seeds = await readSeeds(seedsFile);
    const status = await repo.topics.getStatusMap();
    // CR-02: a seed's question may already be stored under another id (an earlier --topic run).
    const byQuestion = await repo.topics.getStatusByQuestion();
    return seeds.filter((s) => {
      const st = status.get(s.id) ?? byQuestion.get(s.question);
      return st === undefined || st === 'new';
    });
  }

  return {
    async next({ override, afterCategory, exclude }): Promise<Topic> {
      const q = override?.trim();
      if (q) {
        const id = 'cli-' + createHash('sha1').update(q).digest('hex').slice(0, 8);
        return repo.topics.upsertCliTopic({ id, question: q, category: 'cli', source: 'cli' });
      }
      const skip = new Set(exclude ?? []);
      const unused = (await unusedSeeds()).filter((s) => !skip.has(s.id));
      if (unused.length === 0) throw new TopicsExhaustedError('no unused seeds left (all used, rejected or duplicate)');

      const prev = afterCategory ?? (await repo.topics.lastRotationCategory());
      const prevIdx = prev === null ? -1 : rotation.indexOf(prev);
      const order = rotation.map((_, i) => rotation[(prevIdx + 1 + i) % rotation.length]!);
      // Categories outside the rotation (if any) come last, in file order.
      const seed = order.map((c) => unused.find((s) => s.category === c)).find((s) => s !== undefined) ?? unused[0]!;
      return { id: seed.id, question: seed.question, category: seed.category, source: 'seed' };
    },

    async unusedCount(): Promise<number> {
      return (await unusedSeeds()).length;
    },
  };
}
