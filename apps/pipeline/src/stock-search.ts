import type { StockFrame, StockSource } from '@eli5/core';
import { StockError } from './adapters/stock/common.js';
import { rankClips } from './stages/stock-rank.js';

export const STOCK_FRAMES: readonly StockFrame[] = ['phone', 'window', 'polaroid'];

export function parseFrame(raw: string | undefined): StockFrame {
  const f = (raw ?? 'phone') as StockFrame;
  if (!STOCK_FRAMES.includes(f)) throw new Error(`--frame must be one of ${STOCK_FRAMES.join(', ')}`);
  return f;
}

export interface StockSearchReport {
  query: string;
  frame: StockFrame;
  needSec: number;
  candidates: Array<{
    rank: number;
    score: number;
    provider: string;
    providerId: string;
    author: string;
    pageUrl: string;
    durationSec: number;
    /** Best rendition: host and size only (never a full file URL). */
    rendition: { host: string; width: number; height: number; fps: number | null; sizeBytes: number | null };
  }>;
  errors: Array<{ provider: string; kind: string; message: string }>;
}

/**
 * `pnpm eli5 stock search`: run every configured source, rank, and report. Never downloads. A source
 * that fails is listed under errors (its message is already redacted) and the others still report.
 */
export async function stockSearch(
  sources: readonly StockSource[],
  input: { query: string; frame: StockFrame; needSec: number; maxBytes?: number },
): Promise<StockSearchReport> {
  const all = [];
  const errors: StockSearchReport['errors'] = [];
  for (const src of sources) {
    try {
      all.push(...(await src.search(input.query, { frame: input.frame, minSec: input.needSec })));
    } catch (e) {
      const kind = e instanceof StockError ? e.kind : 'unknown';
      errors.push({ provider: src.provider, kind, message: e instanceof StockError ? e.message : 'search failed' });
    }
  }
  const ranked = rankClips(all, { frame: input.frame, needSec: input.needSec, maxBytes: input.maxBytes }, input.query);
  return {
    query: input.query,
    frame: input.frame,
    needSec: input.needSec,
    candidates: ranked.map((r, i) => ({
      rank: i + 1,
      score: r.score,
      provider: r.candidate.provider,
      providerId: r.candidate.providerId,
      author: r.candidate.author,
      pageUrl: r.candidate.pageUrl,
      durationSec: r.candidate.durationSec,
      rendition: {
        host: hostOf(r.rendition.url),
        width: r.rendition.width,
        height: r.rendition.height,
        fps: r.rendition.fps,
        sizeBytes: r.rendition.sizeBytes,
      },
    })),
    errors,
  };
}

function hostOf(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === 'file:' ? 'local-file' : u.hostname;
  } catch {
    return 'invalid-url';
  }
}
