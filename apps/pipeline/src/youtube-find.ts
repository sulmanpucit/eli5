import type { Publisher } from '@eli5/core';
import type { RecentUpload, YoutubePublisher } from './adapters/publish/youtube.js';
import { ConfigError } from './config.js';

/** D-02: the job id format the CLI accepts (run.ts newJobId). */
export const JOB_ID_RE = /^j_\d{14}_[0-9a-f]{6}$/;

export interface YoutubeFindReport {
  jobId: string;
  found: boolean;
  remoteId?: string;
  url?: string;
  privacyReported?: string | null;
  publishAt?: string | null;
}

export interface YoutubeRecentReport {
  count: number;
  items: RecentUpload[];
}

/** Only the real YouTube adapter can list the channel; the fake one cannot answer this question. */
function requireReal(publisher: Publisher | undefined): YoutubePublisher {
  if (!publisher) throw new ConfigError('publisher.youtube is not enabled');
  const p = publisher as Partial<YoutubePublisher>;
  if (typeof p.listRecentUploads !== 'function' || typeof p.findExisting !== 'function') {
    throw new ConfigError('publisher.youtube.provider is fake; set it to youtube');
  }
  return publisher as YoutubePublisher;
}

/** `pnpm eli5 youtube find --job <id>`: read-only reconcile lookup for one job (research Open Question 1). */
export async function youtubeFind(publisher: Publisher | undefined, jobId: string): Promise<YoutubeFindReport> {
  const yt = requireReal(publisher);
  const hit = await yt.findExisting(jobId);
  if (!hit) return { jobId, found: false };
  return { jobId, found: true, remoteId: hit.remoteId, url: hit.url, privacyReported: hit.privacyReported, publishAt: hit.publishAt };
}

/** `pnpm eli5 youtube recent [--last N]`: what the reconcile lookup sees (ids, privacy, job tag; no titles). */
export async function youtubeRecent(publisher: Publisher | undefined, last: number): Promise<YoutubeRecentReport> {
  const yt = requireReal(publisher);
  const items = await yt.listRecentUploads(last);
  return { count: items.length, items };
}
