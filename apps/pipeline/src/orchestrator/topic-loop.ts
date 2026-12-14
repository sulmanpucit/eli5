import {
  DedupeCheckSchema,
  FactCheckSchema,
  LintResultSchema,
  LlmOutputError,
  SafetyCheckSchema,
  ScriptSchema,
  TopicSchema,
  TopicsExhaustedError,
  TtsError,
  checkDuration,
  lengthFeedback,
  type DurationDecision,
  VariationSchema,
  countWords,
  cutawayTarget,
  factCheckPasses,
  failingClaims,
  lintFeedback,
  scriptToNarration,
  type FactCheck,
  type LlmResult,
  type LintIssue,
  type LintResult,
  type Script,
  type Topic,
  type WriteScriptFeedback,
} from '@eli5/core';
import { access, copyFile } from 'node:fs/promises';
import path from 'node:path';
import type { Deps } from '../container.js';
import { SpeedArtifactSchema, speedUp, type SpeedArtifact } from '../stages/speed.js';
import { TtsArtifactSchema, synthesizeText, ttsStageMeta, type TtsArtifact } from '../stages/tts.js';
import { checkDuplicate } from '../stages/dedupe.js';
import { factCheckScript } from '../stages/factcheck.js';
import { runLint } from '../stages/lint.js';
import { checkSafety } from '../stages/safety.js';
import { writeScript } from '../stages/script.js';
import { pickVariationStage } from '../stages/variation.js';
import type { StageMeta } from '../db/repo.js';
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
    | {
        status: 'passed';
        topic: Topic;
        script: Script;
        factCheck: FactCheck;
        /** D-19 / OPS-06: the passing fact-check's claim counts and its 0-based index among this topic's fact-checks. */
        factCheckStats: FactCheckStats;
        attempt: string;
        tts: TtsArtifact;
        speed: SpeedArtifact;
      }
    | { status: 'exhausted'; rejected: Array<{ topicId: string; reason: string }> }
    /** D-03: the voice provider failed after its retries; the run skips the slot and hands the topic back. */
    | { status: 'tts_failed'; topic: Topic; error: TtsError }
  );

export interface FactCheckStats {
  claims: number;
  /** claims minus failingClaims (equal to claims for a passing check). */
  passing: number;
  /** 0 = the first fact-check of the topic passed; n = n earlier fact-checks (revisions) failed or preceded it. */
  attempt: number;
}

/**
 * D-19: what an LLM stage row records: provider, model, prompt version and, when the provider reported it,
 * the token usage under meta.usage (read by ops/video-log.ts estimateCost).
 */
export function llmStageMeta(res: LlmResult<unknown>): StageMeta {
  return {
    provider: res.provider,
    model: res.model,
    promptVersion: res.promptVersion,
    meta: res.usage ? { usage: res.usage } : null,
  };
}

