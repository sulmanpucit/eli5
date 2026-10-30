/**
 * The LLM returned something that is not a usable structured answer: a refusal, a max_tokens cut-off,
 * or output that does not parse. The topic loop treats a verifier LlmOutputError as a failed check
 * (never a pass, D-11) and a writer LlmOutputError as a rejected topic.
 */
export class LlmOutputError extends Error {
  override name = 'LlmOutputError';
  constructor(
    readonly stopReason: string | null,
    readonly role: 'writer' | 'verifier',
    message?: string,
  ) {
    super(message ?? `${role} returned no usable output (stop_reason: ${stopReason ?? 'null'})`);
  }
}

/** A TTS provider failed to produce narration with word timings. */
export class TtsError extends Error {
  override name = 'TtsError';
}
