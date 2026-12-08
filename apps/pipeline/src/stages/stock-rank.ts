import { hashSeed, mulberry32, type StockCandidate, type StockFrame, type StockRendition } from '@eli5/core';

/**
 * VID-03 / D-09 (RESEARCH Pattern 6): rank stock candidates for one cutaway with fixed rules, no AI
 * judging. Pure. Per rendition:
 *   - rejected: not video/mp4, HLS (.m3u8), missing dimensions, larger than maxBytes when known
 *   - aspect fit to the frame (phone 9:16, window 4:3, polaroid 1:1), weight 3
 *   - resolution: short side 720-1440 preferred (smaller downloads, enough for the card), weight 1
 *   - fps at most 30 preferred, weight 0.5
 * Per candidate: rejected when shorter than needSec; 6-20 s preferred, weight 1. The candidate scores
 * as its best rendition. Equal scores break with a seeded PRNG keyed by (seed, provider, id), so the
 * order does not depend on input order and a resume ranks the same way.
 */

export const FRAME_ASPECT: Record<StockFrame, number> = { phone: 9 / 16, window: 4 / 3, polaroid: 1 };

export interface RankOptions {
  frame: StockFrame;
  needSec: number;
  /** Optional byte cap: renditions declaring a larger size are rejected. */
  maxBytes?: number;
}

export interface RankedClip {
  candidate: StockCandidate;
  rendition: StockRendition;
  score: number;
}

export function renditionAcceptable(r: StockRendition, maxBytes?: number): boolean {
  if (r.fileType.toLowerCase() !== 'video/mp4') return false;
  if (/\.m3u8(\?|$)/i.test(r.url)) return false;
  if (!(r.width > 0 && r.height > 0)) return false;
  if (maxBytes !== undefined && r.sizeBytes !== null && r.sizeBytes > maxBytes) return false;
  return true;
}

/** 1 at the exact aspect, falling to 0 at a factor of 2 off (log scale, so wide and tall misses are symmetric). */
export function aspectFit(width: number, height: number, frame: StockFrame): number {
  const off = Math.abs(Math.log(width / height / FRAME_ASPECT[frame]));
  return Math.max(0, 1 - off / Math.LN2);
}

function resolutionScore(r: StockRendition): number {
  const short = Math.min(r.width, r.height);
  if (short >= 720 && short <= 1440) return 1;
  if (short < 720) return 0.5 * (short / 720);
  return 0.6;
}

function fpsScore(r: StockRendition): number {
  return r.fps === null || r.fps <= 30 ? 1 : 0.3;
}

function durationScore(sec: number): number {
  if (sec >= 6 && sec <= 20) return 1;
  if (sec < 6) return 0.6;
  return 0.8;
}

export function scoreRendition(r: StockRendition, frame: StockFrame): number {
  return 3 * aspectFit(r.width, r.height, frame) + resolutionScore(r) + 0.5 * fpsScore(r);
}

export function rankClips(candidates: readonly StockCandidate[], opts: RankOptions, seed: string): RankedClip[] {
  const ranked: Array<RankedClip & { tie: number }> = [];
  for (const c of candidates) {
    if (!(c.durationSec >= opts.needSec)) continue;
    let best: { r: StockRendition; s: number } | null = null;
    for (const r of c.renditions) {
      if (!renditionAcceptable(r, opts.maxBytes)) continue;
      const s = scoreRendition(r, opts.frame);
      // Equal rendition scores keep the smaller file (fewer bytes to download).
      if (!best || s > best.s + 1e-9 || (Math.abs(s - best.s) <= 1e-9 && r.width * r.height < best.r.width * best.r.height)) best = { r, s };
    }
    if (!best) continue;
    const score = Math.round((best.s + durationScore(c.durationSec)) * 1e6) / 1e6;
    const tie = mulberry32(hashSeed(`${seed}:${c.provider}:${c.providerId}`))();
    ranked.push({ candidate: c, rendition: best.r, score, tie });
  }
  ranked.sort((a, b) => b.score - a.score || a.tie - b.tie);
  return ranked.map(({ candidate, rendition, score }) => ({ candidate, rendition, score }));
}
