import {
  DedupeCheckSchema,
  FactCheckSchema,
  LintResultSchema,
  LlmOutputError,
  SafetyCheckSchema,
  ScriptSchema,
  TopicSchema,
  TopicsExhaustedError,
  VariationSchema,
  countWords,
  factCheckPasses,
  failingClaims,
  lintFeedback,
  scriptToNarration,
  type FactCheck,
  type LintIssue,
  type LintResult,
  type Script,
  type Topic,
  type WriteScriptFeedback,
} from '@eli5/core';
import type { Deps } from '../container.js';
import { checkDuplicate } from '../stages/dedupe.js';
import { factCheckScript } from '../stages/factcheck.js';
import { runLint } from '../stages/lint.js';
import { checkSafety } from '../stages/safety.js';
import { writeScript } from '../stages/script.js';
import { pickVariationStage } from '../stages/variation.js';
import { runStage, sha256Json, type JobCtx } from './checkpoint.js';

export interface TopicLoopOptions {
  /** CLI --topic: used for the first attempt only; later attempts take seeds. */
  topicOverride: string | null;
  /** Test hook from runPipeline: called after each stage key completes. */
  crashCheck?: (stage: string) => void;
}

export interface TopicGateReport {
  /** D-12: candidates skipped as duplicates (listed in the run alert so the owner can reword them). */
  duplicates: Array<{ topicId: string; question: string; duplicateOf: string }>;
  /** CONT-02: candidates rejected by the safety gate before any script was written. */
  unsafe: Array<{ topicId: string; reason: string }>;
}

export type TopicLoopResult = TopicGateReport &
  (
    | { status: 'passed'; topic: Topic; script: Script; factCheck: FactCheck; attempt: string }
    | { status: 'exhausted'; rejected: Array<{ topicId: string; reason: string }> }
  );

const MAX_REASON = 1000;

/**
 * D-10: one line per failing claim (beat, claim, label, reason, fix) plus the verifier summary,
 * ordered by beat so the writer can edit one beat at a time (script-audit §4.6).
 */
