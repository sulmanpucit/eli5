import { LlmOutputError, SameQuestionSchema, classifyPair, jaccard, normalizeQuestion, type DedupeCheck, type Topic } from '@eli5/core';
import type { Deps } from '../container.js';

/**
 * D-12 near-duplicate check (RESEARCH Pattern 4). The candidate is compared with every used, queued
 * (in_progress) or rejected topic except itself:
 * - identical content-token sets (Jaccard 1) are a duplicate, no LLM call;
 * - the grey band (>= topics.dedupe.grey) goes to the sameQuestion tie-break, highest score first,
 *   and every verdict is cached in topic_pairs so a pair is only ever asked once;
 * - below the band the pair is distinct.
 * A tie-break LlmOutputError counts as "different" for this run and is not cached.
 */
export async function checkDuplicate(deps: Deps, topic: Topic): Promise<DedupeCheck> {
  const { repo, logger, config } = deps;
  const grey = config.topics.dedupe.grey;
  const mine = normalizeQuestion(topic.question);
  const others = (await repo.topics.comparisonSet()).filter((o) => o.id !== topic.id && o.question !== topic.question);

  const greyPairs: Array<{ id: string; question: string; score: number }> = [];
  for (const o of others) {
    const score = jaccard(mine, normalizeQuestion(o.question));
    const cls = classifyPair(score, { grey });
    if (cls === 'duplicate') return { duplicateOf: o.id, score, via: 'exact', checked: others.length };
    if (cls === 'grey') greyPairs.push({ ...o, score });
  }

  greyPairs.sort((x, y) => y.score - x.score);
  for (const o of greyPairs) {
    let verdict = (await repo.pairs.get(topic.id, o.id))?.verdict;
    if (!verdict) {
      try {
        const res = await deps.llm.sameQuestion({ a: topic.question, b: o.question });
        const out = SameQuestionSchema.parse(res.output);
        verdict = out.same ? 'same' : 'different';
        await repo.pairs.set(topic.id, o.id, verdict, out.reason.slice(0, 300));
      } catch (e) {
        if (!(e instanceof LlmOutputError)) throw e;
        logger.warn({ stage: 'dedupe', topicId: topic.id, other: o.id, stopReason: e.stopReason }, 'tie-break returned no usable verdict');
        continue;
      }
    }
    if (verdict === 'same') return { duplicateOf: o.id, score: o.score, via: 'llm', checked: others.length };
  }
  return { duplicateOf: null, score: null, via: null, checked: others.length };
}
