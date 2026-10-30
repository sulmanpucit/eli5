import { randomBytes } from 'node:crypto';
import { access, mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  CaptionSchema,
  FactCheckSchema,
  RenderPropsSchema,
  ScriptSchema,
  TopicSchema,
  factCheckPasses,
  failingClaims,
  type Claim,
  type RunSummary,
} from '@eli5/core';
import { z } from 'zod';
import type { Deps } from '../container.js';
import type { JobRow } from '../db/schema.js';
import { factCheckScript } from '../stages/factcheck.js';
import { buildRenderProps } from '../stages/props.js';
import { renderVideo } from '../stages/render.js';
import { writeScript } from '../stages/script.js';
import { synthesizeNarration } from '../stages/tts.js';
import { runStage, sha256File, type JobCtx } from './checkpoint.js';

export interface RunOptions {
  /** CLI `--topic`: use this question instead of asking the topic source (new jobs only). */
  topicOverride?: string | null;
  /** CLI `--job <id>`: resume this job. */
  jobId?: string | null;
  /** Test-only hook: throw SimulatedCrash right after the named stage completes. Not a CLI flag. */
  crashAfter?: string;
}

export class JobNotFoundError extends Error {
  override name = 'JobNotFoundError';
}

/** Thrown by the crashAfter test hook to simulate a killed process. */
export class SimulatedCrash extends Error {
  override name = 'SimulatedCrash';
}

/** j_<yyyyMMddHHmmss UTC>_<6 hex>. */
export function newJobId(now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  return `j_${stamp}_${randomBytes(3).toString('hex')}`;
}

/** Compact, bounded reason stored on the rejected topic row. */
function rejectReason(claims: Claim[]): string {
  return claims
    .map((c) => `[${c.label}] ${c.claim} :: ${c.reason}`)
    .join(' | ')
    .slice(0, 2000);
}

async function exists(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}

export const TtsArtifactSchema = z.object({
  audioFile: z.string().min(1),
  captions: z.array(CaptionSchema).min(1),
  provider: z.string(),
  voice: z.string(),
});

export const RenderArtifactSchema = z.object({
  videoPath: z.string(),
  videoSha256: z.string(),
  bundleMs: z.number(),
  renderMs: z.number(),
});

/** --job, else the latest still-running job (resume), else a new job. */
async function openJob(deps: Deps, opts: RunOptions): Promise<{ job: JobRow; resumed: boolean }> {
  const { repo, config } = deps;
  if (opts.jobId) {
    const job = await repo.jobs.get(opts.jobId);
    if (!job) throw new JobNotFoundError(`no job with id ${opts.jobId}`);
    if (job.status !== 'running') await repo.jobs.setStatus(job.id, 'running');
    return { job, resumed: true };
  }
  const running = await repo.jobs.findRunning();
  if (running) return { job: running, resumed: true };
  const id = newJobId();
  return { job: await repo.jobs.create({ id, dir: path.join(config.paths.runsDir, id) }), resumed: false };
}

/**
 * topic.t1 → script.t1 → factcheck.t1 (code-computed gate) → tts → props → render, each a
 * checkpointed stage. A killed run resumes the same job and skips every finished stage (FND-03).
 * The stage keys carry the topic attempt (t1) so Plan 04's loop can add t2/t3 and rev1.
 */
export async function runPipeline(deps: Deps, opts: RunOptions = {}): Promise<RunSummary> {
  const { logger, notifier, repo } = deps;
  const { job, resumed } = await openJob(deps, opts);
  const jobId = job.id;
  const jobDir = job.dir;
  await mkdir(jobDir, { recursive: true });
  const log = logger.child({ jobId });
  log.info({ resumed, dir: jobDir }, resumed ? 'resuming job' : 'new job');
  if (resumed && opts.topicOverride) log.warn('ignoring --topic while resuming an existing job');

  const ctx: JobCtx = { jobId, dir: jobDir, repo, logger: log };
  const crashCheck = (stage: string): void => {
    if (opts.crashAfter === stage) throw new SimulatedCrash(`simulated crash after ${stage}`);
  };

  const topic = await runStage(ctx, 'topic.t1', TopicSchema, async () => ({
    value: await deps.topics.next({ override: opts.topicOverride ?? null }),
  }));
  await repo.topics.markInProgress(topic, jobId);
  await repo.jobs.setTopic(jobId, topic.id);
  log.info({ stage: 'topic', topicId: topic.id, source: topic.source, question: topic.question }, 'topic selected');
  crashCheck('topic.t1');

  const script = await runStage(ctx, 'script.t1', ScriptSchema, async () => {
    const res = await writeScript(deps, topic);
    return { value: res.output, meta: res };
  });
  log.info({ stage: 'script', words: script.estimatedWords }, 'script ready');
  crashCheck('script.t1');

  // Only the verifier's claims are stored; the verdict is recomputed in code on every load (D-09).
  const factCheck = await runStage(ctx, 'factcheck.t1', FactCheckSchema, async () => {
    const fc = await factCheckScript(deps, topic, script);
    return { value: fc.factCheck, meta: fc.result };
  });
  crashCheck('factcheck.t1');
  if (!factCheckPasses(factCheck)) {
    // D-09 / D-11: a failing script never reaches TTS. D-12: rejected with the reason, never retried.
    const failing = failingClaims(factCheck);
    await repo.topics.markRejected(topic.id, rejectReason(failing));
    await repo.jobs.setStatus(jobId, 'exhausted', 'fact-check failed');
    log.warn({ stage: 'factcheck', failing: failing.length, claims: factCheck.claims.length }, 'fact-check failed');
    await notifier.alert({
      level: 'error',
      stage: 'factcheck',
      jobId,
      message: `Fact-check failed (${failing.length} failing claim(s)) for topic ${topic.id}; nothing rendered.`,
    });
    return { outcome: 'exhausted', jobId, videoPath: null, timings: null, uploads: [] };
  }
  log.info({ stage: 'factcheck', claims: factCheck.claims.length }, 'fact-check passed');

  const tts = await runStage(
    ctx,
    'tts',
    TtsArtifactSchema,
    async () => {
      const res = await synthesizeNarration(deps, script, jobDir);
      return { value: res, meta: { provider: res.provider, model: res.voice } };
    },
    { isValid: (v) => exists(path.join(jobDir, v.audioFile)) },
  );
  log.info({ stage: 'tts', provider: tts.provider, voice: tts.voice, words: tts.captions.length }, 'narration ready');
  crashCheck('tts');

  const props = await runStage(
    ctx,
    'props',
    RenderPropsSchema,
    async () => ({ value: await buildRenderProps(deps, script, tts, jobDir) }),
    { isValid: async (p) => p.audioFile === null || exists(path.join(jobDir, 'public', p.audioFile)) },
  );
  crashCheck('props');

  const rendered = await runStage(
    ctx,
    'render',
    RenderArtifactSchema,
    async () => {
      const r = await renderVideo({ jobDir, props, logger: log });
      return { value: { ...r, videoSha256: await sha256File(r.videoPath) } };
    },
    {
      isValid: async (r) => (await exists(r.videoPath)) && (await sha256File(r.videoPath)) === r.videoSha256,
    },
  );
  await repo.jobs.setStatus(jobId, 'rendered');
  await repo.topics.markUsed(topic.id);
  crashCheck('render');

  return {
    outcome: 'rendered',
    jobId,
    videoPath: rendered.videoPath,
    timings: { bundleMs: rendered.bundleMs, renderMs: rendered.renderMs },
    uploads: [],
  };
}