export function buildFeedback(fc: FactCheck): string {
  const failing = [...failingClaims(fc)].sort((a, b) => (a.beatId ?? '').localeCompare(b.beatId ?? '', 'en', { numeric: true }));
  const lines = failing.map(
    (c) => `- ${c.beatId ? `Beat ${c.beatId} (${c.where})` : `Script (${c.where})`}: Claim: "${c.claim}" [${c.label}]. Reason: ${c.reason}. Fix: ${c.fix ?? '(no fix given; correct or drop it)'}`,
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

/** Error codes (first 3, distinct) used as the lint rejection reason. */
export function lintRejectionReason(issues: readonly LintIssue[]): string {
  const codes = [...new Set(issues.filter((i) => i.severity === 'error').map((i) => i.code))].slice(0, 3);
  return `lint: ${codes.join(', ')}`;
}

/**
 * D-09..D-12 + D-06 (RESEARCH Pattern 2): for each of at most pipeline.maxTopicsPerRun topics, pick a
 * variation (CONT-06), then per draft: write → lint in code (up to pipeline.maxLintRevisions targeted
 * writer revisions) → fact-check (verdict in code). A failed fact-check gets pipeline.maxRevisions
 * revisions; every revision carries the previous script (WR-05) and is linted again. Error lint issues
 * left after the lint revisions reject the topic with a `lint:` reason and skip the fact-check.
 * Topics come from the candidate gate (topic.cN -> dedupe.cN -> safety.cN; see nextTopic), so an unsafe
 * or duplicate topic never reaches a script.* stage.
 * Every step is a checkpointed stage (topic.cN, dedupe.cN, safety.cN, variation.tN, script.<key>, lint.<key>,
 * script.<key>.lintL, lint.<key>.lintL, factcheck.<key>, with key tN or tN.revR), so a killed run
 * resumes mid-loop without repeating LLM calls.
 */
export async function runTopicLoop(deps: Deps, ctx: JobCtx, opts: TopicLoopOptions): Promise<TopicLoopResult> {
  const { config, repo } = deps;
  const { maxTopicsPerRun, maxRevisions, maxLintRevisions, maxCandidatesPerRun } = config.pipeline;
  const log = ctx.logger;
  const crash = opts.crashCheck ?? (() => {});
  const rejected: Array<{ topicId: string; reason: string }> = [];
  const gate: TopicGateReport = { duplicates: [], unsafe: [] };
  const tried: string[] = [];
  let candidate = 0;
  let afterCategory: string | null = null;

  /**
   * D-10..D-13, D-21 (RESEARCH Patterns 4-6): take candidates (topic.cN) until one passes the
   * duplicate check (dedupe.cN) and the safety gate (safety.cN). Every step is checkpointed, so a
   * resume replays the same candidates without new LLM calls. Skipped candidates never count toward
   * maxTopicsPerRun; pipeline.maxCandidatesPerRun bounds the whole gate (T-02-10). Returns null when
   * candidates or seeds run out.
   */
  const nextTopic = async (): Promise<Topic | null> => {
    while (candidate < maxCandidatesPerRun) {
      candidate++;
      const c = candidate;
      const isOverride = c === 1 && Boolean(opts.topicOverride?.trim());
      let cand: Topic;
      try {
        cand = await runStage(ctx, `topic.c${c}`, TopicSchema, async () => ({
          value: await deps.topics.next({ override: c === 1 ? opts.topicOverride : null, afterCategory, exclude: tried }),
        }));
      } catch (e) {
        // Seeds ran out mid-loop: report what was skipped instead of leaving the job running forever.
        if (e instanceof TopicsExhaustedError && (rejected.length > 0 || gate.duplicates.length > 0 || gate.unsafe.length > 0 || c > 1)) {
          log.warn({ stage: 'topic', candidate: c }, 'no more seeds to try');
          return null;
        }
        throw e;
      }
      // CR-02: the canonical id (an existing row with the same question wins over the seed id).
      cand = await repo.topics.ensure(cand);
      tried.push(cand.id);
      if (isOverride) {
        const st = (await repo.topics.get(cand.id))?.status;
        if (st && st !== 'new') log.warn({ stage: 'dedupe', topicId: cand.id, status: st }, '--topic question was already tried; continuing (D-21)');
      }
      if (cand.source === 'seed') afterCategory = cand.category;
      log.info({ stage: 'topic', candidate: c, topicId: cand.id, source: cand.source, question: cand.question }, 'topic candidate');
      crash(`topic.c${c}`);

      const topicForCheck = cand;
      const dup = await runStage(ctx, `dedupe.c${c}`, DedupeCheckSchema, async () => ({ value: await checkDuplicate(deps, topicForCheck) }));
      crash(`dedupe.c${c}`);
      if (dup.duplicateOf) {
        if (isOverride) {
          // D-21: an explicit --topic is only warned about.
          log.warn({ stage: 'dedupe', topicId: cand.id, duplicateOf: dup.duplicateOf, score: dup.score }, '--topic looks like a duplicate; continuing');
        } else {
          await repo.topics.markDuplicate(cand.id, dup.duplicateOf);
          gate.duplicates.push({ topicId: cand.id, question: cand.question, duplicateOf: dup.duplicateOf });
          log.warn({ stage: 'dedupe', topicId: cand.id, duplicateOf: dup.duplicateOf, score: dup.score, via: dup.via }, 'duplicate topic skipped');
          continue;
        }
      }

      const safety = await runStage(ctx, `safety.c${c}`, SafetyCheckSchema, async () => ({ value: await checkSafety(deps, topicForCheck) }));
      crash(`safety.c${c}`);
      if (safety.status === 'unsafe') {
        await repo.topics.markRejected(cand.id, safety.reason);
        gate.unsafe.push({ topicId: cand.id, reason: safety.reason });
        log.warn({ stage: 'safety', topicId: cand.id, reason: safety.reason }, 'unsafe topic rejected');
        continue;
      }
      if (safety.status === 'error') {
        // Fail closed: the topic stays 'new' and is skipped for this run only.
        log.warn({ stage: 'safety', topicId: cand.id, reason: safety.reason }, 'safety check failed; topic skipped this run');
        continue;
      }
      return cand;
    }
    log.warn({ stage: 'topic', candidates: candidate }, 'candidate limit reached');
    return null;
  };

  for (let t = 1; t <= maxTopicsPerRun; t++) {
    const picked = await nextTopic();
    if (!picked) break;
    const topic = await repo.topics.markInProgress(picked, ctx.jobId);
    await repo.jobs.setTopic(ctx.jobId, topic.id);
    log.info({ stage: 'topic', attempt: t, topicId: topic.id, source: topic.source, question: topic.question }, 'topic selected');

    const topicId = topic.id;
    const variation = await runStage(
      ctx,
      `variation.t${t}`,
      VariationSchema,
      async () => ({ value: await pickVariationStage(deps, { jobId: ctx.jobId, topicId }) }),
      { inputSha: sha256Json({ jobId: ctx.jobId, topicId }) },
    );
    log.info({ stage: 'variation', attempt: t, ...variation }, 'variation picked');
    crash(`variation.t${t}`);

    let reason = '';

    /** Write (or revise) under script.<key>; null when the writer returned nothing usable. */
    const write = async (key: string, previous: Script | null, feedback: Partial<WriteScriptFeedback>): Promise<Script | null> => {
      try {
        const script = await runStage(ctx, `script.${key}`, ScriptSchema, async () => {
          const res = await writeScript(deps, topic, { variation, previous, feedback });
          return { value: res.output, meta: res };
        });
        // WR-06: the word count is computed in code, never taken from the model.
        log.info({ stage: 'script', attempt: key, words: countWords(scriptToNarration(script)) }, 'script ready');
        crash(`script.${key}`);
        return script;
      } catch (e) {
        if (!(e instanceof LlmOutputError)) throw e;
        reason = `writer_error: ${e.stopReason ?? 'unknown'}`;
        log.warn({ stage: 'script', attempt: key, stopReason: e.stopReason }, 'writer returned no usable script');
        return null;
      }
    };

    const lint = async (key: string, script: Script): Promise<LintResult> => {
      // WR-04: keyed to the script it checked, so an edited or regenerated script is linted again.
      const res = await runStage(
        ctx,
        `lint.${key}`,
        LintResultSchema,
        async () => {
          const value = runLint(deps, script, variation);
          const words = countWords(scriptToNarration(script));
          return { value, meta: { meta: { words, errors: value.issues.filter((i) => i.severity === 'error').length } } };
        },
        { inputSha: sha256Json(script) },
      );
      log.info(
        { stage: 'lint', attempt: key, passed: res.passed, codes: res.issues.map((i) => `${i.severity}:${i.code}`) },
        res.passed ? 'lint passed' : 'lint failed',
      );
      crash(`lint.${key}`);
      return res;
    };

    let previous: Script | null = null;
    let factFeedback: string | null = null;
    for (let rev = 0; rev <= maxRevisions; rev++) {
      const key = rev === 0 ? `t${t}` : `t${t}.rev${rev}`;

      let script = await write(key, previous, { fact: factFeedback });
      if (!script) break;
      let checked = await lint(key, script);
      for (let l = 1; !checked.passed && l <= maxLintRevisions; l++) {
        const lintKey = `${key}.lint${l}`;
        const revised = await write(lintKey, script, { lint: lintFeedback(checked.issues) });
        if (!revised) break;
        script = revised;
        checked = await lint(lintKey, script);
      }
      if (!checked.passed) {
        // A writer error inside the lint loop already set reason; otherwise report the lint codes.
        if (!reason.startsWith('writer_error')) reason = lintRejectionReason(checked.issues);
        log.warn({ stage: 'lint', attempt: key, reason }, 'lint errors remain after revisions');
        break;
      }

      // Only the verifier's claims are stored; the verdict is recomputed in code on every load (D-09).
      // WR-04 / T-02-04: a cached verdict is reused only for the exact script it checked.
      const checkedScript = script;
      const fc = await runStage(
        ctx,
        `factcheck.${key}`,
        FactCheckSchema,
        async () => {
          try {
            const res = await factCheckScript(deps, topic, checkedScript);
            return { value: res.factCheck, meta: res.result };
          } catch (e) {
            if (!(e instanceof LlmOutputError)) throw e;
            // D-11 / Pattern 3: a refusal or unparseable verdict is a failed check, never a pass.
            return { value: { claims: [], summary: `verifier_error: ${e.stopReason ?? 'unknown'}` } };
          }
        },
        { inputSha: sha256Json(checkedScript) },
      );
      crash(`factcheck.${key}`);

      if (factCheckPasses(fc)) {
        log.info({ stage: 'factcheck', attempt: key, claims: fc.claims.length }, 'fact-check passed');
        return { status: 'passed', topic, script, factCheck: fc, attempt: key, ...gate };
      }
      log.warn(
        { stage: 'factcheck', attempt: key, claims: fc.claims.length, failing: failingClaims(fc).length },
        'fact-check failed',
      );
      previous = script;
      factFeedback = buildFeedback(fc);
      reason = rejectionReason(fc);
    }

    await repo.topics.markRejected(topic.id, reason.slice(0, MAX_REASON));
    rejected.push({ topicId: topic.id, reason });
    log.warn({ stage: 'factcheck', topicId: topic.id, reason }, 'topic rejected');
  }

  return { status: 'exhausted', rejected, ...gate };
}
