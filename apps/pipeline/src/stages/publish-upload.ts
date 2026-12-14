import type { Notifier, RunOutcome, UploadSummary } from '@eli5/core';
import type { Deps } from '../container.js';
import type { Repo } from '../db/repo.js';
import type { JobStatus, UploadRow, UploadStatus } from '../db/schema.js';
import type { Logger } from '../logger.js';
import { sha256File } from '../orchestrator/checkpoint.js';
import { isDryRun, isKillSwitchOn, primaryPlatform } from '../orchestrator/switches.js';
import { UploadFailedError, UploadInterruptedError, UploadNeedsAttentionError, toUploadSummary, uploadStage } from './upload.js';

/**
 * D-16 / OPS-05 / PUB-05 (04-08): publish an already-rendered video from its file and the DB alone (no job dir,
 * no re-render). Shared by `pnpm eli5 upload retry` and the scheduled pending pass (ops/publish-run.ts). Every
 * path goes through uploadStage, so the never-double-post rules (D-01..D-05) are the same as a normal run.
 */

/** Refused before any API call and before any state change (wrong job status, no video_log row, sha mismatch). */
export class UploadRetryRefusedError extends Error {
  override name = 'UploadRetryRefusedError';
}

/** Job statuses `upload retry` and the pending pass may pick up. */
export const RETRYABLE_JOB_STATUSES: readonly JobStatus[] = ['upload_pending', 'failed', 'needs_attention'];

/** How a primary upload row settles its job (moved from run.ts so a run and a retry settle identically). */
export const JOB_STATUS_FOR_UPLOAD: Partial<Record<UploadStatus, Exclude<JobStatus, 'running' | 'rendered'>>> = {
  posted: 'published',
  skipped_dry_run: 'dry_run_complete',
  blocked_kill_switch: 'blocked_kill_switch',
  // D-01: outcome unknown; the next run reconciles with the platform first.
  interrupted: 'upload_pending',
};

export type SettleInput =
  | { jobId: string; topicId: string | null; upload: UploadRow; log: Logger }
  | { jobId: string; topicId: string | null; error: unknown; log: Logger };

export interface Settled {
  outcome: RunOutcome;
  uploads: UploadSummary[];
}

/**
 * Settle a job by its primary upload: the upload row it returned, or the Upload*Error it threw. Burns the topic
 * whenever the video may be live or was attempted (D-01/D-03); a dry run or kill-switch block hands it back
 * (WR-03). Any other error is rethrown for the caller's own post-render settlement.
 */
export async function settleUpload(deps: Pick<Deps, 'repo' | 'notifier'>, x: SettleInput): Promise<Settled> {
  const { repo, notifier } = deps;
  const { jobId, topicId, log } = x;
  const markUsed = async (): Promise<void> => {
    if (topicId) await repo.topics.markUsed(topicId);
  };

  if ('error' in x) {
    const e = x.error;
    if (e instanceof UploadInterruptedError) {
      // D-03 / WR-14: the outcome may be live. Burn the topic; the next run reconciles with YouTube first (D-01).
      await markUsed();
      await repo.jobs.setStatus(jobId, 'upload_pending', `upload outcome unknown: ${e.message}`.slice(0, 1000));
      log.warn({ stage: 'upload', error: e.message }, 'upload outcome unknown; job upload_pending');
      await notifier.alert({
        level: 'warn',
        stage: 'upload',
        jobId,
        message: `YouTube upload for job ${jobId} outcome unknown; the next run reconciles with YouTube first (D-01): ${e.message}`.slice(0, 2000),
      });
      return { outcome: 'upload_pending', uploads: e.upload ? [toUploadSummary(e.upload)] : [] };
    }
    if (e instanceof UploadNeedsAttentionError) {
      // D-01 / D-05: the owner was alerted by uploadStage; nothing was re-posted.
      await markUsed();
      await repo.jobs.setStatus(jobId, 'needs_attention', e.message.slice(0, 1000));
      log.error({ stage: 'upload', error: e.message }, 'upload needs attention');
      return { outcome: 'needs_attention', uploads: [toUploadSummary(e.upload)] };
    }
    if (!(e instanceof UploadFailedError)) throw e;
    // A definitive refusal (D-03) keeps burning the topic; the video is retried from its artifact (04-08).
    await markUsed();
    await repo.jobs.setStatus(jobId, 'failed', `upload failed: ${e.message}`.slice(0, 1000));
    log.error({ stage: 'upload', error: e.message }, 'upload failed');
    await notifier.alert({ level: 'error', stage: 'upload', jobId, message: `YouTube upload failed: ${e.message}` });
    return { outcome: 'failed', uploads: [toUploadSummary(e.upload)] };
  }

  const upload = x.upload;
  // WR-03: a dry run or kill-switch block hands the topic back so the seed is not consumed.
  // CR-02 / D-01: an interrupted publish may be live, so its topic is burned, never handed back.
  if (upload.status === 'skipped_dry_run' || upload.status === 'blocked_kill_switch') {
    if (topicId) await repo.topics.markNew(topicId);
  } else await markUsed();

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
  return { outcome: status, uploads: [toUploadSummary(upload)] };
}

