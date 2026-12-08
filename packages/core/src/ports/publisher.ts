export interface PublishMetadata {
  title: string;
  description: string;
  tags: string[];
}

export interface PublishInput {
  jobId: string;
  videoPath: string;
  metadata: PublishMetadata;
}

export interface PublishResult {
  remoteId: string;
  url: string;
  privacyRequested: string | null;
  privacyReported: string | null;
  madeForKidsReported: boolean | null;
  /** The non-secret request fields actually sent (for logs and the uploads row). */
  sent: Record<string, unknown>;
}

/** VID-05 / D-19: outcome of setting the cover as the custom thumbnail. */
export type ThumbnailResult = 'set' | 'unsupported' | 'pending' | 'failed';

export interface Publisher {
  platform: 'youtube';
  publish(input: PublishInput): Promise<PublishResult>;
  /**
   * VID-05 / D-19: set `coverPath` (a JPEG of at most 2 MiB) as the thumbnail of an uploaded video.
   * Never throws: 'unsupported' (channel not allowed custom thumbnails), 'pending' (rate limit or the
   * video is still processing), 'failed' (anything else). Optional: platforms without it are skipped.
   */
  setThumbnail?(remoteId: string, coverPath: string): Promise<ThumbnailResult>;
}
