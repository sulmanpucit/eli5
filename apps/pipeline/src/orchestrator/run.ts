import { createHash, randomBytes } from 'node:crypto';
import { access, mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_STYLE,
  RenderPropsSchema,
  ResolvedStyleSchema,
  TopicsExhaustedError,
  beatRanges,
  scriptToNarration,
  type MusicTrack,
  type RunSummary,
} from '@eli5/core';
import { z } from 'zod';
import type { Deps } from '../container.js';
import type { Logger } from '../logger.js';
import type { JobRow, JobRunMode } from '../db/schema.js';
import { CoverArtifactSchema, coverKeyWord, renderCover } from '../stages/cover.js';
import { buildMetadata } from '../stages/metadata.js';
import { MIXED_VIDEO_FILE, MixArtifactSchema, chooseTrack, mixInputSha, mixVideo, type MixArtifact } from '../stages/mix.js';
import { buildRenderProps } from '../stages/props.js';
import { QA_LOGIC_VERSION, QaArtifactSchema, classifyQaFailures, describeQaFailures, runQa, type QaArtifact } from '../stages/qa.js';
import { bundleComposition, renderVideo, resolveGl } from '../stages/render.js';
import { StockArtifactSchema, clipsForProps, fetchCutaways, stockArtifactValid, stockInputSha, type StockArtifact } from '../stages/stock.js';
import { UploadFailedError, UploadInterruptedError, UploadNeedsAttentionError, toUploadSummary, uploadStage } from '../stages/upload.js';
import { runStage, sha256File, sha256Json, type JobCtx } from './checkpoint.js';
import {
  PLATFORM_ORDER,
  assertNoFakeContentForPublish,
  canResumeUnder,
  enabledPlatforms,
  isKillSwitchOn,
  isPlatformEnabled,
  primaryPlatform,
  runModeFor,
} from './switches.js';
import { runTopicLoop, type TopicLoopResult } from './topic-loop.js';
import { buildVideoLogRow } from '../ops/video-log.js';
import type { JobStatus, UploadStatus } from '../db/schema.js';

export interface RunOptions {
  /** CLI `--topic`: use this question instead of asking the topic source (new jobs only). */
  topicOverride?: string | null;
  /** CLI `--job <id>`: resume this job. */
  jobId?: string | null;
  /** CLI --dry-run (ELI5_DRY_RUN and pipeline.dryRun are read from config/env). */
  dryRun?: boolean;
  /**
   * D-08 (04-05): ISO go-live time for a public upload (sent as private + status.publishAt). Set only by the
   * slot run, and only when the slot is still at least minPublishAtLeadMinutes ahead; null publishes now.
   */
  publishAt?: string | null;
  /** Test-only hook: throw SimulatedCrash right after the named stage completes. Not a CLI flag. */
  crashAfter?: string;
  /** Test-only hook: runs between render and upload (e.g. to flip the kill switch). Not a CLI flag. */
  beforeUpload?: () => void | Promise<void>;
  /** Test-only hook: rewrite a QA attempt's result (stage 'qa' or 'qa.r2') before it is stored. Not a CLI flag. */
  qaTestHook?: (stage: string, result: QaArtifact) => QaArtifact;
}

/**
 * Render outputs: render.ts VOICE_VIDEO_FILE for the first attempt (kept as a literal here so tests that
 * stub stages/render.js need not re-export it), and the D-17 QA retry outputs (each attempt keeps its
 * own files and stage artifact).
 */
const VOICE_VIDEO_FILE = 'video.voice.mp4';
export const RETRY_VOICE_VIDEO_FILE = 'video.voice.r2.mp4';
export const RETRY_MIXED_VIDEO_FILE = 'video.r2.mp4';
/** D-17 audio retry: the limiter ceiling is lowered by this much on mix.r2. */
export const QA_AUDIO_RETRY_LIMITER_OFFSET_DB = -0.5;

export class JobNotFoundError extends Error {
  override name = 'JobNotFoundError';
}

/** WR-12 (T-03-16-02): `--job` of a job whose run mode the current (publishing) run may not resume. */
export class JobNotResumableError extends Error {
  override name = 'JobNotResumableError';
}

/** CR-03 / WR-02: automatic resumes per job before it is retired (explicit --job is not capped). */
export const MAX_AUTO_RESUMES = 2;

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

