import { z } from 'zod';
import type { StockCandidate, StockConfig, StockSource } from '@eli5/core';
import { createStockHttp, normalizeQuery, type StockHttpDeps } from './common.js';

/**
 * VID-03 / RESEARCH Pattern 6: Pexels video search, portrait only, plain fetch (no `pexels` package).
 * T-03-28: the key goes only in the Authorization header, never in a URL or a log line.
 * Terms: 200 req/h, credit "when possible" (attribution is recorded per clip in stock_clips).
 */

const SEARCH_URL = 'https://api.pexels.com/v1/videos/search';

const PexelsFileSchema = z.object({
  id: z.number().nullish(),
  quality: z.string().nullish(),
  file_type: z.string(),
  width: z.number().nullish(),
  height: z.number().nullish(),
  fps: z.number().nullish(),
  link: z.string().url(),
  size: z.number().nullish(),
});

export const PexelsResponseSchema = z.object({
  videos: z.array(
    z.object({
      id: z.number(),
      url: z.string().url(),
      duration: z.number(),
      user: z.object({ name: z.string(), url: z.string().nullish() }),
      video_files: z.array(PexelsFileSchema),
    }),
  ),
});
export type PexelsResponse = z.infer<typeof PexelsResponseSchema>;

export function mapPexels(res: PexelsResponse): StockCandidate[] {
  return res.videos.map((v) => ({
    provider: 'pexels' as const,
    providerId: String(v.id),
    pageUrl: v.url,
    author: v.user.name,
    authorUrl: v.user.url ?? null,
    license: 'pexels-license',
    durationSec: v.duration,
    renditions: v.video_files.map((f) => ({
      url: f.link,
      width: f.width ?? 0,
      height: f.height ?? 0,
      fps: f.fps ?? null,
      fileType: f.quality === 'hls' ? 'application/x-mpegURL' : f.file_type,
      sizeBytes: f.size ?? null,
    })),
  }));
}

export function createPexelsSource(cfg: StockConfig, deps: StockHttpDeps): StockSource {
  const http = createStockHttp('pexels', 'PEXELS_API_KEY', cfg, deps);
  return {
    provider: 'pexels',
    async search(query) {
      const q = normalizeQuery(query);
      if (q === '') return [];
      const params = new URLSearchParams({ query: q, orientation: 'portrait', size: 'medium', per_page: String(cfg.perPage) });
      const res = await http.cachedGet(q, `${SEARCH_URL}?${params.toString()}`, { headers: { Authorization: deps.apiKey } }, PexelsResponseSchema);
      return mapPexels(res);
    },
  };
}
