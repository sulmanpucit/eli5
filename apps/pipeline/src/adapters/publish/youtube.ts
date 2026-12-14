import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { youtube } from '@googleapis/youtube';
import { OAuth2Client, type Credentials } from 'google-auth-library';
import pRetry, { AbortError } from 'p-retry';
import {
  JOB_TAG_PREFIX,
  PublishError,
  jobTag,
  withJobMarker,
  withJobTag,
  type FoundUpload,
  type PublishInput,
  type PublishResult,
  type Publisher,
  type ThumbnailResult,
  type TokenStore,
  type YoutubePublisherConfig,
} from '@eli5/core';
import type { Logger } from '../../logger.js';
import { requireGoogleOAuthClient } from '../../oauth/youtube-helper.js';
import { ReauthRequiredError } from '../../security/errors.js';

export type { YoutubePublisherConfig };

const SHORTS_SUFFIX = ' #Shorts';
const TITLE_MAX = 100;
/** thumbnails.set single-part upload limit (RESEARCH Pattern 8). */
const THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024;
/** thumbnails.set quota cost (determine_quota_cost). */
const THUMBNAIL_QUOTA_UNITS = 50;
/** Pitfall 5: wait for processing before setting the thumbnail; every 15 s, up to 5 min. */
export const THUMBNAIL_POLL = Object.freeze({ intervalMs: 15_000, timeoutMs: 5 * 60_000 });

interface ProcessingDetails {
  processingStatus?: string | null;
}

interface VideoStatus {
  privacyStatus?: string | null;
  publishAt?: string | null;
  madeForKids?: boolean | null;
  selfDeclaredMadeForKids?: boolean | null;
}

interface VideoSnippet {
  tags?: string[] | null;
  description?: string | null;
  publishedAt?: string | null;
}

/** The slice of google-auth-library + @googleapis/youtube this adapter uses (injectable for tests). */
export interface YoutubeClients {
  oauth: {
    setCredentials(credentials: Credentials): void;
    on(event: 'tokens', listener: (tokens: Credentials) => void): unknown;
  };
  youtube: {
    videos: {
      insert(
        params: Record<string, unknown>,
        options?: { onUploadProgress?: (e: { bytesRead?: number }) => void },
      ): Promise<{ data: { id?: string | null } }>;
      list(params: { part: string[]; id: string[] }): Promise<{
        data: {
          items?: Array<{
            id?: string | null;
            snippet?: VideoSnippet | null;
            status?: VideoStatus | null;
            processingDetails?: ProcessingDetails | null;
          }> | null;
        };
      }>;
    };
    channels: {
      list(params: { part: string[]; mine: boolean }): Promise<{
        data: {
          items?: Array<{ id?: string | null; contentDetails?: { relatedPlaylists?: { uploads?: string | null } | null } | null }> | null;
        };
      }>;
    };
    playlistItems: {
      list(params: { part: string[]; playlistId: string; maxResults: number; pageToken?: string }): Promise<{
        data: { items?: Array<{ contentDetails?: { videoId?: string | null } | null }> | null; nextPageToken?: string | null };
      }>;
    };
    thumbnails: {
      set(params: { videoId: string; media: { mimeType: string; body: NodeJS.ReadableStream } }): Promise<unknown>;
    };
  };
}

export interface YoutubePublisherDeps {
  config: YoutubePublisherConfig;
  tokenStore: TokenStore;
  logger: Logger;
  env: Readonly<Record<string, string | undefined>>;
  /** Called once per publish() so 'tokens' listeners never accumulate. */
  clientFactory?: () => YoutubeClients;
  /** Test seam for the thumbnail processing poll (injected sleep). */
  sleep?: (ms: number) => Promise<void>;
  /** Thumbnail processing poll interval and cap (THUMBNAIL_POLL by default). */
  thumbnailPoll?: { intervalMs: number; timeoutMs: number };
  /** p-retry minTimeout for the read-only list calls (default 1000; tests pass 1). */
  retryMinTimeoutMs?: number;
}

