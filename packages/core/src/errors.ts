/**
 * The LLM returned something that is not a usable structured answer: a refusal, a max_tokens cut-off,
 * or output that does not parse. The topic loop treats a verifier LlmOutputError as a failed check
 * (never a pass, D-11) and a writer LlmOutputError as a rejected topic.
 */
export class LlmOutputError extends Error {
  override name = 'LlmOutputError';
  constructor(
    readonly stopReason: string | null,
    readonly role: 'writer' | 'verifier' | 'classifier',
    message?: string,
  ) {
    super(message ?? `${role} returned no usable output (stop_reason: ${stopReason ?? 'null'})`);
  }
}

/**
 * Why a TTS call failed. 'auth' and 'content_policy' are not retried; 'transient' is what is left after
 * the bounded retries; 'timings' means the take had no usable word timings (D-20, never published).
 */
export type TtsErrorKind = 'auth' | 'content_policy' | 'transient' | 'timings' | 'download' | 'unknown';

/** A TTS provider failed to produce narration with word timings. */
export class TtsError extends Error {
  override name = 'TtsError';
  constructor(
    message: string,
    readonly kind: TtsErrorKind = 'unknown',
  ) {
    super(message);
  }
}

/**
 * PUB-05 / D-03: a publisher call failed. 'rejected' = definitive refusal before the body was accepted
 * (nothing was posted); 'unknown' = the outcome may be live; when in doubt adapters use 'unknown'.
 */
export class PublishError extends Error {
  override name = 'PublishError';
  constructor(
    readonly kind: 'rejected' | 'unknown',
    message: string,
  ) {
    super(message);
  }
}

/** CONT-02: a topic failed the safety gate (prefilter or classifier). */
export class TopicRejectedError extends Error {
  override name = 'TopicRejectedError';
  constructor(readonly reason: string) {
    super(`topic rejected: ${reason}`);
  }
}