/** D-19: Pip's cover pose, seeded by the job id (varies per video, stable on resume). */
export function coverPose(jobId: string): 'curious' | 'spark' | 'wave' {
  const poses = ['curious', 'spark', 'wave'] as const;
  return poses[createHash('sha256').update(jobId).digest()[0]! % poses.length]!;
}

/**
 * CR-03 / T-03-16-07: after this job's own status is set to failed, hand its topic back, or park it once
 * qa_failed + failed jobs for the topic reach qa.maxQaFailuresPerTopic. A topic that is no longer
 * in_progress for this job (already settled or reclaimed) is left alone. Returns a note for the alert.
 */
async function settleTopicAfterFailure(deps: Deps, topicId: string | null, jobId: string): Promise<string> {
  if (!topicId) return 'no topic claimed';
  const { repo, config } = deps;
  const topic = await repo.topics.get(topicId);
  if (!topic || topic.status !== 'in_progress' || topic.jobId !== jobId) return `topic ${topicId} left as ${topic?.status ?? 'missing'}`;
  const failures = (await repo.jobs.countByTopicAndStatus(topicId, 'qa_failed')) + (await repo.jobs.countByTopicAndStatus(topicId, 'failed'));
  const cap = config.qa.maxQaFailuresPerTopic;
  if (failures >= cap) {
    await repo.topics.markRejected(topicId, 'failure_parked');
    return `topic ${topicId} parked after ${failures} failures`;
  }
  await repo.topics.markNew(topicId);
  return `topic ${topicId} handed back (${failures}/${cap} failures)`;
}

/**
 * CR-03 / WR-12: end a job the automatic resume path will not continue. Settled by its upload row so a
 * possibly-published video is never re-posted and its topic never handed back (T-03-16-03). An
 * uploading/interrupted row (D-01) leaves the job upload_pending: the next run reconciles it with the platform first.
 * CR-03 (04-04, T-04-04-03): a 'rendered' job with no started upload whose video was kept as a GitHub Actions
 * artifact (artifactRunId set) also becomes upload_pending (topic used): `upload retry` publishes the artifact
 * instead of a fresh run re-paying for the same topic.
 */
async function retireJob(deps: Deps, job: JobRow, reason: string, log: Logger): Promise<void> {
  const { repo, notifier } = deps;
  const row = await repo.uploads.get(job.id, 'youtube');
  let status: JobStatus;
  let topicNote: string;
  if (row?.status === 'uploading' || row?.status === 'interrupted') {
    // attemptStartedAt is kept: the D-04 timing runs from the real attempt.
    await repo.uploads.set(job.id, 'youtube', { status: 'interrupted', lastError: 'interrupted mid-publish (outcome unknown); reconciled first on the next run' });
    status = 'upload_pending';
    await repo.jobs.setStatus(job.id, status, `${reason}; upload interrupted mid-publish (outcome unknown)`.slice(0, 1000));
    if (job.topicId) await repo.topics.markUsed(job.topicId);
    topicNote = job.topicId ? `topic ${job.topicId} burned` : 'no topic claimed';
  } else if ((!row || row.status === 'pending') && job.status === 'rendered' && job.artifactRunId) {
    status = 'upload_pending';
    await repo.jobs.setStatus(job.id, status, `${reason}; rendered video kept as artifact`.slice(0, 1000));
    if (job.topicId) await repo.topics.markUsed(job.topicId);
    topicNote = job.topicId ? `topic ${job.topicId} burned` : 'no topic claimed';
  } else if (row?.status === 'posted') {
    status = 'published';
    await repo.jobs.setStatus(job.id, status, null);
    if (job.topicId) await repo.topics.markUsed(job.topicId);
    topicNote = job.topicId ? `topic ${job.topicId} used` : 'no topic claimed';
  } else {
    status = 'failed';
    await repo.jobs.setStatus(job.id, status, reason.slice(0, 1000));
    topicNote = await settleTopicAfterFailure(deps, job.topicId, job.id);
  }
  log.error({ stage: 'resume', retiredJobId: job.id, reason, status }, 'job retired instead of resumed');
  const attention =
    status === 'upload_pending' && !row
      ? ` Rendered video kept as artifact ${job.artifactName ?? `video-${job.id}`}; the next scheduled run or \`upload retry\` publishes it.`
      : status === 'upload_pending'
      ? ' The previous publish may be live: the next run reconciles it with YouTube first (D-01); nothing is re-posted blind.'
      : status === 'published'
        ? ' Its video was already posted; it is not re-posted.'
        : '';
  await notifier.alert({
    level: 'error',
    stage: 'resume',
    jobId: job.id,
    message: `Job ${job.id} retired (${reason}); status ${status}; ${topicNote}; a fresh job starts now.${attention}`.slice(0, 2000),
  });
}

