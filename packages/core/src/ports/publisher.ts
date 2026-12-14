export interface PublishMetadata {
  title: string;
  description: string;
  tags: string[];
}

/** PUB-07: every platform the pipeline may publish to. */
export type PlatformId = 'youtube' | 'tiktok' | 'instagram' | 'facebook';

export interface PublishInput {
  jobId: string;
  videoPath: string;
  metadata: PublishMetadata;
  /** D-08: scheduled go-live time (ISO); adapters ignore it unless their configured privacy is public. */
  publishAt?: string | null;
}

export interface PublishResult {
  remoteId: string;
  url: string;
  privacyRequested: string | null;
  privacyReported: string | null;
  madeForKidsReported: boolean | null;
  /** D-08: the publishAt actually sent (null when none). */
  publishAt?: string | null;
  /** The non-secret request fields actually sent (for logs and the uploads row). */
  sent: Record<string, unknown>;
}

/** VID-05 / D-19: outcome of setting the cover as the custom thumbnail. */
export type ThumbnailResult = 'set' | 'unsupported' | 'pending' | 'failed';

/** D-01/D-02: a job's video found on the platform by its job-id tag. */
export interface FoundUpload {
  remoteId: string;
  url: string;
  privacyReported: string | null;
  publishAt: string | null;
}

export interface Publisher {
  platform: PlatformId;
  publish(input: PublishInput): Promise<PublishResult>;
  /**
   * VID-05 / D-19: set `coverPath` (a JPEG of at most 2 MiB) as the thumbnail of an uploaded video.
   * Never throws: 'unsupported' (channel not allowed custom thumbnails), 'pending' (rate limit or the
   * video is still processing), 'failed' (anything else). Optional: platforms without it are skipped.
   */
  setThumbnail?(remoteId: string, coverPath: string): Promise<ThumbnailResult>;
  /**
   * D-01/D-02: look the job up on the platform by its job-id tag; returns null when absent; THROWS when the
   * check itself fails (caller treats that as needs_attention). Optional: a caller treats a publisher
   * without it as a failed lookup (fail closed, never re-upload blind).
   */
  findExisting?(jobId: string): Promise<FoundUpload | null>;
}
