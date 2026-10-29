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

export interface Publisher {
  platform: 'youtube';
  publish(input: PublishInput): Promise<PublishResult>;
}
