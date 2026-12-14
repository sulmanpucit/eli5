import type { FoundUpload, PublishInput, PublishResult, Publisher, ThumbnailResult } from '@eli5/core';

export interface FakePublisher extends Publisher {
  /** Every publish() call, in order (tests assert on it). */
  readonly calls: PublishInput[];
  /** Every setThumbnail() call, in order. */
  readonly thumbnailCalls: Array<{ remoteId: string; coverPath: string }>;
  /** D-01: every findExisting() call (job ids), in order. */
  readonly findCalls: string[];
  /** D-01: videos the fake channel "has", keyed by job id (what findExisting returns). */
  readonly existing: Map<string, FoundUpload>;
  /** When set, findExisting() throws it (the lookup itself failed). */
  findError: Error | null;
  /** When set, the next publish() throws it once, then it is reset to null. */
  nextPublishError: Error | null;
  setThumbnail(remoteId: string, coverPath: string): Promise<ThumbnailResult>;
  findExisting(jobId: string): Promise<FoundUpload | null>;
}

/** Records the call and returns a deterministic fake remote id. Never touches the network. */
export function createFakePublisher(): FakePublisher {
  const calls: PublishInput[] = [];
  const thumbnailCalls: Array<{ remoteId: string; coverPath: string }> = [];
  const findCalls: string[] = [];
  const existing = new Map<string, FoundUpload>();
  const fake: FakePublisher = {
    platform: 'youtube',
    calls,
    thumbnailCalls,
    findCalls,
    existing,
    findError: null,
    nextPublishError: null,
    /** VID-05: the fake channel always accepts the cover. */
    async setThumbnail(remoteId: string, coverPath: string): Promise<ThumbnailResult> {
      thumbnailCalls.push({ remoteId, coverPath });
      return 'set';
    },
    /** D-01/D-02: look the job up on the fake channel; throws findError when set. */
    async findExisting(jobId: string): Promise<FoundUpload | null> {
      findCalls.push(jobId);
      if (fake.findError) throw fake.findError;
      return existing.get(jobId) ?? null;
    },
    async publish(input: PublishInput): Promise<PublishResult> {
      calls.push(input);
      if (fake.nextPublishError) {
        const err = fake.nextPublishError;
        fake.nextPublishError = null;
        throw err;
      }
      return {
        remoteId: 'fake_' + input.jobId,
        url: 'https://example.invalid/' + input.jobId,
        privacyRequested: 'private',
        privacyReported: 'private',
        madeForKidsReported: false,
        publishAt: input.publishAt ?? null,
        sent: { ...input.metadata },
      };
    },
  };
  return fake;
}
