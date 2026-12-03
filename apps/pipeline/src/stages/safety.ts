import { LlmOutputError, SafetyVerdictSchema, TopicSafetySchema, prefilterTopic, type SafetyCheck, type Topic } from '@eli5/core';
import type { Deps } from '../container.js';

const MAX_REASON = 300;

/**
 * CONT-02 / D-13 safety gate, before any script is written (RESEARCH Pattern 5):
 * 1. the deterministic prefilter runs first on every check and rejects with `unsafe:<cat>:prefilter`;
 *    the model is not asked and no cached verdict can override it (T-02-09, WR-06: a word added to
 *    PREFILTER also applies to topics classified earlier);
 * 2. a verdict cached on the topic row wins (each topic is classified once ever);
 * 3. otherwise the classifier decides and its verdict is cached.
 * A classifier LlmOutputError returns status 'error' without caching anything (fail closed: the
 * topic stays 'new' and is skipped for this run only, T-02-08).
 */
export async function checkSafety(deps: Deps, topic: Topic): Promise<SafetyCheck> {
  const { repo, logger } = deps;
  const hit = prefilterTopic(topic.question);
  if (hit) {
    const reason = `unsafe:${hit.category}:prefilter (matched "${hit.match}")`;
    await repo.topics.setSafety(topic.id, hit.category, reason);
    return { status: 'unsafe', verdict: hit.category, reason, source: 'prefilter' };
  }

  const cached = await repo.topics.getSafety(topic.id);
  if (cached) {
    const verdict = SafetyVerdictSchema.safeParse(cached.verdict);
    if (verdict.success) {
      return verdict.data === 'ok'
        ? { status: 'ok', verdict: 'ok', reason: cached.reason, source: 'cache' }
        : { status: 'unsafe', verdict: verdict.data, reason: cached.reason, source: 'cache' };
    }
  }

  let out;
  try {
    const res = await deps.llm.classifyTopic({ question: topic.question, category: topic.category });
    out = TopicSafetySchema.parse(res.output);
  } catch (e) {
    if (!(e instanceof LlmOutputError)) throw e;
    logger.warn({ stage: 'safety', topicId: topic.id, stopReason: e.stopReason }, 'safety classifier returned no usable verdict');
    return { status: 'error', verdict: null, reason: `classifier_error: ${e.stopReason ?? 'unknown'}`, source: 'classifier' };
  }
  if (out.verdict === 'ok') {
    await repo.topics.setSafety(topic.id, 'ok', out.reason.slice(0, MAX_REASON));
    return { status: 'ok', verdict: 'ok', reason: out.reason.slice(0, MAX_REASON), source: 'classifier' };
  }
  const reason = `unsafe:${out.verdict}:classifier: ${out.reason}`.slice(0, MAX_REASON);
  await repo.topics.setSafety(topic.id, out.verdict, reason);
  return { status: 'unsafe', verdict: out.verdict, reason, source: 'classifier' };
}