/** One of the channel's recent uploads as the reconcile lookup sees it (no title: D-02 never matches titles). */
export interface RecentUpload {
  remoteId: string;
  privacyStatus: string | null;
  publishAt: string | null;
  publishedAt: string | null;
  /** 'eli5job-<jobId>' from the tags, else from the description marker, else null. */
  jobTag: string | null;
}

/** The real YouTube publisher: the Publisher port plus the read-only channel listing used by reconcile. */
export interface YoutubePublisher extends Publisher {
  findExisting(jobId: string): Promise<FoundUpload | null>;
  /** Newest first, at most `limit` (default 100) of the channel's uploads. Throws when the listing fails. */
  listRecentUploads(limit?: number): Promise<RecentUpload[]>;
  /**
   * OPS-07 / D-17: force a token refresh, then channels.list(mine). A rotated token is saved (encrypted)
   * before it resolves. Throws ReauthRequiredError for a missing/revoked grant, else a sanitized error.
   */
  checkHealth(): Promise<TokenHealth>;
}

export interface TokenHealth {
  ok: true;
  channelId: string | null;
  /** Whether Google issued fresh tokens during the check (a 'tokens' event fired). */
  refreshed: boolean;
}

interface WithClientsOptions {
  /** Drop the access token and expire it, so google-auth-library refreshes before the first call. */
  forceRefresh?: boolean;
  /** Called on every 'tokens' event (after the merge is queued for saving). */
  onTokens?: () => void;
}

/** playlistItems.list / videos.list page and id-batch size. */
const LIST_PAGE = 50;
const MARKER_RE = new RegExp(`^ref: (${JOB_TAG_PREFIX}\\S+)$`, 'm');

function defaultClientFactory(env: YoutubePublisherDeps['env']): () => YoutubeClients {
  return () => {
    const { clientId, clientSecret } = requireGoogleOAuthClient(env);
    const oauth = new OAuth2Client({ clientId, clientSecret });
    const yt = youtube({ version: 'v3', auth: oauth });
    return { oauth, youtube: yt as unknown as YoutubeClients['youtube'] };
  };
}

/** `<title> #Shorts`, trimmed so the suffix always survives the 100-char limit. */
export function shortsTitle(title: string): string {
  return title.slice(0, TITLE_MAX - SHORTS_SUFFIX.length).trimEnd() + SHORTS_SUFFIX;
}

interface GoogleishError {
  message?: unknown;
  status?: unknown;
  code?: unknown;
  response?: { status?: unknown; data?: unknown };
}

function isInvalidGrant(e: GoogleishError): boolean {
  if (typeof e.message === 'string' && e.message.includes('invalid_grant')) return true;
  const data = e.response?.data;
  if (data === undefined || data === null) return false;
  try {
    return (typeof data === 'string' ? data : JSON.stringify(data)).includes('invalid_grant');
  } catch {
    return false;
  }
}

/**
 * T-01-22: rebuild googleapis/gaxios errors from status + reason only, so request config
 * (headers, Authorization) never travels with the error into logs or the uploads row.
 */
export function sanitizeGoogleError(err: unknown): Error {
  const e = (typeof err === 'object' && err !== null ? err : { message: String(err) }) as GoogleishError;
  if (isInvalidGrant(e)) return new ReauthRequiredError('youtube', 'the stored grant is expired or revoked (invalid_grant)');
  const status = e.response?.status ?? e.status ?? e.code;
  const data = e.response?.data as { error?: { message?: unknown; errors?: Array<{ reason?: unknown }> } } | undefined;
  const reason = data?.error?.errors?.[0]?.reason;
  const apiMessage = data?.error?.message ?? e.message;
  const detail = [typeof reason === 'string' ? reason : null, typeof apiMessage === 'string' ? apiMessage : null]
    .filter(Boolean)
    .join(': ')
    .replace(/Bearer\s+\S+/gi, '[REDACTED]')
    .slice(0, 500);
  return new Error(`YouTube API error ${status === undefined ? 'unknown' : String(status)}: ${detail || 'request failed'}`);
}