const MAX_REASON = 1000;
/** The winning take's sped-up narration, inside the job dir (props stages it into public/). */
export const FINAL_NARRATION = 'narration.wav';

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
 * script.<key>.lintL, lint.<key>.lintL, factcheck.<key>, with key tN, tN.revR or tN.lenL), so a killed run
 * resumes mid-loop without repeating LLM calls.
 * AUD-01..03 / D-08: an approved script is voiced (tts.tN.vK), sped up (speed.tN.vK) and checked against
 * the 62-88 s window: tempo nudge (speed.tN.vK.n1), else a length revision (tN.lenL, linted and
 * fact-checked again, then re-voiced), else the topic is rejected `length_out_of_range`. A TtsError of
 * kind content_policy rejects the topic; any other TtsError returns `tts_failed` (D-03: slot skipped).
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
      const sourceId = cand.id;
      cand = await repo.topics.ensure(cand);
      // WR-08: exclude both ids; the seed source filters by seed id, which differs from the canonical
      // id when the question is already stored under a cli- id.
      tried.push(sourceId);
      if (cand.id !== sourceId) tried.push(cand.id);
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
    /** D-19: fact-checks run for this topic so far (the passing one's index is its attempt). */
    let factChecks = 0;
    /** CR-02: the last stop was a writer infrastructure/budget failure (not a property of the topic). */
    let writerInfraError = false;

    /** Write (or revise) under script.<key>; null when the writer returned nothing usable. */
    const write = async (key: string, previous: Script | null, feedback: Partial<WriteScriptFeedback>): Promise<Script | null> => {
      try {
        const script = await runStage(ctx, `script.${key}`, ScriptSchema, async () => {
          const res = await writeScript(deps, topic, { variation, cutawayTarget: cutawayTarget(ctx.jobId), previous, feedback });
          return { value: res.output, meta: llmStageMeta(res) };
        });
        // WR-06: the word count is computed in code, never taken from the model.
        log.info({ stage: 'script', attempt: key, words: countWords(scriptToNarration(script)) }, 'script ready');
        crash(`script.${key}`);
        return script;
      } catch (e) {
        if (!(e instanceof LlmOutputError)) throw e;
        reason = `writer_error: ${e.stopReason ?? 'unknown'}`;
        // A refusal is about the topic; max_tokens, parse errors and the like are not.
        writerInfraError = e.stopReason !== 'refusal';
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

    type Draft =
      | { kind: 'passed'; script: Script; factCheck: FactCheck; key: string; factCheckIndex: number }
      | { kind: 'fact_failed'; script: Script; factCheck: FactCheck }
      | { kind: 'stopped' };

    /**
     * One draft under `key`: write (or revise) → lint with up to maxLintRevisions targeted revisions →
     * fact-check (verdict in code). Any text change is linted and fact-checked again (WR-04).
     */
    const draft = async (key: string, prev: Script | null, feedback: Partial<WriteScriptFeedback>): Promise<Draft> => {
      let script = await write(key, prev, feedback);
      if (!script) return { kind: 'stopped' };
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
        return { kind: 'stopped' };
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
            return { value: res.factCheck, meta: llmStageMeta(res.result) };
          } catch (e) {
            if (!(e instanceof LlmOutputError)) throw e;
            // D-11 / Pattern 3: a refusal or unparseable verdict is a failed check, never a pass.
            return { value: { claims: [], summary: `verifier_error: ${e.stopReason ?? 'unknown'}` } };
          }
        },
        { inputSha: sha256Json(checkedScript) },
      );
      crash(`factcheck.${key}`);
      const factCheckIndex = factChecks++;

      if (factCheckPasses(fc)) {
        log.info({ stage: 'factcheck', attempt: key, claims: fc.claims.length }, 'fact-check passed');
        return { kind: 'passed', script, factCheck: fc, key, factCheckIndex };
      }
      log.warn({ stage: 'factcheck', attempt: key, claims: fc.claims.length, failing: failingClaims(fc).length }, 'fact-check failed');
      reason = rejectionReason(fc);
      return { kind: 'fact_failed', script, factCheck: fc };
    };

    let approved: Extract<Draft, { kind: 'passed' }> | null = null;
    let previous: Script | null = null;
    let factFeedback: string | null = null;
    for (let rev = 0; rev <= maxRevisions; rev++) {
      const key = rev === 0 ? `t${t}` : `t${t}.rev${rev}`;
      const d = await draft(key, previous, { fact: factFeedback });
      if (d.kind === 'stopped') break;
      if (d.kind === 'passed') {
        approved = d;
        break;
      }
      previous = d.script;
      factFeedback = buildFeedback(d.factCheck);
    }

    // AUD-01..03 / D-08: voice the approved script, speed it up and hold it to the 62-88 s window
    // (tempo nudge, then at most pipeline.duration.lengthRevisions length revisions, else reject).
    let take = 0;
    for (let lengthRev = 0; approved; ) {
      take++;
      let voiced: VoiceResult;
      try {
        voiced = await voice(deps, ctx, { t, take, script: approved.script, crash });
      } catch (e) {
        if (!(e instanceof TtsError)) throw e;
        if (e.kind === 'content_policy') {
          // The text itself was refused: a script problem, so the topic is rejected and the loop goes on.
          reason = `tts_content_policy: ${e.message}`;
          log.warn({ stage: 'tts', attempt: `t${t}.v${take}`, kind: e.kind }, 'voice provider refused the text');
          break;
        }
        // D-03: any other TTS failure skips the slot; no other voice is ever used.
        return { status: 'tts_failed', topic, error: e, ...gate };
      }
      if (voiced.kind === 'ok') {
        const fc = approved.factCheck;
        const factCheckStats: FactCheckStats = {
          claims: fc.claims.length,
          passing: fc.claims.length - failingClaims(fc).length,
          attempt: approved.factCheckIndex,
        };
        return { status: 'passed', topic, script: approved.script, factCheck: fc, factCheckStats, attempt: approved.key, tts: voiced.tts, speed: voiced.speed, ...gate };
      }
      if (lengthRev >= config.pipeline.duration.lengthRevisions) {
        reason = `length_out_of_range: ${(voiced.durationMs / 1000).toFixed(1)} s`;
        log.warn({ stage: 'duration', attempt: `t${t}.v${take}`, durationMs: voiced.durationMs }, 'video length still outside the window');
        break;
      }
      lengthRev++;
      const lenKey = `t${t}.len${lengthRev}`;
      const length = lengthFeedback(voiced.decision, voiced.durationMs, config.pipeline.duration.windowMs);
      log.info({ stage: 'duration', attempt: lenKey, direction: voiced.decision.direction, words: voiced.decision.words }, 'length revision');
      const d = await draft(lenKey, approved.script, { length });
      if (d.kind !== 'passed') break;
      approved = d;
    }

    if (writerInfraError && reason.startsWith('writer_error')) {
      // CR-02: a budget or parse failure must not burn a finite seed; hand it back for a later run
      // (still reported in this run's alert). `tried` keeps it out of the rest of this run.
      await repo.topics.markNew(topic.id);
      rejected.push({ topicId: topic.id, reason });
      log.warn({ stage: 'topic', topicId: topic.id, reason }, 'writer failed; topic handed back for a later run');
    } else {
      await repo.topics.markRejected(topic.id, reason.slice(0, MAX_REASON));
      rejected.push({ topicId: topic.id, reason });
      log.warn({ stage: 'topic', topicId: topic.id, reason }, 'topic rejected');
    }
  }

  return { status: 'exhausted', rejected, ...gate };
}