export type PublishVia = 'found' | 'uploaded' | 'deferred' | 'blocked' | 'failed';

export interface PublishUploadResult {
  outcome: RunOutcome;
  jobId: string;
  via: PublishVia;
  upload: UploadSummary | null;
}

export interface PublishUploadOptions {
  jobId: string;
  /** The rendered MP4 (verified against video_log.videoSha256), or null when the artifact is unavailable. */
  videoPath: string | null;
  coverPath: string | null;
  /** D-08: go-live time for a public upload (the slot it fills), else null. */
  publishAt?: string | null;
  now?: () => Date;
  logger: Logger;
}

/**
 * D-16: load the job (only upload_pending / failed / needs_attention) and its video_log row, verify the file's
 * sha256 (T-04-08-01), then run the same check-first uploadStage with the logged title/description/tags and
 * settle exactly like a run. Refusals throw UploadRetryRefusedError and change nothing.
 */
export async function publishUpload(deps: Deps, opts: PublishUploadOptions): Promise<PublishUploadResult> {
  const { repo, config } = deps;
  const { jobId, videoPath, coverPath, logger } = opts;
  const log = logger.child({ jobId });

  const job = await repo.jobs.get(jobId);
  if (!job) throw new UploadRetryRefusedError(`no job with id ${jobId}`);
  if (!RETRYABLE_JOB_STATUSES.includes(job.status)) {
    throw new UploadRetryRefusedError(`job ${jobId} is ${job.status}; only ${RETRYABLE_JOB_STATUSES.join(', ')} jobs can be retried`);
  }
  const logRow = await repo.videoLog.get(jobId);
  if (!logRow) throw new UploadRetryRefusedError(`job ${jobId} has no video_log row (title, description and video sha256 are unknown)`);
  if (!logRow.title) throw new UploadRetryRefusedError(`job ${jobId} video_log row has no title`);
  if (videoPath !== null) {
    if (!logRow.videoSha256) throw new UploadRetryRefusedError(`job ${jobId} video_log row has no videoSha256 to verify the video against`);
    const actual = await sha256File(videoPath);
    if (actual !== logRow.videoSha256) {
      throw new UploadRetryRefusedError(`video sha256 ${actual.slice(0, 12)}... does not match the logged ${logRow.videoSha256.slice(0, 12)}... for job ${jobId}`);
    }
  }
  let tags: string[] = [];
  try {
    const parsed: unknown = JSON.parse(logRow.tagsJson ?? '[]');
    if (Array.isArray(parsed)) tags = parsed.filter((t): t is string => typeof t === 'string');
  } catch {
    tags = [];
  }
  const metadata = { title: logRow.title, description: logRow.description ?? '', tags };

  const platform = primaryPlatform(config);
  const prior = await repo.uploads.get(jobId, platform);
  const reconcilable = prior?.status === 'uploading' || prior?.status === 'interrupted';
  const posted = prior?.status === 'posted';

  // A dry run or the kill switch would overwrite a pending row with skipped/blocked and hand the burned topic
  // back. For a retry that would lose the rendered video, so nothing is changed; only the read-only reconcile
  // (which keeps the row interrupted under both switches) may still run.
  if (!reconcilable && !posted) {
    const dry = isDryRun(config, deps.env, false);
    if (dry || isKillSwitchOn(config, deps.env)) {
      log.warn({ stage: 'upload', dryRun: dry }, 'retry blocked by the dry run or the kill switch; job left as it is');
      return { outcome: dry ? 'dry_run_complete' : 'blocked_kill_switch', jobId, via: 'blocked', upload: prior ? toUploadSummary(prior) : null };
    }
  }

  // Concurrent pickers (the pending pass, another retry) skip a running job; the lease guards the rest.
  await repo.jobs.setStatus(jobId, 'running', null);
  log.info({ stage: 'upload', priorUpload: prior?.status ?? null, videoAvailable: videoPath !== null }, 'publishing a rendered video (D-16)');

  let settled: Settled;
  try {
    let upload: UploadRow | null = null;
    let thrown: unknown = null;
    try {
      upload = await uploadStage(deps, { id: jobId }, { videoPath: videoPath ?? '' }, metadata, {
        logger: log,
        coverPath,
        platform,
        publishAt: opts.publishAt ?? null,
        videoAvailable: videoPath !== null,
        ...(opts.now ? { now: opts.now } : {}),
      });
    } catch (e) {
      thrown = e;
    }
    settled = upload
      ? await settleUpload(deps, { jobId, topicId: job.topicId, upload, log })
      : await settleUpload(deps, { jobId, topicId: job.topicId, error: thrown, log });
  } catch (e) {
    // Not an upload outcome (DB down, a bug): put the job back so it stays retryable, then rethrow.
    await repo.jobs.setStatus(jobId, job.status, job.error).catch(() => undefined);
    throw e;
  }

  const after = await repo.uploads.get(jobId, platform);
  let via: PublishVia;
  if (settled.outcome === 'published') {
    via = reconcilable && after?.attempts === prior?.attempts ? 'found' : posted ? 'found' : 'uploaded';
  } else if (settled.outcome === 'upload_pending') via = 'deferred';
  else if (settled.outcome === 'blocked_kill_switch' || settled.outcome === 'dry_run_complete') via = 'blocked';
  else via = 'failed';
  log.info({ stage: 'upload', outcome: settled.outcome, via }, 'rendered video publish finished');
  return { outcome: settled.outcome, jobId, via, upload: settled.uploads[0] ?? null };
}