/** HTTP status and first error reason of a googleapis/gaxios error (no request config is read). */
export function googleStatusReason(err: unknown): { status: number | null; reason: string | null } {
  const e = (typeof err === 'object' && err !== null ? err : {}) as GoogleishError;
  const raw = e.response?.status ?? e.status ?? e.code;
  const status = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : null;
  const data = e.response?.data as { error?: { errors?: Array<{ reason?: unknown }> } } | undefined;
  const reason = data?.error?.errors?.[0]?.reason;
  return { status, reason: typeof reason === 'string' ? reason : null };
}

/** Pitfall 5: 403 forbidden = the channel cannot use custom thumbnails; 429 = try again later. */
export function classifyThumbnailError(err: unknown): ThumbnailResult {
  const { status, reason } = googleStatusReason(err);
  if (status === 429 || reason === 'uploadRateLimitExceeded') return 'pending';
  if (status === 403 || reason === 'forbidden') return 'unsupported';
  return 'failed';
}

/**
 * D-03 / research Pattern 1: classify a RAW videos.insert error (before sanitizing drops the status).
 * 'rejected' (definitive, nothing can be live): ReauthRequiredError / invalid_grant, or an HTTP 4xx other
 * than 408/429 that carries a structured reason. Everything else (no status, timeouts, ECONNRESET, 5xx,
 * 408, 429, a 4xx without a reason) is 'unknown'. When in doubt 'unknown': a wrong 'unknown' costs one
 * reconcile check, a wrong 'rejected' could cost a duplicate post.
 */
