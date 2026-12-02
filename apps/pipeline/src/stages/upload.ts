import type { PublishMetadata, UploadSummary } from '@eli5/core';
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

/** Privacy the config asks for. Plan 05 adds publisher.youtube.privacy; the fake has none. */
function requestedPrivacy(deps: Deps): string | null {
  const yt = deps.config.publisher.youtube as { privacy?: unknown };
  return typeof yt.privacy === 'string' ? yt.privacy : null;
}

/**
 * FND-06 publish gate. The uploads row is the state machine (not a runStage checkpoint):
 * posted → never re-post; dry-run → skipped_dry_run; kill switch → blocked_kill_switch;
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
    return existing;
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
    return row;
  } catch (e) {
    // (h) Message only: never persist request/response objects (T-01-09).
    const message = e instanceof Error ? e.message : String(e);
    const row = await repo.uploads.set(job.id, PLATFORM, { status: 'failed', lastError: message.slice(0, 1000) });
    throw new UploadFailedError(message, row);
  }
}
