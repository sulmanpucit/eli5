import { z } from 'zod';

/** RESEARCH Pattern 6 / A1: hosts clip files may come from (a leading `*.` matches any subdomain). */
export const DEFAULT_STOCK_HOSTS = ['cdn.pixabay.com', 'videos.pexels.com', 'player.vimeo.com', '*.vimeocdn.com'] as const;

/**
 * VID-03 / D-07..D-09: stock cutaway footage. 'fake' (default) needs no keys (FND-01); 'real' searches
 * Pexels then Pixabay and needs PEXELS_API_KEY and PIXABAY_API_KEY (env only, never in config).
 * 'off' = no cutaways (every beat plays its animated scene); use it for real runs without stock keys,
 * since a real publisher refuses fake stock (WR-05).
 */
export const StockConfigSchema = z.object({
  provider: z.enum(['real', 'fake', 'off']).default('fake'),
  /** Results asked for per search (Pexels caps at 80, Pixabay needs 3-200). */
  perPage: z.number().int().min(3).max(80).default(15),
  /** Pixabay terms: responses are cached 24 h (also polite for Pexels). */
  cacheMaxAgeMs: z.number().int().positive().default(86_400_000),
  maxDownloadBytes: z.number().int().positive().default(60 * 1024 * 1024),
  downloadTimeoutMs: z.number().int().positive().default(60_000),
  requestTimeoutMs: z.number().int().positive().default(15_000),
  /** p-retry retries for 429/5xx/network. */
  retries: z.number().int().nonnegative().default(3),
  /** D-08: longest cutaway and the largest share of the video's beats that may be cutaways. */
  maxCutawaySec: z.number().positive().default(5),
  maxCutawayShare: z.number().positive().max(1).default(0.6),
  allowedHosts: z.array(z.string().min(1)).min(1).default([...DEFAULT_STOCK_HOSTS]),
});
export type StockConfig = z.infer<typeof StockConfigSchema>;
