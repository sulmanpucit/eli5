import { access } from 'node:fs/promises';
import type { PublishMetadata, Publisher, ThumbnailResult, UploadSummary } from '@eli5/core';
import type { Deps } from '../container.js';
import type { JobRow, UploadRow } from '../db/schema.js';
import type { Logger } from '../logger.js';
import { isDryRun, isKillSwitchOn } from '../orchestrator/switches.js';

const PLATFORM = 'youtube';

export interface UploadVideo {
  videoPath: string;
}

export interface UploadStageOptions {
  /** CLI --dry-run. */
  dryRun?: boolean;
  logger: Logger;
  /** VID-05: <jobDir>/cover.jpg from the cover stage; null/absent or a missing file skips the thumbnail. */
  coverPath?: string | null;
}

/** Thrown after the uploads row was marked 'failed'. The message is the publisher's error message only. */
export class UploadFailedError extends Error {
  override name = 'UploadFailedError';
  constructor(
    message: string,
    readonly upload: UploadRow,
  ) {
    super(message);
  }
}

export function toUploadSummary(row: UploadRow): UploadSummary {
  return {
    platform: row.platform,
    status: row.status,
    remoteId: row.remoteId,
    url: row.url,
    privacyReported: row.privacyReported,
  };
}

/**
 * VID-05 / D-19 / T-03-25: set the cover as the thumbnail of a posted video and record the outcome on the
 * upload row. Runs after 'posted' is persisted, in its own try/catch: nothing here can change the upload.
 */
async function attachThumbnail(
  deps: Deps,
  publisher: Publisher,
  jobId: string,
  remoteId: string,
  coverPath: string | null | undefined,
  log: Logger,
): Promise<ThumbnailResult | null> {
  if (!coverPath || !publisher.setThumbnail) return null;
  const present = await access(coverPath).then(
    () => true,
    () => false,
  );
  if (!present) {
    log.warn({ stage: 'upload', coverPath }, 'no cover file; thumbnail skipped');
    return null;
  }
  let status: ThumbnailResult;
  try {
    status = await publisher.setThumbnail(remoteId, coverPath);
  } catch (e) {
    status = 'failed';
    log.warn({ stage: 'upload', remoteId, error: e instanceof Error ? e.message : String(e) }, 'setThumbnail threw; recorded as failed');
  }
  try {
    await deps.repo.uploads.setThumbnail(jobId, PLATFORM, status);
  } catch (e) {
    log.warn({ stage: 'upload', remoteId, thumbnail: status, error: e instanceof Error ? e.message : String(e) }, 'could not record the thumbnail status');
    return null;
  }
  if (status === 'set') log.info({ stage: 'upload', remoteId, thumbnail: status }, 'thumbnail set');
  else log.warn({ stage: 'upload', remoteId, thumbnail: status }, `thumbnail not set (${status})`);
  return status;
}

/** Privacy the config asks for. Plan 05 adds publisher.youtube.privacy; the fake has none. */
function requestedPrivacy(deps: Deps): string | null {
  const yt = deps.config.publisher.youtube as { privacy?: unknown };
  return typeof yt.privacy === 'string' ? yt.privacy : null;
}

/**
 * FND-06 publish gate. The uploads row is the state machine (not a runStage checkpoint):
 * posted → never re-post; uploading/interrupted (CR-02) → never re-post, 'interrupted' + alert;
 * dry-run → skipped_dry_run; kill switch → blocked_kill_switch;
 * otherwise 'uploading' is persisted BEFORE publish and 'posted' + remoteId IMMEDIATELY after (T-01-08).
 * The kill switch is re-read at call time, before 'uploading' and again right before publish.
 */