/**
 * --job (owner-driven: never capped, refused with JobNotResumableError if its run mode is foreign or its job
 * dir is missing on this machine), else the latest running/rendered job: retired when its run mode is foreign
 * (WR-12), its job dir is missing (CR-03: started on another runner/host, so resuming would re-pay for and
 * rewrite its script and voice) or it has used its MAX_AUTO_RESUMES automatic resumes (CR-03), else resumed;
 * else a new job recording `runMode`.
 */
async function openJob(
  deps: Deps,
  opts: RunOptions,
  runMode: JobRunMode,
  log: Logger,
): Promise<{ job: JobRow; resumed: boolean }> {
  const { repo, config } = deps;
  const allowFake = config.pipeline.allowFakeContent;
  if (opts.jobId) {
    const job = await repo.jobs.get(opts.jobId);
    if (!job) throw new JobNotFoundError(`no job with id ${opts.jobId}`);
    if (!canResumeUnder(job.runMode, runMode, allowFake)) {
      throw new JobNotResumableError(
        `job ${job.id} was created as ${job.runMode ?? 'unknown (pre-0004)'} and cannot be resumed by a ${runMode} run`,
      );
    }
    // CR-03: the job's stage files live on another machine; resuming would re-run and re-pay for every stage.
    if (!(await exists(job.dir))) {
      throw new JobNotResumableError(
        `job ${job.id} has no job dir on this machine; its stages would be re-run and paid for again. ` +
          `Publish its rendered video with \`pnpm eli5 upload retry --job ${job.id} --video <path>\` or abandon it`,
      );
    }
    if (job.status !== 'running') await repo.jobs.setStatus(job.id, 'running');
    return { job, resumed: true };
  }
  for (let i = 0; i < 20; i++) {
    const running = await repo.jobs.findRunning();
    if (!running) break;
    if (!canResumeUnder(running.runMode, runMode, allowFake)) {
      await retireJob(deps, running, `not resumable by a ${runMode} run (created as ${running.runMode ?? 'unknown (pre-0004)'})`, log);
      continue;
    }
    // CR-03: checked before bumpResumeAttempts so a foreign job never spends a resume.
    if (!(await exists(running.dir))) {
      await retireJob(deps, running, 'job dir missing on this machine (CR-03: started on another runner/host)', log);
      continue;
    }
    const n = await repo.jobs.bumpResumeAttempts(running.id);
    if (n > MAX_AUTO_RESUMES) {
      await retireJob(deps, running, `resume cap reached (${MAX_AUTO_RESUMES} automatic resumes)`, log);
      continue;
    }
    return { job: { ...running, resumeAttempts: n }, resumed: true };
  }
  const id = newJobId();
  return { job: await repo.jobs.create({ id, dir: path.join(config.paths.runsDir, id), runMode }), resumed: false };
}

/**
 * Topic loop (topic.cN → dedupe.cN → safety.cN → variation.tN → script/lint/factcheck → tts.tN.vK → speed.tN.vK
 * → duration check, see topic-loop.ts) → props →
 * render → cover (D-19, never blocking) → mix → qa (VID-06 gate; one free retry: mix.r2 or render.r2 + mix.r2, then qa.r2) → upload,
 * each a checkpointed stage. A video that fails QA is never uploaded (outcome qa_failed). A killed run resumes the same job and skips every
 * finished stage (FND-03).
 * Every error after render is settled in the same run (CR-03): published if the upload row is posted, upload_pending if the publish
 * outcome is unknown (D-01: the next run reconciles with the platform first), otherwise failed + alert; only SimulatedCrash (a modelled kill) leaves the job rendered for the capped resume path.
 */
