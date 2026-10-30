import type { PublishInput, PublishResult, Publisher } from '@eli5/core';

export interface FakePublisher extends Publisher {
  /** Every publish() call, in order (tests assert on it). */
  readonly calls: PublishInput[];
}

/** Records the call and returns a deterministic fake remote id. Never touches the network. */
export function createFakePublisher(): FakePublisher {
  const calls: PublishInput[] = [];
  return {
    platform: 'youtube',
    calls,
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
