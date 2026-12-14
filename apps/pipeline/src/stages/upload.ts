import { access } from 'node:fs/promises';
import { PublishError, type PlatformId, type PublishMetadata, type PublishResult, type Publisher, type ThumbnailResult, type UploadSummary } from '@eli5/core';
import type { Deps } from '../container.js';
import type { JobRow, UploadRow } from '../db/schema.js';
import type { Logger } from '../logger.js';
import { decideReconcile, type ReconcileLookup } from '../ops/reconcile.js';
import { notifyPosted } from '../ops/video-log.js';
import { isDryRun, isKillSwitchOn } from '../orchestrator/switches.js';

export interface UploadVideo {
  videoPath: string;
}

export interface UploadStageOptions {
  /** CLI --dry-run. */
  dryRun?: boolean;
  logger: Logger;
  /** VID-05: <jobDir>/cover.jpg from the cover stage; null/absent or a missing file skips the thumbnail. */
  coverPath?: string | null;
  /** Injected clock for the D-04 reconcile timing (default: the system clock). */
  now?: () => Date;
  /** D-08: scheduled go-live time passed to the publisher (ISO). */
  publishAt?: string | null;
  /** PUB-07: the platform to publish to (default 'youtube'); its publisher must exist in deps.publishers. */
  platform?: PlatformId;
  /**
   * D-16 (04-08): false when the rendered video file is not available (the 14-day artifact expired or could not
   * be downloaded). The upload can still be reconciled (found -> posted), but any path that would call publish
   * ends needs_attention ('rendered video artifact missing'); a re-render is never automatic. Default true.
   */
  videoAvailable?: boolean;
}

/**
 * Thrown after the uploads row was marked 'failed': only for a definitive refusal (D-03: PublishError
 * 'rejected', ReauthRequiredError or a local pre-flight refusal). The message is the publisher's error message only.
 */
export class UploadFailedError extends Error {
  override name = 'UploadFailedError';
  constructor(
    message: string,
    readonly upload: UploadRow,
  ) {
    super(message);
  }
}

/**
 * D-03 / WR-14: the publish outcome is unknown (ambiguous publisher error, or the 'posted' DB write failed after
 * a successful publish). The row is left 'interrupted' (null when even that write failed); the job waits as
 * upload_pending and the next run reconciles with the platform first (D-01).
 */
export class UploadInterruptedError extends Error {
  override name = 'UploadInterruptedError';
  constructor(
    message: string,
    readonly upload: UploadRow | null,
  ) {
    super(message);
  }
}

/**
 * D-01 / D-05: reconcile could not settle the upload safely (lookup failed, re-upload cap reached, or
 * automatic re-upload disabled). The row stays 'interrupted' and the owner was alerted; nothing was re-posted.
 */
export class UploadNeedsAttentionError extends Error {
  override name = 'UploadNeedsAttentionError';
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
  platform: PlatformId,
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
    await deps.repo.uploads.setThumbnail(jobId, platform, status);
  } catch (e) {
    log.warn({ stage: 'upload', remoteId, thumbnail: status, error: e instanceof Error ? e.message : String(e) }, 'could not record the thumbnail status');
    return null;
  }
  if (status === 'set') log.info({ stage: 'upload', remoteId, thumbnail: status }, 'thumbnail set');
  else log.warn({ stage: 'upload', remoteId, thumbnail: status }, `thumbnail not set (${status})`);
  return status;
}

/**
 * D-21 / PUB-06: the AI-disclosure value the config asks for: publisher.youtube.containsSyntheticMedia on the
 * real YouTube provider (schema default true); null for the fake or another platform (no such field yet).
 */
function intendedAiDisclosure(deps: Deps, platform: PlatformId): boolean | null {
  if (platform !== 'youtube') return null;
  const yt = deps.config.publisher.youtube as { provider: string; containsSyntheticMedia?: unknown };
  if (yt.provider !== 'youtube') return null;
  return typeof yt.containsSyntheticMedia === 'boolean' ? yt.containsSyntheticMedia : null;
}

/** Privacy the config asks for. Plan 05 adds publisher.youtube.privacy; the fake has none. */
function requestedPrivacy(deps: Deps): string | null {
  const yt = deps.config.publisher.youtube as { privacy?: unknown };
  return typeof yt.privacy === 'string' ? yt.privacy : null;
}

