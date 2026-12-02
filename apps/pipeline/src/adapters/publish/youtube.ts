import { createReadStream } from 'node:fs';
import { youtube } from '@googleapis/youtube';
import { OAuth2Client, type Credentials } from 'google-auth-library';
import type { PublishInput, PublishResult, Publisher, TokenStore, YoutubePublisherConfig } from '@eli5/core';
import type { Logger } from '../../logger.js';
import { requireGoogleOAuthClient } from '../../oauth/youtube-helper.js';
import { ReauthRequiredError } from '../../security/errors.js';

export type { YoutubePublisherConfig };

const SHORTS_SUFFIX = ' #Shorts';
const TITLE_MAX = 100;

interface VideoStatus {
  privacyStatus?: string | null;
  madeForKids?: boolean | null;
  selfDeclaredMadeForKids?: boolean | null;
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
      list(params: { part: string[]; id: string[] }): Promise<{ data: { items?: Array<{ status?: VideoStatus | null }> | null } }>;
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
}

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

/** PUB-01: private-by-default Short, made-for-kids false, synthetic-media flag, status read-back (D-15). */
export function createYoutubePublisher({ config, tokenStore, logger, env, clientFactory }: YoutubePublisherDeps): Publisher {
  const makeClients = clientFactory ?? defaultClientFactory(env);
  const log = logger.child({ component: 'publisher.youtube' });

  return {
    platform: 'youtube',
    async publish({ jobId, videoPath, metadata }: PublishInput): Promise<PublishResult> {
      const privacyStatus = config.privacy;
      // Pitfall 4: an omitted privacyStatus would make the API publish publicly.
      if (privacyStatus === undefined || privacyStatus === null) {
        throw new Error('refusing to upload: publisher.youtube privacyStatus is undefined');
      }

      const stored = await tokenStore.get('youtube', config.accountId);
      if (!stored) throw new ReauthRequiredError('youtube', 'no stored OAuth token');

      const accountId = stored.accountId;
      const { oauth, youtube: yt } = makeClients();
      let current: Record<string, unknown> = { ...stored.tokens };
      oauth.setCredentials(stored.tokens as Credentials);
      // IN-04: refreshed-token saves are tracked and awaited before publish() settles, so the caller
      // cannot close the DB under a save that is still in flight.
      const pendingSaves: Array<Promise<void>> = [];
      oauth.on('tokens', (fresh) => {
        // Google usually returns only a new access_token: merge so refresh_token survives (FND-05).
        current = { ...current, ...(fresh as Record<string, unknown>) };
        pendingSaves.push(
          tokenStore.save('youtube', accountId, current, stored.scopes).catch((e: unknown) => {
            log.warn({ jobId, err: (e as Error).name }, 'failed to persist refreshed youtube token');
          }),
        );
      });

      try {
        return await uploadAndReadBack();
      } finally {
        await Promise.all(pendingSaves);
      }

      async function uploadAndReadBack(): Promise<PublishResult> {
        const title = shortsTitle(metadata.title);
        const status = { privacyStatus, selfDeclaredMadeForKids: false, containsSyntheticMedia: config.containsSyntheticMedia };
        const sent = {
          privacyStatus,
          containsSyntheticMedia: config.containsSyntheticMedia,
          selfDeclaredMadeForKids: false,
          title,
          categoryId: config.categoryId,
        };
        log.info({ jobId, ...sent, accountId }, 'youtube upload starting');

        let id: string;
        try {
          const res = await yt.videos.insert(
            {
              part: ['snippet', 'status'],
              notifySubscribers: config.notifySubscribers,
              requestBody: {
                snippet: { title, description: metadata.description, tags: metadata.tags, categoryId: config.categoryId },
                status,
              },
              media: { mimeType: 'video/mp4', body: createReadStream(videoPath) },
            },
            { onUploadProgress: (e) => log.debug({ jobId, bytes: e.bytesRead }, 'youtube upload progress') },
          );
          if (!res.data.id) throw new Error('YouTube API error: insert response carried no video id');
          id = res.data.id;
        } catch (e) {
          throw sanitizeGoogleError(e);
        }

        // D-15: read back what YouTube actually applied. Non-fatal: the insert already succeeded.
        let privacyReported: string | null = null;
        let madeForKidsReported: boolean | null = null;
        try {
          const st = await yt.videos.list({ part: ['status'], id: [id] });
          const s = st.data.items?.[0]?.status;
          privacyReported = s?.privacyStatus ?? null;
          madeForKidsReported = s?.madeForKids ?? null;
          log.info(
            { jobId, remoteId: id, privacyStatus: privacyReported, madeForKids: madeForKidsReported, selfDeclaredMadeForKids: s?.selfDeclaredMadeForKids ?? null },
            'youtube status read-back',
          );
          if (privacyReported !== null && privacyReported !== privacyStatus) {
            log.warn({ jobId, remoteId: id, requested: privacyStatus, reported: privacyReported }, 'youtube applied a different privacy');
          }
        } catch (e) {
          log.warn({ jobId, remoteId: id, err: sanitizeGoogleError(e).message }, 'youtube status read-back failed');
        }

        return {
          remoteId: id,
          url: `https://youtu.be/${id}`,
          privacyRequested: privacyStatus,
          privacyReported,
          madeForKidsReported,
          sent,
        };
      }
    },
  };
}