export async function runPipeline(deps: Deps, opts: RunOptions = {}): Promise<RunSummary> {
  const { logger, notifier, repo, config } = deps;
  // WR-05: refuse a real publish with fake content before any job or topic claim exists.
  assertNoFakeContentForPublish(config, deps.env, opts.dryRun ?? false, logger);
  // WR-12: the mode this run would record on a new job; decides which jobs it may resume.
  const runMode = runModeFor(config, deps.env, opts.dryRun ?? false);
  const { job, resumed } = await openJob(deps, opts, runMode, logger);
  const jobId = job.id;
  const jobDir = job.dir;
  await mkdir(jobDir, { recursive: true });
  const log = logger.child({ jobId });
  log.info({ resumed, dir: jobDir, runMode, jobRunMode: job.runMode, resumeAttempts: job.resumeAttempts }, resumed ? 'resuming job' : 'new job');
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

  // VID-04: the style 03-07 records for this job; a missing or invalid record falls back to DEFAULT_STYLE.
  const recordedStyle = ResolvedStyleSchema.safeParse(await repo.variations.getStyle(jobId));
  const style = recordedStyle.success ? recordedStyle.data : DEFAULT_STYLE;

  // VID-03 / D-07..D-11: real footage for the script's cutaway beats. D-10: never blocking; a beat whose
  // clip cannot be found, downloaded or transcoded is skipped with a warning and plays its animated scene.
  let stock: StockArtifact = { clips: [], skipped: [] };
  try {
    const last = speed.captions.at(-1);
    const ranges = last ? beatRanges(script, speed.captions, last.endMs + config.render.tailMs) : [];
    stock = await runStage(
      ctx,
      'stock',
      StockArtifactSchema,
      async () => {
        const s = await fetchCutaways(deps, { jobId, jobDir, script, beatRanges: ranges, seed: jobId, logger: log });
        return { value: s, meta: { meta: { clips: s.clips.map((c) => c.beatId), skipped: s.skipped.map((k) => k.beatId) } } };
      },
      {
        inputSha: stockInputSha(script, config.stock),
        isValid: (s) => stockArtifactValid(jobDir, s),
      },
    );
  } catch (e) {
    const error = (e as Error).message;
    log.warn({ stage: 'stock', error }, 'stock stage failed; no cutaways in this video');
    await notifier.alert({ level: 'warn', stage: 'stock', jobId, message: `stock stage failed (${error.slice(0, 300)}); no cutaways in this video` });
  }
  const clips = clipsForProps(stock);
  crashCheck('stock');

  const props = await runStage(
    ctx,
    'props',
    RenderPropsSchema,
    async () => ({ value: await buildRenderProps(deps, { script, speed, style, clips }, jobDir) }),
    {
      // WR-04: a different winning take, speed factor, style, script or cutaway clip set rebuilds the props.
      inputSha: sha256Json({ speed, style, script, ...(Object.keys(clips).length > 0 ? { clips } : {}) }),
      isValid: async (p) =>
        (p.audioFile === null || (await exists(path.join(jobDir, 'public', p.audioFile)))) &&
        (await Promise.all(Object.values(p.clips).map((c) => exists(path.join(jobDir, 'public', c.file))))).every(Boolean),
    },
  );
  crashCheck('props');

  // Pattern 8: one webpack bundle per run, shared by the video render(s) and the cover still. It is made
  // by the first stage that actually renders (a cached render on resume leaves it to the cover stage).
  let serveUrl: string | undefined;
  const sharedServeUrl = async (): Promise<string> => (serveUrl ??= (await bundleComposition(jobDir, log)).serveUrl);

  // 'render' writes video.voice.mp4; the D-17 QA re-render 'render.r2' writes video.voice.r2.mp4.
  const renderAs = (stage: string, outFile: string) =>
    runStage(
      ctx,
      stage,
      RenderArtifactSchema,
      async () => {
        const { serveUrl: used, ...r } = await renderVideo({ jobDir, props, logger: log, render: config.render, outFile, serveUrl });
        serveUrl ??= used;
        return { value: { ...r, videoSha256: await sha256File(r.videoPath) } };
      },
      {
        inputSha: sha256Json(props),
        // A pre-mix artifact (video.mp4) re-renders so the mix never overwrites its own input.
        isValid: async (r) =>
          path.basename(r.videoPath) === outFile && (await exists(r.videoPath)) && (await sha256File(r.videoPath)) === r.videoSha256,
      },
    );
  const rendered = await renderAs('render', VOICE_VIDEO_FILE);
  await repo.jobs.setStatus(jobId, 'rendered');
  // WR-03: the topic stays in_progress until the upload outcome is known (marked after the upload).
  crashCheck('render');

  // CR-03: every error from here on is settled in this run (published / upload_pending / needs_attention / failed + alert);
  // only SimulatedCrash (a modelled kill) leaves the job 'rendered' for the capped resume path.
  const timings = { bundleMs: rendered.bundleMs, renderMs: rendered.renderMs };
  let postRenderStage = 'cover';
  let lastVideoPath: string | null = null;
  try {

    // VID-05 / D-19: the cover card (thumbnail), from the same bundle. CR-01 pattern: a cover failure is a
    // warning only; the video still goes through QA and upload, just without a custom thumbnail.
    let coverPath: string | null = null;
    try {
      const hook = props.beats.find((b) => b.role === 'hook') ?? props.beats[0];
      const keyWord = coverKeyWord(topic.question, hook?.emphasis ?? '');
      const pipPose = coverPose(jobId);
      const coverProps = { question: topic.question, keyWord, style, pipPose };
      const cover = await runStage(
        ctx,
        'cover',
        CoverArtifactSchema,
        async () => {
          const c = await renderCover({ jobDir, serveUrl: await sharedServeUrl(), props: coverProps, gl: resolveGl(config.render.gl), logger: log });
          return { value: c, meta: { meta: { bytes: c.bytes, keyWord, pipPose } } };
        },
        {
          inputSha: sha256Json({ question: topic.question, keyWord, style, pipPose }),
          isValid: async (c) => (await exists(c.coverPath)) && (await sha256File(c.coverPath)) === c.coverSha256,
        },
      );
      coverPath = cover.coverPath;
    } catch (e) {
      const error = (e as Error).message;
      log.warn({ stage: 'cover', error }, 'cover render failed; continuing without a thumbnail');
      await notifier.alert({ level: 'warn', stage: 'cover', jobId, message: `cover render failed (${error.slice(0, 300)}); continuing without a thumbnail` });
    }
    crashCheck('cover');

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
    // 'mix' writes video.mp4 (inputSha unchanged from Phase 2, so existing jobs resume without a re-mix);
    // the D-17 retry 'mix.r2' writes video.r2.mp4 and folds its settings into the inputSha.
    type RenderArtifact = z.infer<typeof RenderArtifactSchema>;
    const mixAs = (stage: string, voice: RenderArtifact, retry: { limiterOffsetDb: number; outFile: string } | null) => {
      const baseSha = mixInputSha({ videoSha: voice.videoSha256, mix: config.audio.mix, musicProvider: config.music.provider, track });
      return runStage(
        ctx,
        stage,
        MixArtifactSchema,
        async () => {
          const m = await mixVideo(deps, {
            jobDir,
            jobId,
            voiceVideoPath: voice.videoPath,
            narrationPath: props.audioFile === null ? null : path.join(jobDir, 'public', props.audioFile),
            track,
            logger: log,
            limiterOffsetDb: retry?.limiterOffsetDb ?? 0,
            outFile: retry?.outFile ?? MIXED_VIDEO_FILE,
          });
          return {
            value: m,
            meta: { meta: { trackId: m.trackId, gainDb: m.gainDb, voiceLufs: m.voiceLufs, integratedLufs: m.integratedLufs, truePeakDb: m.truePeakDb, passes: m.passes } },
          };
        },
        {
          inputSha: retry === null ? baseSha : sha256Json({ base: baseSha, retry }),
          isValid: async (m) => (await exists(m.videoPath)) && (await sha256File(m.videoPath)) === m.videoSha256,
        },
      );
    };
    postRenderStage = 'mix';
    const mixed = await mixAs('mix', rendered, null);
    lastVideoPath = mixed.videoPath;
    crashCheck('mix');

    // VID-06 / D-17 / D-18: the QA gate. A failed attempt is never cached as a pass (T-03-07).
    const narration = scriptToNarration(script);
    const qaAs = (stage: string, video: MixArtifact, voice: RenderArtifact) =>
      runStage(
        ctx,
        stage,
        QaArtifactSchema,
        async () => {
          let q = await runQa(deps, {
            jobDir,
            videoPath: video.videoPath,
            voiceVideoPath: voice.videoPath,
            captions: props.captions,
            narration,
            // WR-10: the same paging and hidden window the composition draws with.
            paging: props.captionPaging,
            hiddenUntilMs: props.hiddenUntilMs,
            logger: log,
          });
          if (opts.qaTestHook) q = QaArtifactSchema.parse(opts.qaTestHook(stage, q));
          return { value: q, meta: { meta: { passed: q.passed, failed: q.checks.filter((c) => !c.passed).map((c) => c.id), qaMs: q.qaMs } } };
        },
        // IN-08: a pass cached under older QA logic is re-checked.
        { inputSha: sha256Json({ video: video.videoSha256, qa: config.qa, logic: QA_LOGIC_VERSION }), isValid: async (q) => q.passed },
      );

    let finalVideo = mixed;
    let finalVoice = rendered;
    postRenderStage = 'qa';
    let qa = await qaAs('qa', mixed, rendered);
    crashCheck('qa');
    let retryNote = 'no retry';
    if (!qa.passed) {
      // D-17: one free retry (never a paid call). Duration / dead air block immediately.
      const kind = classifyQaFailures(qa.checks);
      log.warn({ stage: 'qa', kind, failed: qa.checks.filter((c) => !c.passed).map((c) => c.id) }, 'QA failed on the first attempt');
      if (kind === 'audio' || kind === 'video') {
        if (kind === 'video') {
          postRenderStage = 'render.r2';
          finalVoice = await renderAs('render.r2', RETRY_VOICE_VIDEO_FILE);
          crashCheck('render.r2');
        }
        postRenderStage = 'mix.r2';
        finalVideo = await mixAs('mix.r2', finalVoice, {
          limiterOffsetDb: kind === 'audio' ? QA_AUDIO_RETRY_LIMITER_OFFSET_DB : 0,
          outFile: RETRY_MIXED_VIDEO_FILE,
        });
        crashCheck('mix.r2');
        lastVideoPath = finalVideo.videoPath;
        postRenderStage = 'qa.r2';
        qa = await qaAs('qa.r2', finalVideo, finalVoice);
        crashCheck('qa.r2');
        retryNote = kind === 'audio' ? 'after a re-mix' : 'after a re-render and re-mix';
      } else {
        retryNote = 'no retry (needs a new voice take)';
      }
    }

    if (!qa.passed) {
      postRenderStage = 'qa_failed';
      // D-17: never upload. Keep the job dir; hand the topic back once, park it at the cap.
      const failedIds = qa.checks.filter((c) => !c.passed).map((c) => c.id);
      await repo.jobs.setStatus(jobId, 'qa_failed', `qa: ${failedIds.join(', ')} failed ${retryNote}`.slice(0, 1000));
      const failures = await repo.jobs.countByTopicAndStatus(topic.id, 'qa_failed');
      const cap = config.qa.maxQaFailuresPerTopic;
      let topicNote: string;
      if (failures >= cap) {
        await repo.topics.markRejected(topic.id, 'qa_parked');
        topicNote = `topic ${topic.id} parked after ${failures} QA failures`;
      } else {
        // Assumption (RESEARCH Open Question 3, owner confirms in 03-10): hand the topic back like tts_failed.
        await repo.topics.markNew(topic.id);
        topicNote = `topic ${topic.id} handed back (${failures}/${cap} QA failures)`;
      }
      log.error({ stage: 'qa', failed: failedIds, grabsDir: qa.grabsDir, failures, cap }, 'QA blocked the upload');
      await notifier.alert({
        level: 'error',
        stage: 'qa',
        jobId,
        message: `QA blocked the upload: ${failedIds.join(', ')} failed ${retryNote} [${describeQaFailures(qa)}]; grabs in ${qa.grabsDir ?? 'n/a'}; ${topicNote}`.slice(0, 2000),
      });
      return { outcome: 'qa_failed', jobId, videoPath: finalVideo.videoPath, timings, uploads: [] };
    }

    // The passing attempt's video is the one uploaded.
    // D-16 / OPS-05: on GitHub Actions the publish workflow keeps the final video as artifact
    // video-<jobId> for 14 days; record where it lives so the upload retry (04-08) can find it.
    // GITHUB_RUN_ID is set by Actions itself (not an owner setting, so not in .env.example).
    const { GITHUB_RUN_ID: ghaRunId } = deps.env;
    if (ghaRunId) await repo.jobs.setArtifact(jobId, ghaRunId, `video-${jobId}`);
    postRenderStage = 'metadata';
    // D-11: credit every clip this video shows (rows for beats no longer in props.clips are left out).
    const footage = (await repo.stockClips.listForJob(jobId)).filter((row) => row.beatId in props.clips);
    const metadata = buildMetadata(script, topic, finalVideo, footage);

    // D-19 / OPS-06: the durable per-video record (topic, variation, voice, fact-check, cost, metadata, video
    // sha256, artifact run id), written BEFORE the upload so the 04-08 retry can publish from it. T-04-07-02:
    // a failed write is a warning only and never blocks the publish.
    try {
      const pricing = config.llm.provider === 'anthropic' ? config.llm.pricing : {};
      const row = buildVideoLogRow({
        jobId,
        topic,
        variation: await repo.variations.get(jobId),
        tts: { provider: loop.tts.provider, voice: loop.tts.voice },
        stageRows: await repo.stages.listForJob(jobId),
        pricing,
        factCheck: loop.factCheckStats,
        durationMs: speed.durationMs,
        metadata,
        // The uploaded file: the mix.r2 artifact's video when the QA retry produced the final video, else mix's.
        videoSha256: finalVideo.videoSha256,
        artifactRunId: ghaRunId ?? null,
        now: new Date(),
      });
      await repo.videoLog.upsert(row);
      log.info({ stage: 'metadata', costUsd: row.costUsd, factcheck: `${row.factcheckPassing}/${row.factcheckClaims}` }, 'video log recorded');
    } catch (e) {
      log.warn({ stage: 'metadata', error: e instanceof Error ? e.message : String(e) }, 'video log write failed; publishing anyway');
    }
    await opts.beforeUpload?.();

    postRenderStage = 'upload';
    // PUB-07 / D-20: one line with every platform switch, then one line per disabled platform (never blocking).
    log.info(
      { stage: 'upload', platforms: Object.fromEntries(PLATFORM_ORDER.map((p) => [p, isPlatformEnabled(config, p) ? 'enabled' : 'disabled'])) },
      'publishing platforms',
    );
    for (const p of PLATFORM_ORDER) {
      if (!isPlatformEnabled(config, p)) log.info({ stage: 'upload', platform: p, skipped: 'disabled' }, `${p} disabled; skipped`);
    }
    const primary = primaryPlatform(config);
    let upload;
    try {
      // The primary platform's row settles the job exactly as before (only YouTube can be enabled until Phase 6).
      upload = await uploadStage(deps, job, finalVideo, metadata, {
        dryRun: opts.dryRun ?? false,
        logger: log,
        coverPath,
        platform: primary,
        publishAt: opts.publishAt ?? null,
      });
    } catch (e) {
      if (e instanceof UploadInterruptedError) {
        // D-03 / WR-14: the outcome may be live. Burn the topic; the next run reconciles with YouTube first (D-01).
        await repo.topics.markUsed(topic.id);
        await repo.jobs.setStatus(jobId, 'upload_pending', `upload outcome unknown: ${e.message}`.slice(0, 1000));
        log.warn({ stage: 'upload', error: e.message }, 'upload outcome unknown; job upload_pending');
        await notifier.alert({
          level: 'warn',
          stage: 'upload',
          jobId,
          message: `YouTube upload for job ${jobId} outcome unknown; the next run reconciles with YouTube first (D-01): ${e.message}`.slice(0, 2000),
        });
        return { outcome: 'upload_pending', jobId, videoPath: finalVideo.videoPath, timings, uploads: e.upload ? [toUploadSummary(e.upload)] : [] };
      }
      if (e instanceof UploadNeedsAttentionError) {
        // D-01 / D-05: the owner was alerted by uploadStage; nothing was re-posted.
        await repo.topics.markUsed(topic.id);
        await repo.jobs.setStatus(jobId, 'needs_attention', e.message.slice(0, 1000));
        log.error({ stage: 'upload', error: e.message }, 'upload needs attention');
        return { outcome: 'needs_attention', jobId, videoPath: finalVideo.videoPath, timings, uploads: [toUploadSummary(e.upload)] };
      }
      if (!(e instanceof UploadFailedError)) throw e;
      // A definitive refusal (D-03) keeps burning the topic (retry from the artifact is plan 04-08).
      await repo.topics.markUsed(topic.id);
      await repo.jobs.setStatus(jobId, 'failed', `upload failed: ${e.message}`.slice(0, 1000));
      log.error({ stage: 'upload', error: e.message }, 'upload failed');
      await notifier.alert({ level: 'error', stage: 'upload', jobId, message: `YouTube upload failed: ${e.message}` });
      return { outcome: 'failed', jobId, videoPath: finalVideo.videoPath, timings, uploads: [toUploadSummary(e.upload)] };
    }

    // Secondary platforms (none until Phase 6): attempted after the primary, never change the job's settlement.
    for (const p of enabledPlatforms(config)) {
      if (p === primary) continue;
      try {
        await uploadStage(deps, job, finalVideo, metadata, {
          dryRun: opts.dryRun ?? false,
          logger: log,
          coverPath,
          platform: p,
          publishAt: opts.publishAt ?? null,
        });
      } catch (e) {
        log.error({ stage: 'upload', platform: p, error: e instanceof Error ? e.message : String(e) }, 'secondary platform upload did not complete');
      }
    }

    postRenderStage = 'settle';
    // WR-03: a dry run or kill-switch block hands the topic back so the seed is not consumed.
    // CR-02 / D-01: an interrupted publish may be live, so its topic is burned, never handed back.
    if (upload.status === 'skipped_dry_run' || upload.status === 'blocked_kill_switch') await repo.topics.markNew(topic.id);
    else await repo.topics.markUsed(topic.id);

    const status = JOB_STATUS_FOR_UPLOAD[upload.status] ?? 'failed';
    await repo.jobs.setStatus(
      jobId,
      status,
      status === 'failed'
        ? `unexpected upload status ${upload.status}`
        : status === 'upload_pending'
          ? `upload outcome unknown; reconciled with YouTube on the next run (D-01): ${upload.lastError ?? 'interrupted'}`.slice(0, 1000)
          : null,
    );
    return {
      outcome: status,
      jobId,
      videoPath: finalVideo.videoPath,
      timings,
      uploads: [toUploadSummary(upload)],
    };
  } catch (e) {
    if (e instanceof SimulatedCrash) throw e;
    return settleAfterThrow(deps, { jobId, topicId: topic.id, stage: postRenderStage, error: e, log, videoPath: lastVideoPath, timings });
  }
}