type VoiceResult =
  | { kind: 'ok'; tts: TtsArtifact; speed: SpeedArtifact }
  | { kind: 'revise'; decision: Extract<DurationDecision, { kind: 'revise' }>; durationMs: number };

/** What identifies a take's voice (part of the tts inputSha, T-02-17). */
function voiceIdentity(cfg: Deps['config']['tts']): { provider: string; voice: string; model: string | null } {
  switch (cfg.provider) {
    case 'fal':
      return { provider: 'fal', voice: cfg.voice, model: cfg.model };
    case 'edge':
      return { provider: 'edge', voice: cfg.voice, model: null };
    default:
      return { provider: 'fake', voice: 'fake-blip', model: `msPerWord=${cfg.msPerWord}` };
  }
}

async function exists(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}

/**
 * One take: tts.tN.vK (narration through the TtsProvider into takes/tN.vK/) → speed.tN.vK (ffmpeg
 * time-stretch + caption scaling) → checkDuration. A take slightly outside the window gets one tempo
 * nudge (speed.tN.vK.n1). The winning take is copied to narration.wav.
 */
async function voice(
  deps: Deps,
  ctx: JobCtx,
  args: { t: number; take: number; script: Script; crash: (stage: string) => void },
): Promise<VoiceResult> {
  const { config } = deps;
  const { t, take, script, crash } = args;
  const takeKey = `t${t}.v${take}`;
  const narration = scriptToNarration(script);
  const words = countWords(narration);
  const outDir = path.join(ctx.dir, 'takes', takeKey);

  const tts = await runStage(
    ctx,
    `tts.${takeKey}`,
    TtsArtifactSchema,
    async () => {
      const res = await synthesizeText(deps, narration, outDir);
      const value = { ...res, audioFile: path.relative(ctx.dir, path.join(outDir, res.audioFile)) };
      return { value, meta: ttsStageMeta(res, script) };
    },
    {
      inputSha: sha256Json({ narration, ...voiceIdentity(config.tts) }),
      isValid: (v) => exists(path.join(ctx.dir, v.audioFile)),
    },
  );
  ctx.logger.info(
    { stage: 'tts', attempt: takeKey, provider: tts.provider, voice: tts.voice, words: tts.captions.length, estimatedCostUsd: tts.estimatedCostUsd ?? null, requestId: tts.requestId ?? null },
    'narration ready',
  );
  crash(`tts.${takeKey}`);

  const { factor: baseFactor, engine, nudgeBand } = config.audio.speed;
  const ttsSha = sha256Json(tts);
  const speedStage = async (key: string, factor: number): Promise<SpeedArtifact> => {
    const sp = await runStage(
      ctx,
      `speed.${key}`,
      SpeedArtifactSchema,
      async () => {
        const value = await speedUp(deps, { jobDir: ctx.dir, tts, factor, engine, outFile: `narration.${key}.wav` });
        return { value, meta: { provider: engine, meta: { factor, engine, words, durationMs: value.durationMs } } };
      },
      { inputSha: sha256Json({ ttsSha, factor, engine }), isValid: (v) => exists(path.join(ctx.dir, v.audioFile)) },
    );
    ctx.logger.info({ stage: 'speed', attempt: key, factor, engine, durationMs: sp.durationMs }, 'narration sped up');
    crash(`speed.${key}`);
    return sp;
  };

  const durationCfg = { ...config.pipeline.duration, tailMs: config.render.tailMs };
  let speed = await speedStage(takeKey, baseFactor);
  let decision = checkDuration(speed.durationMs, durationCfg, { factor: baseFactor, baseFactor, nudgeBand });
  if (decision.kind === 'nudge') {
    // One free tempo nudge per take (no re-voice), then the window is checked again without nudging.
    speed = await speedStage(`${takeKey}.n1`, decision.factor);
    decision = checkDuration(speed.durationMs, durationCfg, { factor: decision.factor, baseFactor, nudgeBand: 0 });
  }
  if (decision.kind === 'revise') {
    ctx.logger.warn({ stage: 'duration', attempt: takeKey, durationMs: speed.durationMs, direction: decision.direction, words: decision.words }, 'video length outside the window');
    return { kind: 'revise', decision, durationMs: speed.durationMs };
  }
  if (decision.kind === 'nudge') throw new Error('unreachable: second nudge');

  await copyFile(path.join(ctx.dir, speed.audioFile), path.join(ctx.dir, FINAL_NARRATION));
  ctx.logger.info({ stage: 'duration', attempt: takeKey, durationMs: speed.durationMs, factor: speed.factor }, 'video length inside the window');
  return { kind: 'ok', tts, speed: { ...speed, audioFile: FINAL_NARRATION } };
}