const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * D-03: only a definitive refusal marks the row 'failed' (nothing can be live): PublishError 'rejected',
 * an OAuth re-authorization error, or the adapter's local pre-flight refusal. Everything else is unknown.
 */
function isDefinitiveRefusal(e: unknown): boolean {
  if (e instanceof PublishError) return e.kind === 'rejected';
  if (!(e instanceof Error)) return false;
  return e.name === 'ReauthRequiredError' || e.message.startsWith('refusing to upload');
}

/** D-01: look the job up on the platform. Read-only. A publisher without a lookup fails closed. */
async function lookUp(publisher: Publisher, jobId: string): Promise<ReconcileLookup> {
  if (!publisher.findExisting) return { error: 'publisher has no lookup' };
  try {
    const found = await publisher.findExisting(jobId);
    return found ? { found } : { missing: true };
  } catch (e) {
    return { error: errMessage(e).slice(0, 500) };
  }
}

/**
 * FND-06 / PUB-05 publish gate. The uploads row is the state machine (not a runStage checkpoint):
 * (a) posted → never re-post;
 * (a2) uploading/interrupted → D-01 reconcile FIRST (a read-only lookup, so it runs before the dry-run and
 *      kill-switch gates): found → posted; not yet clearly missing (D-04) → defer (row stays interrupted, job
 *      upload_pending); lookup failed / cap reached (D-05) / reconcile.autoReupload off → needs_attention + alert;
 *      clearly missing → one re-upload that still passes every gate below (a dry run or the kill switch keeps
 *      the row interrupted);
 * (b) dry-run → skipped_dry_run; (c) kill switch → blocked_kill_switch;
 * (d) 'uploading' + attempts+1 + attemptStartedAt persisted BEFORE publish (D-06, T-01-08);
 * (e) kill switch re-read; (f) publish, errors classified (D-03); (g) 'posted' written IMMEDIATELY after and
 * outside the publish try (WR-14); (h) success alert; (i) thumbnail.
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
  const platform: PlatformId = opts.platform ?? 'youtube';
  const publisher = deps.publishers[platform];
  if (!publisher) throw new Error(`no publisher for platform ${platform}; enable it in publishing.platforms (PUB-07)`);
  const now = opts.now ?? (() => new Date());
  const title = metadata.title.slice(0, 100);

  // (a) Never re-post.
  const existing = await repo.uploads.get(job.id, platform);
  if (existing?.status === 'posted') {
    log.info({ stage: 'upload', remoteId: existing.remoteId }, 'already posted, not re-publishing');
    // A run killed between 'posted' and the thumbnail call tries the thumbnail once more on resume.
    if (existing.thumbnail === null && existing.remoteId && !isKillSwitchOn(config, deps.env)) {
      const thumbnail = await attachThumbnail(deps, publisher, platform, job.id, existing.remoteId, opts.coverPath, log);
      if (thumbnail !== null) return { ...existing, thumbnail };
    }
    return existing;
  }

  // (a2) D-01: a previous attempt never recorded its result. Look it up on the platform before anything else.
  if (existing?.status === 'uploading' || existing?.status === 'interrupted') {
    const checkedAt = now();
    const checkedIso = checkedAt.toISOString();
    const lookup = await lookUp(publisher, job.id);
    const decision = decideReconcile({ row: existing, lookup, now: checkedAt, cfg: config.reconcile });

    if (decision.action === 'posted') {
      const { found } = decision;
      const row = await repo.uploads.set(job.id, platform, {
        status: 'posted',
        remoteId: found.remoteId,
        url: found.url,
        privacyReported: found.privacyReported,
        publishAt: found.publishAt,
        reconcileCheckedAt: checkedIso,
        lastError: null,
      });
      log.info({ stage: 'upload', remoteId: found.remoteId, attempts: existing.attempts }, 'interrupted upload found on the platform; recorded as posted');
      // D-14: the same short-form success message as a fresh publish (never throws).
      await notifyPosted({ repo, notifier, logger: log }, job.id, row, title);
      if (row.thumbnail === null && !isKillSwitchOn(config, deps.env)) {
        const thumbnail = await attachThumbnail(deps, publisher, platform, job.id, found.remoteId, opts.coverPath, log);
        if (thumbnail !== null) return { ...row, thumbnail };
      }
      return row;
    }

    if (decision.action === 'defer') {
      log.warn({ stage: 'upload', attempts: existing.attempts, reason: decision.reason }, 'interrupted upload not settled yet; reconcile deferred');
      return repo.uploads.set(job.id, platform, {
        status: 'interrupted',
        reconcileCheckedAt: checkedIso,
        reconcileFirstMissingAt: decision.firstMissingAt,
      });
    }

    if (decision.action === 'needs_attention') {
      log.error({ stage: 'upload', attempts: existing.attempts, reason: decision.reason }, 'interrupted upload needs the owner; not re-posting');
      const row = await repo.uploads.set(job.id, platform, {
        status: 'interrupted',
        reconcileCheckedAt: checkedIso,
        lastError: decision.reason.slice(0, 1000),
      });
      // T-01-09: message strings only (job id, title, reason, fixed guidance), never request/response objects.
      await notifier.alert({
        level: 'error',
        stage: 'upload',
        jobId: job.id,
        message: (
          `YouTube upload for job ${job.id} needs attention: ${decision.reason}. Nothing was re-posted. ` +
          `Title: "${title}". Check the channel; clear with \`pnpm eli5 job abandon ${job.id}\`.`
        ).slice(0, 2000),
      });
      throw new UploadNeedsAttentionError(`upload needs attention: ${decision.reason}`, row);
    }

    // decision.action === 'reupload' (D-05: capped by decideReconcile). It still passes every gate below.
    log.warn({ stage: 'upload', attempts: existing.attempts }, 'interrupted upload clearly missing on the platform; re-uploading once (D-01/D-05)');
    if (isDryRun(config, deps.env, opts.dryRun ?? false) || isKillSwitchOn(config, deps.env)) {
      // Keep the 'interrupted' evidence (and the burned topic): a dry run or the kill switch never re-uploads.
      log.warn({ stage: 'upload' }, 'dry run or kill switch: clearly-missing upload left interrupted, not re-uploaded');
      return repo.uploads.set(job.id, platform, { status: 'interrupted', reconcileCheckedAt: checkedIso });
    }
  }

  // (a3) D-05 (04-08): a definitive refusal ('failed': nothing can be live) is retried without a lookup, but the
  // attempts cap still applies, so a repeatedly rejected video is never re-sent forever.
  if (existing?.status === 'failed' && existing.attempts >= 1 + config.reconcile.maxAutoReuploads) {
    const reason = `upload rejected ${existing.attempts} times; automatic retry cap reached (D-05)`;
    log.error({ stage: 'upload', attempts: existing.attempts }, 'failed upload at the retry cap; not re-sending');
    const row = await repo.uploads.set(job.id, platform, { status: 'failed', lastError: `${reason}: ${existing.lastError ?? ''}`.slice(0, 1000) });
    await notifier.alert({
      level: 'error',
      stage: 'upload',
      jobId: job.id,
      message: `YouTube upload for job ${job.id} needs attention: ${reason}. Title: "${title}". Last error: ${existing.lastError ?? 'n/a'}`.slice(0, 2000),
    });
    throw new UploadNeedsAttentionError(`upload needs attention: ${reason}`, row);
  }

  // (b) Dry-run.
  if (isDryRun(config, deps.env, opts.dryRun ?? false)) {
    log.info({ stage: 'upload' }, 'dry-run: skipping publish');
    return repo.uploads.set(job.id, platform, { status: 'skipped_dry_run' });
  }

  const block = async (): Promise<UploadRow> => {
    const row = await repo.uploads.set(job.id, platform, { status: 'blocked_kill_switch' });
    log.warn({ stage: 'upload' }, 'kill switch is on: publish blocked');
    await notifier.alert({ level: 'warn', stage: 'upload', jobId: job.id, message: 'Kill switch on: upload blocked.' });
    return row;
  };

  // (c) Kill switch.
  if (isKillSwitchOn(config, deps.env)) return block();

  // (c2) D-16 (04-08): every path that reaches here would publish. Without the rendered file it cannot: record
  // why (the row stays 'interrupted' so the evidence and attempts are kept), alert, and stop. Never re-render.
  if (opts.videoAvailable === false) {
    const reason = 'rendered video artifact missing; re-render is not automatic';
    log.error({ stage: 'upload', attempts: existing?.attempts ?? 0 }, 'rendered video artifact missing; cannot publish');
    const row = await repo.uploads.set(job.id, platform, { status: 'interrupted', lastError: 'rendered video artifact missing' });
    await notifier.alert({
      level: 'error',
      stage: 'upload',
      jobId: job.id,
      message: (
        `YouTube upload for job ${job.id} needs attention: rendered video artifact missing (the 14-day artifact ` +
        `expired or could not be downloaded). Nothing was posted. Title: "${title}". ` +
        `Publish it with \`pnpm eli5 upload retry --job ${job.id} --video <path>\` or clear it with \`pnpm eli5 job abandon ${job.id}\`.`
      ).slice(0, 2000),
    });
    throw new UploadNeedsAttentionError(reason, row);
  }

  // (d) D-06: persist intent before the call.
  await repo.uploads.set(job.id, platform, {
    status: 'uploading',
    attempts: (existing?.attempts ?? 0) + 1,
    attemptStartedAt: now().toISOString(),
    reconcileFirstMissingAt: null,
    reconcileCheckedAt: null,
    privacyRequested: requestedPrivacy(deps),
    // D-21 / PUB-06 (T-04-04-02): the intended disclosure is on record before the call; overwritten with what was sent.
    sentJson: JSON.stringify({
      platform,
      aiDisclosure: intendedAiDisclosure(deps, platform),
      privacy: requestedPrivacy(deps),
      publishAt: opts.publishAt ?? null,
    }),
    lastError: null,
  });

  // (e) Last check immediately before the publisher call.
  if (isKillSwitchOn(config, deps.env)) return block();

  // (f) Publish. D-03: only a definitive refusal is 'failed'; anything else may be live, so 'interrupted'.
  let res: PublishResult;
  try {
    res = await publisher.publish({ jobId: job.id, videoPath: video.videoPath, metadata, publishAt: opts.publishAt ?? null });
  } catch (e) {
    // Message only: never persist request/response objects (T-01-09).
    const message = errMessage(e);
    if (isDefinitiveRefusal(e)) {
      const row = await repo.uploads.set(job.id, platform, { status: 'failed', lastError: message.slice(0, 1000) });
      throw new UploadFailedError(message, row);
    }
    const row = await repo.uploads.set(job.id, platform, {
      status: 'interrupted',
      lastError: `publish outcome unknown: ${message}`.slice(0, 1000),
    });
    throw new UploadInterruptedError(message, row);
  }

  // (g) WR-14: record the remote id immediately, OUTSIDE the publish try: a DB failure here is never 'failed'.
  let posted: UploadRow;
  try {
    posted = await repo.uploads.set(job.id, platform, {
      status: 'posted',
      remoteId: res.remoteId,
      url: res.url,
      privacyRequested: res.privacyRequested,
      privacyReported: res.privacyReported,
      madeForKidsReported: res.madeForKidsReported,
      publishAt: res.publishAt ?? null,
      // D-21: the non-secret request fields actually sent (ports/publisher.ts contract, T-04-04-04).
      sentJson: JSON.stringify({ platform, ...res.sent }),
    });
  } catch (dbErr) {
    const message = `posted write failed: ${errMessage(dbErr)}`.slice(0, 1000);
    log.error({ stage: 'upload', remoteId: res.remoteId, error: message }, 'published but the posted write failed; left interrupted');
    let row: UploadRow | null = null;
    try {
      row = await repo.uploads.set(job.id, platform, { status: 'interrupted', remoteId: res.remoteId, url: res.url, lastError: message });
    } catch (e) {
      log.error({ stage: 'upload', remoteId: res.remoteId, error: errMessage(e) }, 'could not record the interrupted state either');
    }
    throw new UploadInterruptedError(message, row);
  }
  const aiDisclosure = typeof res.sent.containsSyntheticMedia === 'boolean' ? res.sent.containsSyntheticMedia : null;
  log.info({ stage: 'upload', platform, remoteId: res.remoteId, sent: res.sent, privacyReported: res.privacyReported, aiDisclosure }, 'published');

  // (h) D-14: one short-form success alert (link, topic, duration, cost, go-live time); never throws.
  await notifyPosted({ repo, notifier, logger: log }, job.id, posted, title);

  // (i) VID-05: the cover as the thumbnail, outside the publish try so it can never mark the upload failed.
  const thumbnail = await attachThumbnail(deps, publisher, platform, job.id, posted.remoteId ?? '', opts.coverPath, log);
  return thumbnail === null ? posted : { ...posted, thumbnail };
}