/**
 * CR-03 / T-03-16-03: settle a non-SimulatedCrash error thrown after render, decided by the upload row:
 * posted → published (never re-posted); uploading/interrupted → upload_pending (D-01), topic burned; otherwise
 * failed + topic handed back or parked. Message strings only, truncated (T-01-09). If this itself throws
 * (DB down) the job stays 'rendered' and the MAX_AUTO_RESUMES cap bounds the retries.
 */
async function settleAfterThrow(
  deps: Deps,
  x: {
    jobId: string;
    topicId: string;
    stage: string;
    error: unknown;
    log: Logger;
    videoPath: string | null;
    timings: { bundleMs: number; renderMs: number };
  },
): Promise<RunSummary> {
  const { repo, notifier } = deps;
  const { jobId, topicId, stage, log, videoPath, timings } = x;
  const message = `post-render error in ${stage}: ${x.error instanceof Error ? x.error.message : String(x.error)}`.slice(0, 1000);
  const row = await repo.uploads.get(jobId, 'youtube');
  if (row?.status === 'posted') {
    await repo.jobs.setStatus(jobId, 'published', null);
    await repo.topics.markUsed(topicId);
    log.error({ stage, error: message }, 'video published but settlement threw; job marked published');
    await notifier.alert({
      level: 'warn',
      stage: 'upload',
      jobId,
      message: `Video for job ${jobId} IS published (${row.url ?? row.remoteId ?? 'no url'}) but settlement threw: ${message}`.slice(0, 2000),
    });
    return { outcome: 'published', jobId, videoPath, timings, uploads: [toUploadSummary(row)] };
  }
  if (row?.status === 'uploading' || row?.status === 'interrupted') {
    // attemptStartedAt is kept: the D-04 timing runs from the real attempt.
    const interrupted = await repo.uploads.set(jobId, 'youtube', {
      status: 'interrupted',
      lastError: 'interrupted mid-publish (outcome unknown); reconciled first on the next run',
    });
    await repo.jobs.setStatus(jobId, 'upload_pending', message);
    await repo.topics.markUsed(topicId);
    log.error({ stage, error: message }, 'error during publish; outcome unknown, job upload_pending');
    await notifier.alert({
      level: 'error',
      stage: 'upload',
      jobId,
      message: (
        `${message}. The YouTube publish for job ${jobId} may be live (outcome unknown); it was NOT re-posted. ` +
        'The next run reconciles it with YouTube first (D-01).'
      ).slice(0, 2000),
    });
    return { outcome: 'upload_pending', jobId, videoPath, timings, uploads: [toUploadSummary(interrupted)] };
  }
  await repo.jobs.setStatus(jobId, 'failed', message);
  const topicNote = await settleTopicAfterFailure(deps, topicId, jobId);
  log.error({ stage, error: message }, 'post-render error; job failed');
  await notifier.alert({ level: 'error', stage, jobId, message: `${message}; ${topicNote}; the next run starts a fresh job`.slice(0, 2000) });
  return { outcome: 'failed', jobId, videoPath, timings, uploads: row ? [toUploadSummary(row)] : [] };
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
  // D-01: outcome unknown; the next run reconciles with the platform first.
  interrupted: 'upload_pending',
};