export async function uploadStage(
  deps: Deps,
  job: Pick<JobRow, 'id'>,
  video: UploadVideo,
  metadata: PublishMetadata,
  opts: UploadStageOptions,
): Promise<UploadRow> {
  const { repo, config, notifier } = deps;
  const log = opts.logger;
  const publisher = deps.publishers.youtube;

  // (a) Never re-post.
  const existing = await repo.uploads.get(job.id, PLATFORM);
  if (existing?.status === 'posted') {
    log.info({ stage: 'upload', remoteId: existing.remoteId }, 'already posted, not re-publishing');
    // A run killed between 'posted' and the thumbnail call tries the thumbnail once more on resume.
    if (existing.thumbnail === null && existing.remoteId && !isKillSwitchOn(config, deps.env)) {
      const thumbnail = await attachThumbnail(deps, publisher, job.id, existing.remoteId, opts.coverPath, log);
      if (thumbnail !== null) return { ...existing, thumbnail };
    }
    return existing;
  }

  // (a2) Outcome unknown (CR-02): a run killed between 'uploading' and 'posted' may or may not have published.
  // Never re-post it, on any path (resume, --job, dry run, kill switch): mark 'interrupted' and alert the owner.
  if (existing?.status === 'uploading' || existing?.status === 'interrupted') {
    log.error({ stage: 'upload', attempts: existing.attempts }, 'previous publish was interrupted; outcome unknown, not re-posting');
    // T-01-09: message strings only (job id, title, fixed guidance), never request/response objects.
    await notifier.alert({
      level: 'error',
      stage: 'upload',
      jobId: job.id,
      message:
        `Previous YouTube upload for job ${job.id} was interrupted mid-publish; the outcome is unknown and it was NOT re-posted. ` +
        `Title: "${metadata.title.slice(0, 100)}". ` +
        `Check the channel; if the video is missing, clear the job with \`pnpm eli5 job abandon ${job.id}\` and the next run makes a new video.`,
    });
    return repo.uploads.set(job.id, PLATFORM, {
      status: 'interrupted',
      lastError: 'interrupted mid-publish (outcome unknown); not re-posted',
    });
  }

  // (b) Dry-run.
  if (isDryRun(config, deps.env, opts.dryRun ?? false)) {
    log.info({ stage: 'upload' }, 'dry-run: skipping publish');
    return repo.uploads.set(job.id, PLATFORM, { status: 'skipped_dry_run' });
  }

  const block = async (): Promise<UploadRow> => {
    const row = await repo.uploads.set(job.id, PLATFORM, { status: 'blocked_kill_switch' });
    log.warn({ stage: 'upload' }, 'kill switch is on: publish blocked');
    await notifier.alert({ level: 'warn', stage: 'upload', jobId: job.id, message: 'Kill switch on: upload blocked.' });
    return row;
  };

  // (c) Kill switch.
  if (isKillSwitchOn(config, deps.env)) return block();

  // (d) Persist intent before the call.
  await repo.uploads.set(job.id, PLATFORM, {
    status: 'uploading',
    attempts: (existing?.attempts ?? 0) + 1,
    privacyRequested: requestedPrivacy(deps),
    lastError: null,
  });

  // (e) Last check immediately before the publisher call.
  if (isKillSwitchOn(config, deps.env)) return block();

  let posted: UploadRow;
  try {
    // (f)
    const res = await publisher.publish({ jobId: job.id, videoPath: video.videoPath, metadata });
    // (g) Immediately record the remote id.
    const row = await repo.uploads.set(job.id, PLATFORM, {
      status: 'posted',
      remoteId: res.remoteId,
      url: res.url,
      privacyRequested: res.privacyRequested,
      privacyReported: res.privacyReported,
      madeForKidsReported: res.madeForKidsReported,
    });
    log.info({ stage: 'upload', remoteId: res.remoteId, sent: res.sent, privacyReported: res.privacyReported }, 'published');
    posted = row;
  } catch (e) {
    // (h) Message only: never persist request/response objects (T-01-09).
    const message = e instanceof Error ? e.message : String(e);
    const row = await repo.uploads.set(job.id, PLATFORM, { status: 'failed', lastError: message.slice(0, 1000) });
    throw new UploadFailedError(message, row);
  }

  // (i) VID-05: the cover as the thumbnail, outside the publish try so it can never mark the upload failed.
  const thumbnail = await attachThumbnail(deps, publisher, job.id, posted.remoteId ?? '', opts.coverPath, log);
  return thumbnail === null ? posted : { ...posted, thumbnail };
}