export function classifyPublishError(err: unknown): 'rejected' | 'unknown' {
  if (err instanceof ReauthRequiredError) return 'rejected';
  if (err instanceof PublishError) return err.kind;
  if (sanitizeGoogleError(err) instanceof ReauthRequiredError) return 'rejected';
  const { status, reason } = googleStatusReason(err);
  if (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429 && reason !== null) return 'rejected';
  return 'unknown';
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** PUB-01: private-by-default Short, made-for-kids false, synthetic-media flag, status read-back (D-15). */
export function createYoutubePublisher({
  config,
  tokenStore,
  logger,
  env,
  clientFactory,
  sleep = realSleep,
  thumbnailPoll = THUMBNAIL_POLL,
  retryMinTimeoutMs = 1000,
}: YoutubePublisherDeps): YoutubePublisher {
  const makeClients = clientFactory ?? defaultClientFactory(env);
  const log = logger.child({ component: 'publisher.youtube' });

  /** Authorised clients for one call; refreshed tokens are merged, saved and awaited before it settles. */
  async function withClients<T>(
    ctx: Record<string, unknown>,
    fn: (yt: YoutubeClients['youtube']) => Promise<T>,
    opts: WithClientsOptions = {},
  ): Promise<T> {
    const stored = await tokenStore.get('youtube', config.accountId);
    if (!stored) throw new ReauthRequiredError('youtube', 'no stored OAuth token');
    const { oauth, youtube: yt } = makeClients();
    let current: Record<string, unknown> = { ...stored.tokens };
    if (opts.forceRefresh) {
      // OPS-07 / research Pattern 12: no access token and expiry 0 -> the refresh token is used right away.
      const { access_token: _dropped, ...rest } = stored.tokens as Credentials;
      oauth.setCredentials({ ...rest, expiry_date: 0 });
    } else {
      oauth.setCredentials(stored.tokens as Credentials);
    }
    const pendingSaves: Array<Promise<void>> = [];
    oauth.on('tokens', (fresh) => {
      current = { ...current, ...(fresh as Record<string, unknown>) };
      pendingSaves.push(
        tokenStore.save('youtube', stored.accountId, current, stored.scopes).catch((e: unknown) => {
          log.warn({ ...ctx, err: (e as Error).name }, 'failed to persist refreshed youtube token');
        }),
      );
      opts.onTokens?.();
    });
    try {
      return await fn(yt);
    } finally {
      await Promise.all(pendingSaves);
    }
  }

  /**
   * A read-only list call with p-retry (never used for videos.insert). Errors are sanitized (T-04-03-04);
   * invalid_grant and definitive 4xx (not 408/429) abort the retry.
   */
  function listWithRetry<T>(fn: () => Promise<T>): Promise<T> {
    return pRetry(
      async () => {
        try {
          return await fn();
        } catch (e) {
          const clean = sanitizeGoogleError(e);
          if (clean instanceof ReauthRequiredError) throw new AbortError(clean);
          const { status } = googleStatusReason(e);
          if (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429) throw new AbortError(clean);
          throw clean;
        }
      },
      { retries: 2, minTimeout: retryMinTimeoutMs, maxTimeout: Math.max(retryMinTimeoutMs, 10_000) },
    );
  }

  interface ScannedUpload extends RecentUpload {
    tags: string[];
    description: string;
  }

  /**
   * D-01/D-02 / research Pattern 2: channels.list(mine) -> uploads playlist -> playlistItems.list (50 per
   * page, a further page only while short of `limit`) -> videos.list(snippet,status) in batches of 50.
   * ~3 quota units for 100 uploads. Playlist order (newest first) is kept.
   */
  async function scanUploads(limit: number): Promise<ScannedUpload[]> {
    const want = Math.max(1, Math.floor(limit));
    return withClients({ op: 'listRecentUploads' }, async (yt) => {
      const ch = await listWithRetry(() => yt.channels.list({ part: ['contentDetails'], mine: true }));
      const playlistId = ch.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads ?? null;
      if (!playlistId) throw new Error('YouTube API error: the authorised channel has no uploads playlist (channels.list mine returned no items)');

      const ids: string[] = [];
      let pageToken: string | undefined;
      do {
        const token = pageToken;
        const page = await listWithRetry(() =>
          yt.playlistItems.list({ part: ['contentDetails'], playlistId, maxResults: LIST_PAGE, ...(token ? { pageToken: token } : {}) }),
        );
        for (const item of page.data.items ?? []) {
          const id = item.contentDetails?.videoId;
          if (id && !ids.includes(id)) ids.push(id);
        }
        pageToken = page.data.nextPageToken ?? undefined;
      } while (pageToken && ids.length < want);

      const wanted = ids.slice(0, want);
      const byId = new Map<string, ScannedUpload>();
      for (let i = 0; i < wanted.length; i += LIST_PAGE) {
        const batch = wanted.slice(i, i + LIST_PAGE);
        const res = await listWithRetry(() => yt.videos.list({ part: ['snippet', 'status'], id: batch }));
        for (const v of res.data.items ?? []) {
          if (!v.id) continue;
          const tags = (v.snippet?.tags ?? []).filter((t): t is string => typeof t === 'string');
          const description = v.snippet?.description ?? '';
          const tagged = tags.find((t) => t.startsWith(JOB_TAG_PREFIX)) ?? MARKER_RE.exec(description)?.[1] ?? null;
          byId.set(v.id, {
            remoteId: v.id,
            privacyStatus: v.status?.privacyStatus ?? null,
            publishAt: v.status?.publishAt ?? null,
            publishedAt: v.snippet?.publishedAt ?? null,
            jobTag: tagged,
            tags,
            description,
          });
        }
      }
      // Deleted or otherwise invisible videos are absent from videos.list and are skipped.
      return wanted.flatMap((id) => {
        const row = byId.get(id);
        return row ? [row] : [];
      });
    });
  }

  return {
    /**
     * VID-05 / D-19 / Pitfall 5: wait until YouTube has processed the video, then set the cover as its
     * thumbnail (single-part upload, so at most 2 MiB, image/jpeg). Never throws.
     */
    async setThumbnail(remoteId: string, coverPath: string): Promise<ThumbnailResult> {
      const ctx = { remoteId, coverPath };
      try {
        const bytes = (await stat(coverPath)).size;
        if (bytes > THUMBNAIL_MAX_BYTES) {
          log.warn({ ...ctx, bytes }, 'cover above 2 MiB; not sent as the thumbnail');
          return 'failed';
        }
        return await withClients(ctx, async (yt) => {
          // (1) Poll processingDetails until succeeded (a thumbnail set earlier may not apply to the Short).
          let waitedMs = 0;
          for (;;) {
            let processing: string | null = null;
            try {
              const res = await yt.videos.list({ part: ['processingDetails'], id: [remoteId] });
              processing = res.data.items?.[0]?.processingDetails?.processingStatus ?? null;
            } catch (e) {
              const err = sanitizeGoogleError(e);
              if (err instanceof ReauthRequiredError) throw err;
              log.warn({ ...ctx, err: err.message }, 'youtube processing poll failed; retrying');
            }
            if (processing === 'succeeded') break;
            if (processing === 'failed' || processing === 'terminated') {
              log.warn({ ...ctx, processingStatus: processing }, 'youtube processing did not succeed; no thumbnail');
              return 'failed';
            }
            if (waitedMs >= thumbnailPoll.timeoutMs) {
              log.warn({ ...ctx, waitedMs, processingStatus: processing }, 'youtube still processing; thumbnail left pending');
              return 'pending';
            }
            await sleep(thumbnailPoll.intervalMs);
            waitedMs += thumbnailPoll.intervalMs;
          }

          // (2) thumbnails.set (50 quota units).
          try {
            await yt.thumbnails.set({ videoId: remoteId, media: { mimeType: 'image/jpeg', body: createReadStream(coverPath) } });
            log.info({ ...ctx, bytes, waitedMs, quotaUnits: THUMBNAIL_QUOTA_UNITS, thumbnail: 'set' }, 'youtube thumbnail set');
            return 'set';
          } catch (e) {
            const result = classifyThumbnailError(e);
            const err = sanitizeGoogleError(e).message;
            if (result === 'unsupported') {
              log.warn({ ...ctx, quotaUnits: THUMBNAIL_QUOTA_UNITS, thumbnail: result, err }, 'custom thumbnails need a verified channel; thumbnail not set');
            } else {
              log.warn({ ...ctx, quotaUnits: THUMBNAIL_QUOTA_UNITS, thumbnail: result, err }, 'youtube thumbnail not set');
            }
            return result;
          }
        });
      } catch (e) {
        log.warn({ ...ctx, thumbnail: 'failed', err: sanitizeGoogleError(e).message }, 'youtube thumbnail failed');
        return 'failed';
      }
    },

    platform: 'youtube',

    async checkHealth(): Promise<TokenHealth> {
      let refreshed = false;
      // listWithRetry sanitizes every Google error (T-04-09-02), turns invalid_grant into ReauthRequiredError
      // and retries only transient failures, so a single 5xx does not page the owner.
      const res = await withClients(
        { op: 'health' },
        (yt) => listWithRetry(() => yt.channels.list({ part: ['id'], mine: true })),
        { forceRefresh: true, onTokens: () => (refreshed = true) },
      );
      const channelId = res.data.items?.[0]?.id ?? null;
      log.info({ accountId: config.accountId, channelId, refreshed }, 'youtube token health ok');
      return { ok: true, channelId, refreshed };
    },

    async listRecentUploads(limit = 100): Promise<RecentUpload[]> {
      const rows = await scanUploads(limit);
      return rows.map(({ remoteId, privacyStatus, publishAt, publishedAt, jobTag: tag }) => ({ remoteId, privacyStatus, publishAt, publishedAt, jobTag: tag }));
    },

    /**
     * D-01/D-02: find this job's video among the channel's recent uploads by its job tag or description
     * marker (never the title). null when absent; THROWS (sanitized) when the lookup itself fails.
     */
    async findExisting(jobId: string): Promise<FoundUpload | null> {
      const tag = jobTag(jobId);
      const marker = `ref: ${tag}`;
      const rows = await scanUploads(100);
      const hit = rows.find((r) => r.tags.includes(tag) || r.description.split('\n').some((l) => l.trim() === marker));
      log.info({ jobId, scanned: rows.length, found: hit !== undefined }, 'youtube reconcile lookup');
      if (!hit) return null;
      return { remoteId: hit.remoteId, url: `https://youtu.be/${hit.remoteId}`, privacyReported: hit.privacyStatus, publishAt: hit.publishAt };
    },

    async publish({ jobId, videoPath, metadata, publishAt }: PublishInput): Promise<PublishResult> {
      const privacyRequested = config.privacy;
      // Pitfall 4: an omitted privacyStatus would make the API publish publicly.
      if (privacyRequested === undefined || privacyRequested === null) {
        throw new PublishError('rejected', 'refusing to upload: publisher.youtube privacyStatus is undefined');
      }
      // D-08 / Pattern 4: a scheduled go-live is only possible from 'private' + status.publishAt, so a public
      // config with a publishAt is SENT as private; private/unlisted configs ignore publishAt.
      const scheduled = privacyRequested === 'public' && typeof publishAt === 'string';
      if (scheduled && Number.isNaN(Date.parse(publishAt))) {
        throw new PublishError('rejected', `refusing to upload: publishAt is not a valid timestamp (${publishAt.slice(0, 40)})`);
      }
      const sentPrivacy = scheduled ? 'private' : privacyRequested;
      const sentPublishAt = scheduled ? publishAt : null;

      return withClients({ jobId }, async (yt) => {
        const title = shortsTitle(metadata.title);
        // D-02: the job tag goes first and the description ends with the job marker (reconcile keys).
        const tags = withJobTag(metadata.tags, jobId);
        const description = withJobMarker(metadata.description, jobId);
        const status: Record<string, unknown> = {
          privacyStatus: sentPrivacy,
          selfDeclaredMadeForKids: false,
          containsSyntheticMedia: config.containsSyntheticMedia,
        };
        if (sentPublishAt !== null) status.publishAt = sentPublishAt;
        const sent = {
          privacyStatus: sentPrivacy,
          publishAt: sentPublishAt,
          containsSyntheticMedia: config.containsSyntheticMedia,
          selfDeclaredMadeForKids: false,
          title,
          categoryId: config.categoryId,
          tagsCount: tags.length,
        };
        log.info({ jobId, ...sent, privacyRequested, accountId: config.accountId }, 'youtube upload starting');

        // D-03: videos.insert is NEVER retried here (a retry after an ambiguous failure could double-post);
        // errors are classified on the raw error, then sanitized (T-01-22).
        let insertedId: string | null | undefined;
        try {
          const res = await yt.videos.insert(
            {
              part: ['snippet', 'status'],
              notifySubscribers: config.notifySubscribers,
              requestBody: {
                snippet: { title, description, tags, categoryId: config.categoryId },
                status,
              },
              media: { mimeType: 'video/mp4', body: createReadStream(videoPath) },
            },
            { onUploadProgress: (e) => log.debug({ jobId, bytes: e.bytesRead }, 'youtube upload progress') },
          );
          insertedId = res.data.id;
        } catch (e) {
          if (e instanceof ReauthRequiredError) throw e;
          const clean = sanitizeGoogleError(e);
          if (clean instanceof ReauthRequiredError) throw clean;
          throw new PublishError(classifyPublishError(e), clean.message);
        }
        if (!insertedId) throw new PublishError('unknown', 'YouTube API error: insert response carried no video id');
        const id = insertedId;

        // D-15: read back what YouTube actually applied. Non-fatal: the insert already succeeded.
        let privacyReported: string | null = null;
        let madeForKidsReported: boolean | null = null;
        try {
          const st = await yt.videos.list({ part: ['status'], id: [id] });
          const s = st.data.items?.[0]?.status;
          privacyReported = s?.privacyStatus ?? null;
          madeForKidsReported = s?.madeForKids ?? null;
          log.info(
            {
              jobId,
              remoteId: id,
              privacyStatus: privacyReported,
              publishAt: s?.publishAt ?? null,
              madeForKids: madeForKidsReported,
              selfDeclaredMadeForKids: s?.selfDeclaredMadeForKids ?? null,
            },
            'youtube status read-back',
          );
          // Pitfall 3: compare with the privacy actually SENT (private for a scheduled upload).
          if (privacyReported !== null && privacyReported !== sentPrivacy) {
            log.warn({ jobId, remoteId: id, requested: sentPrivacy, reported: privacyReported }, 'youtube applied a different privacy');
          }
        } catch (e) {
          log.warn({ jobId, remoteId: id, err: sanitizeGoogleError(e).message }, 'youtube status read-back failed');
        }

        return {
          remoteId: id,
          url: `https://youtu.be/${id}`,
          privacyRequested,
          privacyReported,
          madeForKidsReported,
          publishAt: sentPublishAt,
          sent,
        };
      });
    },
  };
}
