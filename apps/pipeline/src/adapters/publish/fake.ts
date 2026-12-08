import type { PublishInput, PublishResult, Publisher, ThumbnailResult } from '@eli5/core';

export interface FakePublisher extends Publisher {
  /** Every publish() call, in order (tests assert on it). */
  readonly calls: PublishInput[];
  /** Every setThumbnail() call, in order. */
  readonly thumbnailCalls: Array<{ remoteId: string; coverPath: string }>;
  setThumbnail(remoteId: string, coverPath: string): Promise<ThumbnailResult>;
}

/** Records the call and returns a deterministic fake remote id. Never touches the network. */
export function createFakePublisher(): FakePublisher {
  const calls: PublishInput[] = [];
  const thumbnailCalls: Array<{ remoteId: string; coverPath: string }> = [];
  return {
    platform: 'youtube',
    calls,
    thumbnailCalls,
    /** VID-05: the fake channel always accepts the cover. */
    async setThumbnail(remoteId: string, coverPath: string): Promise<ThumbnailResult> {
      thumbnailCalls.push({ remoteId, coverPath });
      return 'set';
    },
    async publish(input: PublishInput): Promise<PublishResult> {
      calls.push(input);
      return {
        remoteId: 'fake_' + input.jobId,
        url: 'https://example.invalid/' + input.jobId,
        privacyRequested: 'private',
        privacyReported: 'private',
        madeForKidsReported: false,
        sent: { ...input.metadata },
      };
    },
  };
}
