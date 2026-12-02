import {
  FactCheckSchema,
  LlmOutputError,
  ScriptSchema,
  TopicSchema,
  TopicsExhaustedError,
  factCheckPasses,
  failingClaims,
  type FactCheck,
  type Script,
  type Topic,
} from '@eli5/core';
import type { Deps } from '../container.js';
import { factCheckScript } from '../stages/factcheck.js';
import { writeScript } from '../stages/script.js';
import { runStage, type JobCtx } from './checkpoint.js';

export interface TopicLoopOptions {
  /** CLI --topic: used for the first attempt only; later attempts take seeds. */
  topicOverride: string | null;
  /** Test hook from runPipeline: called after each stage key completes. */
  crashCheck?: (stage: string) => void;
}

export type TopicLoopResult =
  | { status: 'passed'; topic: Topic; script: Script; factCheck: FactCheck; attempt: string }
  | { status: 'exhausted'; rejected: Array<{ topicId: string; reason: string }> };

const MAX_REASON = 1000;

/** D-10: one line per failing claim (claim, label, reason, fix) plus the verifier summary. */
export function buildFeedback(fc: FactCheck): string {
  const failing = failingClaims(fc);
  const lines = failing.map(
    (c) => `- Claim: "${c.claim}" [${c.label}]. Reason: ${c.reason}. Fix: ${c.fix ?? '(no fix given; correct or drop it)'}`,
  );
  if (fc.claims.length === 0) lines.push('- The verifier found no checkable claims. State the explanation as clear factual sentences.');
  if (fc.summary) lines.push(`Verifier summary: ${fc.summary}`);
  return lines.join('\n');
}

/** D-12: compact reason stored on the rejected topic row. */
export function rejectionReason(fc: FactCheck): string {
  const failing = failingClaims(fc);
  const reason =
    failing.length > 0
      ? failing.map((c) => `${c.claim} [${c.label}]: ${c.reason}`).join('; ')
      : fc.summary || 'verifier returned no claims';
  return reason.slice(0, MAX_REASON);
}

/**
 * D-09..D-12: for each of at most pipeline.maxTopicsPerRun topics, write a script, verify it and
 * compute the verdict in code. A failure gets pipeline.maxRevisions revisions with the verifier's
 * feedback; a topic that still fails is stored 'rejected' with the reason and never returned again.
 * Every step is a checkpointed stage (topic.tN, script.tN[.revR], factcheck.tN[.revR]), so a killed
 * run resumes mid-loop without repeating LLM calls.
 */
export async function runTopicLoop(deps: Deps, ctx: JobCtx, opts: TopicLoopOptions): Promise<TopicLoopResult> {
  const { config, repo } = deps;
  const { maxTopicsPerRun, maxRevisions } = config.pipeline;
  const log = ctx.logger;
  const crash = opts.crashCheck ?? (() => {});
  const rejected: Array<{ topicId: string; reason: string }> = [];

  for (let t = 1; t <= maxTopicsPerRun; t++) {
    let topic: Topic;
    try {
      topic = await runStage(ctx, `topic.t${t}`, TopicSchema, async () => ({
        value: await deps.topics.next({ override: t === 1 ? opts.topicOverride : null }),
      }));
    } catch (e) {
      // Seeds ran out mid-loop: report what was rejected instead of leaving the job running forever.
      if (e instanceof TopicsExhaustedError && rejected.length > 0) {
        log.warn({ stage: 'topic', attempt: t }, 'no more seeds to try');
        break;
      }
      throw e;
    }
    // CR-02: the canonical id (an existing row with the same question wins over the seed id).
    topic = await repo.topics.markInProgress(topic, ctx.jobId);
    await repo.jobs.setTopic(ctx.jobId, topic.id);
    log.info({ stage: 'topic', attempt: t, topicId: topic.id, source: topic.source, question: topic.question }, 'topic selected');
    crash(`topic.t${t}`);

    let feedback: string | null = null;
    let reason = '';
    for (let rev = 0; rev <= maxRevisions; rev++) {
      const key = rev === 0 ? `t${t}` : `t${t}.rev${rev}`;

      let script: Script;
      try {
        script = await runStage(ctx, `script.${key}`, ScriptSchema, async () => {
          const res = await writeScript(deps, topic, feedback);
          return { value: res.output, meta: res };
        });
      } catch (e) {
        if (!(e instanceof LlmOutputError)) throw e;
        reason = `writer_error: ${e.stopReason ?? 'unknown'}`;
        log.warn({ stage: 'script', attempt: key, stopReason: e.stopReason }, 'writer returned no usable script');
        break;
      }
      log.info({ stage: 'script', attempt: key, words: script.estimatedWords }, 'script ready');
      crash(`script.${key}`);

      // Only the verifier's claims are stored; the verdict is recomputed in code on every load (D-09).
      const fc = await runStage(ctx, `factcheck.${key}`, FactCheckSchema, async () => {
        try {
          const res = await factCheckScript(deps, topic, script);
          return { value: res.factCheck, meta: res.result };
        } catch (e) {
          if (!(e instanceof LlmOutputError)) throw e;
          // D-11 / Pattern 3: a refusal or unparseable verdict is a failed check, never a pass.
          return { value: { claims: [], summary: `verifier_error: ${e.stopReason ?? 'unknown'}` } };
        }
      });
      crash(`factcheck.${key}`);

      if (factCheckPasses(fc)) {
        log.info({ stage: 'factcheck', attempt: key, claims: fc.claims.length }, 'fact-check passed');
        return { status: 'passed', topic, script, factCheck: fc, attempt: key };
      }
      log.warn(
        { stage: 'factcheck', attempt: key, claims: fc.claims.length, failing: failingClaims(fc).length },
        'fact-check failed',
      );
      feedback = buildFeedback(fc);
      reason = rejectionReason(fc);
    }

    await repo.topics.markRejected(topic.id, reason.slice(0, MAX_REASON));
    rejected.push({ topicId: topic.id, reason });
    log.warn({ stage: 'factcheck', topicId: topic.id }, 'topic rejected');
  }

  return { status: 'exhausted', rejected };
}
