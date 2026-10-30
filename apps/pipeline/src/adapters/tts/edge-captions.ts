import type { Caption } from '@eli5/core';

/** One entry of the metadata.json msedge-tts writes (only WordBoundary entries are used). */
export interface EdgeMetadataEntry {
  Type: string;
  Data: {
    Offset: number;
    Duration?: number;
    text?: { Text: string; Length?: number; BoundaryType?: string };
  };
}

export interface EdgeMetadata {
  Metadata: EdgeMetadataEntry[];
}

/** Edge reports offsets and durations in 100-ns ticks. */
const TICKS_PER_MS = 10_000;

/**
 * WordBoundary → Caption[]. ms = ticks / 10000; the first token has no leading space and every later
 * token starts with ' ' (Pitfall 10, @remotion/captions convention). Edge strips punctuation from the
 * tokens; accepted in Phase 1.
 */
export function edgeToCaptions(meta: EdgeMetadata | EdgeMetadata[]): Caption[] {
  const entries = (Array.isArray(meta) ? meta : [meta]).flatMap((m) => m.Metadata ?? []);
  const words = entries.filter((e) => e.Type === 'WordBoundary' && e.Data?.text?.Text);
  return words.map((e, i) => {
    const startMs = e.Data.Offset / TICKS_PER_MS;
    const endMs = (e.Data.Offset + (e.Data.Duration ?? 0)) / TICKS_PER_MS;
    return {
      text: (i === 0 ? '' : ' ') + e.Data.text!.Text,
      startMs,
      endMs,
      timestampMs: (startMs + endMs) / 2,
      confidence: null,
    };
  });
}
