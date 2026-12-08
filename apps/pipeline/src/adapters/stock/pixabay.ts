import { z } from 'zod';
import type { StockCandidate, StockConfig, StockRendition, StockSource } from '@eli5/core';
import { createStockHttp, normalizeQuery, type StockHttpDeps } from './common.js';

/**
 * VID-03 / RESEARCH Pattern 6: Pixabay video search (plain fetch). No orientation filter exists, so
 * ranking picks by frame. Terms: 100 req/60 s, responses cached 24 h (repo.stockCache), files are
 * downloaded, never hotlinked. safesearch=true (brand/logo licence caveat).
 * T-03-28 / Pitfall 7: the key travels in the query string, so every error goes through redactStock
 * and logs carry only {provider, query}.
 */

const SEARCH_URL = 'https://pixabay.com/api/videos/';
/** Pixabay accepts 3-200; 20 gives ranking enough landscape and portrait choice. */
const MIN_PER_PAGE = 20;

const PixabayFileSchema = z.object({
  url: z.string(),
  width: z.number(),
  height: z.number(),
  size: z.number().nullish(),
});

export const PixabayResponseSchema = z.object({
  hits: z.array(
    z.object({
      id: z.number(),
      pageURL: z.string().url(),
      duration: z.number(),
      user: z.string(),
      user_id: z.number().nullish(),
      videos: z.object({
        large: PixabayFileSchema.nullish(),
        medium: PixabayFileSchema.nullish(),
        small: PixabayFileSchema.nullish(),
        tiny: PixabayFileSchema.nullish(),
      }),
    }),
  ),
});
export type PixabayResponse = z.infer<typeof PixabayResponseSchema>;

export function mapPixabay(res: PixabayResponse): StockCandidate[] {
  return res.hits.map((h) => {
    const renditions: StockRendition[] = [];
    for (const f of [h.videos.large, h.videos.medium, h.videos.small, h.videos.tiny]) {
      // Pixabay returns an empty url and 0 size when a rendition does not exist.
      if (!f || f.url === '' || f.width <= 0 || f.height <= 0) continue;
      renditions.push({ url: f.url, width: f.width, height: f.height, fps: null, fileType: 'video/mp4', sizeBytes: f.size ?? null });
    }
    return {
      provider: 'pixabay' as const,
      providerId: String(h.id),
      pageUrl: h.pageURL,
      author: h.user,
      authorUrl: h.user_id ? `https://pixabay.com/users/${encodeURIComponent(h.user)}-${h.user_id}/` : null,
      license: 'pixabay-content-license',
      durationSec: h.duration,
      renditions,
    };
  });
}

export function createPixabaySource(cfg: StockConfig, deps: StockHttpDeps): StockSource {
  const http = createStockHttp('pixabay', 'PIXABAY_API_KEY', cfg, deps);
  return {
    provider: 'pixabay',
    async search(query) {
      const q = normalizeQuery(query);
      if (q === '') return [];
      const params = new URLSearchParams({
        key: deps.apiKey,
        q,
        safesearch: 'true',
        per_page: String(Math.max(MIN_PER_PAGE, cfg.perPage)),
        video_type: 'film',
      });
      const res = await http.cachedGet(q, `${SEARCH_URL}?${params.toString()}`, {}, PixabayResponseSchema);
      return mapPixabay(res);
    },
  };
}