/** One pending upload the scheduled run (and the publish workflow's download step) works on. */
export interface PendingUpload {
  jobId: string;
  status: JobStatus;
  artifactRunId: string | null;
  artifactName: string | null;
}

/**
 * D-16: the jobs a scheduled run finishes before rendering anything new: upload_pending jobs and jobs whose
 * upload was definitively rejected below the attempts cap, from the last reconcile.lookbackHours. Older
 * upload_pending jobs are moved to needs_attention with one alert each (they are never picked again).
 */
export async function collectPendingUploads(
  x: { repo: Repo; config: Deps['config']; notifier: Notifier; logger: Logger },
  now: Date,
): Promise<PendingUpload[]> {
  const cfg = x.config.reconcile;
  const since = new Date(now.getTime() - cfg.lookbackHours * 3_600_000).toISOString();
  for (const stale of await x.repo.jobs.listStalePending(since)) {
    const message = `upload still pending after ${cfg.lookbackHours} h; no longer retried automatically`;
    await x.repo.jobs.setStatus(stale.id, 'needs_attention', message);
    x.logger.error({ jobId: stale.id }, 'stale pending upload moved to needs_attention');
    await x.notifier.alert({
      level: 'error',
      stage: 'upload',
      jobId: stale.id,
      message: (
        `Job ${stale.id}: ${message}. Check the channel, then publish it with ` +
        `\`gh workflow run retry-upload.yml -f job_id=${stale.id}\` (artifact kept 14 days) or \`pnpm eli5 job abandon ${stale.id}\`.`
      ).slice(0, 2000),
    });
  }
  const rows = await x.repo.jobs.listPendingUploads(since, 1 + cfg.maxAutoReuploads);
  return rows.map((r) => ({ jobId: r.id, status: r.status, artifactRunId: r.artifactRunId, artifactName: r.artifactName }));
}
