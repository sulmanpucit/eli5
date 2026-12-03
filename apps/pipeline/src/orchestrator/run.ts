import { randomBytes } from 'node:crypto';
import { access, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { RenderPropsSchema, TopicsExhaustedError, type MusicTrack, type RunSummary } from '@eli5/core';
import { z } from 'zod';
import type { Deps } from '../container.js';
import type { JobRow } from '../db/schema.js';
import { buildMetadata } from '../stages/metadata.js';
import { MixArtifactSchema, chooseTrack, mixInputSha, mixVideo } from '../stages/mix.js';
import { buildRenderProps } from '../stages/props.js';
import { renderVideo } from '../stages/render.js';
import { UploadFailedError, toUploadSummary, uploadStage } from '../stages/upload.js';
import { runStage, sha256File, sha256Json, type JobCtx } from './checkpoint.js';
import { isKillSwitchOn } from './switches.js';
import { runTopicLoop, type TopicLoopResult } from './topic-loop.js';
import type { JobStatus, UploadStatus } from '../db/schema.js';

export interface RunOptions {
  /** CLI `--topic`: use this question instead of asking the topic source (new jobs only). */
  topicOverride?: string | null;
  /** CLI `--job <id>`: resume this job. */
  jobId?: string | null;
  /** CLI --dry-run (ELI5_DRY_RUN and pipeline.dryRun are read from config/env). */
  dryRun?: boolean;
  /** Test-only hook: throw SimulatedCrash right after the named stage completes. Not a CLI flag. */
  crashAfter?: string;
  /** Test-only hook: runs between render and upload (e.g. to flip the kill switch). Not a CLI flag. */
  beforeUpload?: () => void | Promise<void>;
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

async function exists(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}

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
 * Topic loop (topic.cN → dedupe.cN → safety.cN → variation.tN → script/lint/factcheck → tts.tN.vK → speed.tN.vK
 * → duration check, see topic-loop.ts) → props →
 * render → mix → upload, each a checkpointed stage. A killed run resumes the same job and skips every
 * finished stage (FND-03).
 */
export async function runPipeline(deps: Deps, opts: RunOptions = {}): Promise<RunSummary> {
  const { logger, notifier, repo, config } = deps;
  const { job, resumed } = await openJob(deps, opts);
  const jobId = job.id;
  const jobDir = job.dir;
  await mkdir(jobDir, { recursive: true });
  const log = logger.child({ jobId });
  log.info({ resumed, dir: jobDir }, resumed ? 'resuming job' : 'new job');
  if (resumed && opts.topicOverride) log.warn('ignoring --topic while resuming an existing job');
  if (isKillSwitchOn(config, deps.env)) log.warn({ killSwitch: true }, 'kill switch is on: this run will render but not publish');

  const ctx: JobCtx = { jobId, dir: jobDir, repo, logger: log };
  const crashCheck = (stage: string): void => {
    if (opts.crashAfter === stage) throw new SimulatedCrash(`simulated crash after ${stage}`);
  };

  // D-14: warn once per run when the seed pool runs low (0 is handled by the exhausted path below).
  const unused = await deps.topics.unusedCount();
  const { lowWater } = config.topics;
  if (unused > 0 && unused < lowWater) {
    log.warn({ stage: 'topic', unused, lowWater }, 'few unused topics left');
    await notifier.alert({
      level: 'warn',
      stage: 'topic',
      jobId,
      message: `Only ${unused} unused topics left in seeds/seeds.json (alert below ${lowWater}). Add more questions.`,
    });
  }

  // D-09..D-13: gate (dedupe, safety) → write → verify (verdict in code) → one revision → up to maxTopicsPerRun topics.
  let loop: TopicLoopResult;
  try {
    loop = await runTopicLoop(deps, ctx, { topicOverride: opts.topicOverride ?? null, crashCheck });
  } catch (e) {
    if (!(e instanceof TopicsExhaustedError)) throw e;
    // D-14: no unused topic at all: skip the slot and alert.
    await repo.jobs.setStatus(jobId, 'exhausted', 'no unused topics left');
    log.error({ stage: 'topic' }, 'no unused topics left');
    await notifier.alert({ level: 'error', stage: 'topic', jobId, message: 'No unused topics left in seeds/seeds.json; slot skipped. Add more questions.' });
    return { outcome: 'exhausted', jobId, videoPath: null, timings: null, uploads: [] };
  }

  // D-12: list skipped duplicates once so the owner can reword them.
  if (loop.duplicates.length > 0) {
    const list = loop.duplicates.map((d) => `${d.topicId} "${d.question}" (duplicates ${d.duplicateOf})`).join('; ');
    await notifier.alert({
      level: 'warn',
      stage: 'topic',
      jobId,
      message: `Skipped ${loop.duplicates.length} duplicate topic(s); reword them in seeds/seeds.json: ${list}`,
    });
  }

  if (loop.status === 'tts_failed') {
    // D-03: the voice failed after its retries. Skip the slot, hand the topic back, alert; no other voice.
    const msg = loop.error.message;
    await repo.topics.markNew(loop.topic.id);
    await repo.jobs.setStatus(jobId, 'failed', `tts: ${msg}`.slice(0, 1000));
    log.error({ stage: 'tts', kind: loop.error.kind, error: msg }, 'voice generation failed; slot skipped');
    await notifier.alert({
      level: 'error',
      stage: 'tts',
      jobId,
      message: `Voice generation failed after retries; slot skipped (${loop.error.kind}): ${msg}`.slice(0, 1000),
    });
    return { outcome: 'failed', jobId, videoPath: null, timings: null, uploads: [] };
  }

  if (loop.status === 'exhausted') {
    const counts = exhaustedCounts(loop);
    const detail = `${counts.factcheck} fact-check, ${counts.lint} lint, ${counts.writer} writer error, ${counts.length} length, ${counts.ttsPolicy} voice refused, ${counts.unsafe} unsafe, ${counts.duplicate} duplicate`;
    await repo.jobs.setStatus(jobId, 'exhausted', `no topic passed (${detail})`);
    log.warn({ stage: 'factcheck', rejected: loop.rejected, unsafe: loop.unsafe, duplicates: loop.duplicates }, 'no topic passed');
    await notifier.alert({
      level: 'error',
      stage: loop.rejected.length > 0 ? 'factcheck' : 'topic',
      jobId,
      message: `No topic passed (${detail}); slot skipped`,
    });
    return { outcome: 'exhausted', jobId, videoPath: null, timings: null, uploads: [] };
  }
  const { topic, script } = loop;
  log.info({ stage: 'factcheck', attempt: loop.attempt, topicId: topic.id }, 'script approved');

  const speed = loop.speed;
  log.info(
    { stage: 'tts', provider: loop.tts.provider, voice: loop.tts.voice, words: speed.captions.length, factor: speed.factor, durationMs: speed.durationMs },
    'narration ready',
  );

  const props = await runStage(
    ctx,
    'props',
    RenderPropsSchema,
    async () => ({ value: await buildRenderProps(deps, script, speed, jobDir) }),
    {
      // WR-04: a different winning take (or speed factor) rebuilds the props.
      inputSha: sha256Json(speed),
      isValid: async (p) => p.audioFile === null || exists(path.join(jobDir, 'public', p.audioFile)),
    },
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
      inputSha: sha256Json(props),
      // A pre-mix artifact (video.mp4) re-renders so the mix never overwrites its own input.
      isValid: async (r) =>
        path.basename(r.videoPath) === 'video.voice.mp4' && (await exists(r.videoPath)) && (await sha256File(r.videoPath)) === r.videoSha256,
    },
  );
  await repo.jobs.setStatus(jobId, 'rendered');
  // WR-03: the topic stays in_progress until the upload outcome is known (marked after the upload).
  crashCheck('render');

  // AUD-04 / D-16 / D-19: music bed ducked under the voice, mastered to -14 LUFS; upload uses the mix.
  // CR-01: music never blocks publishing. A missing/invalid manifest or a probe failure would otherwise
  // fail every resume of this job the same way (the pick is seeded by the job id).
  let track: MusicTrack | null = null;
  try {
    track = await chooseTrack(deps, jobId, rendered.videoPath);
  } catch (e) {
    const error = (e as Error).message;
    log.warn({ stage: 'mix', error }, 'music pick failed; mixing voice-only');
    await notifier.alert({ level: 'warn', stage: 'mix', jobId, message: `music pick failed (${error.slice(0, 300)}); mixing voice-only` });
  }
  const mixed = await runStage(
    ctx,
    'mix',
    MixArtifactSchema,
    async () => {
      const m = await mixVideo(deps, {
        jobDir,
        jobId,
        voiceVideoPath: rendered.videoPath,
        narrationPath: props.audioFile === null ? null : path.join(jobDir, 'public', props.audioFile),
        track,
        logger: log,
      });
      return {
        value: m,
        meta: { meta: { trackId: m.trackId, gainDb: m.gainDb, voiceLufs: m.voiceLufs, integratedLufs: m.integratedLufs, truePeakDb: m.truePeakDb, passes: m.passes } },
      };
    },
    {
      inputSha: mixInputSha({ videoSha: rendered.videoSha256, mix: config.audio.mix, musicProvider: config.music.provider, track }),
      isValid: async (m) => (await exists(m.videoPath)) && (await sha256File(m.videoPath)) === m.videoSha256,
    },
  );
  crashCheck('mix');

  const timings = { bundleMs: rendered.bundleMs, renderMs: rendered.renderMs };
  const metadata = buildMetadata(script, topic, mixed);
  await opts.beforeUpload?.();

  let upload;
  try {
    upload = await uploadStage(deps, job, mixed, metadata, { dryRun: opts.dryRun ?? false, logger: log });
  } catch (e) {
    if (!(e instanceof UploadFailedError)) throw e;
    // A failed upload keeps burning the topic (unchanged; retry semantics are CR-01, Phase 2).
    await repo.topics.markUsed(topic.id);
    await repo.jobs.setStatus(jobId, 'failed', `upload failed: ${e.message}`.slice(0, 1000));
    log.error({ stage: 'upload', error: e.message }, 'upload failed');
    await notifier.alert({ level: 'error', stage: 'upload', jobId, message: `YouTube upload failed: ${e.message}` });
    return { outcome: 'failed', jobId, videoPath: mixed.videoPath, timings, uploads: [toUploadSummary(e.upload)] };
  }

  // WR-03: a dry run or kill-switch block hands the topic back so the seed is not consumed.
  if (upload.status === 'skipped_dry_run' || upload.status === 'blocked_kill_switch') await repo.topics.markNew(topic.id);
  else await repo.topics.markUsed(topic.id);

  const status = JOB_STATUS_FOR_UPLOAD[upload.status] ?? 'failed';
  await repo.jobs.setStatus(jobId, status, status === 'failed' ? `unexpected upload status ${upload.status}` : null);
  return {
    outcome: status,
    jobId,
    videoPath: mixed.videoPath,
    timings,
    uploads: [toUploadSummary(upload)],
  };
}

/** Rejection counts per reason for the exhausted alert. */
export function exhaustedCounts(loop: Extract<TopicLoopResult, { status: 'exhausted' }>) {
  const lint = loop.rejected.filter((r) => r.reason.startsWith('lint:')).length;
  const writer = loop.rejected.filter((r) => r.reason.startsWith('writer_error')).length;
  const length = loop.rejected.filter((r) => r.reason.startsWith('length_out_of_range')).length;
  const ttsPolicy = loop.rejected.filter((r) => r.reason.startsWith('tts_content_policy')).length;
  return {
    factcheck: loop.rejected.length - lint - writer - length - ttsPolicy,
    lint,
    writer,
    length,
    ttsPolicy,
    unsafe: loop.unsafe.length,
    duplicate: loop.duplicates.length,
  };
}

const JOB_STATUS_FOR_UPLOAD: Partial<Record<UploadStatus, Exclude<JobStatus, 'running' | 'rendered'>>> = {
  posted: 'published',
  skipped_dry_run: 'dry_run_complete',
  blocked_kill_switch: 'blocked_kill_switch',
};
