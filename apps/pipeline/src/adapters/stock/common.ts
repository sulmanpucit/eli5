import pRetry, { AbortError } from 'p-retry';
import type { z } from 'zod';
import type { StockConfig } from '@eli5/core';
import type { Repo } from '../../db/repo.js';
import type { Logger } from '../../logger.js';

/**
 * Shared plumbing for the Pexels and Pixabay adapters (mirrors adapters/tts/fal.ts):
 * HTTP classification, bounded retries with Retry-After, the 24 h DB cache and key redaction.
 * T-03-28 / Pitfall 7: Pixabay puts its key in the query string, so no error message may carry a raw URL.
 */

export type StockErrorKind = 'auth' | 'transient' | 'bad_response' | 'download' | 'unknown';

export class StockError extends Error {
  override name = 'StockError';
  constructor(
    message: string,
    readonly kind: StockErrorKind,
  ) {
    super(message);
  }
}

const MAX_MESSAGE = 500;
const MAX_RETRY_AFTER_MS = 60_000;
const MAX_QUERY_CHARS = 100;

/**
 * Remove anything secret-looking from a message and cap its length: the raw key anywhere, every
 * `key=` query value, and the query string of every URL (a URL keeps only origin + path, plus a
 * `key=[REDACTED]` marker when it had a key).
 */
export function redactStock(message: string, apiKey?: string): string {
  let out = message;
  if (apiKey) out = out.split(apiKey).join('[REDACTED]');
  out = out.replace(/https?:\/\/[^\s"'<>]+/gi, (raw) => {
    try {
      const u = new URL(raw);
      const hadKey = u.searchParams.has('key');
      const rest = u.search && !(hadKey && u.searchParams.size === 1) ? '&[query]' : '';
      return `${u.origin}${u.pathname}${hadKey ? `?key=[REDACTED]${rest}` : u.search ? '?[query]' : ''}`;
    } catch {
      return '[url]';
    }
  });
  out = out.replace(/(\bkey=)(?!\[REDACTED\])[^&\s"'<>]*/gi, '$1[REDACTED]');
  return out.slice(0, MAX_MESSAGE);
}

/** Cache key and search text: lower case, letters/digits/spaces only, single spaces, at most 100 chars. */
export function normalizeQuery(query: string): string {
  return query
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_QUERY_CHARS)
    .trim();
}

export const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface StockHttpDeps {
  apiKey: string;
  logger: Logger;
  repo: Pick<Repo, 'stockCache'>;
  /** Injectable fetch (tests mock HTTP with it). */
  fetch?: typeof fetch;
  /** p-retry minTimeout (default 1000; tests shorten it). */
  retryMinTimeoutMs?: number;
  /** Injectable sleep for Retry-After (tests make it instant). */
  sleep?: (ms: number) => Promise<void>;
}

export interface StockHttp {
  /** Validated response for (provider, normalized query): the 24 h cache first, else one fetch + cache put. */
  cachedGet<T>(queryNorm: string, url: string, init: RequestInit, schema: z.ZodType<T>): Promise<T>;
  err(message: string, kind: StockErrorKind): StockError;
}

export function createStockHttp(
  provider: 'pexels' | 'pixabay',
  keyName: string,
  cfg: Pick<StockConfig, 'cacheMaxAgeMs' | 'requestTimeoutMs' | 'retries'>,
  deps: StockHttpDeps,
): StockHttp {
  const doFetch = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const minTimeout = deps.retryMinTimeoutMs ?? 1000;
  const log = deps.logger.child({ adapter: `stock.${provider}` });
  const err = (message: string, kind: StockErrorKind): StockError => new StockError(redactStock(message, deps.apiKey), kind);

  async function httpError(res: Response): Promise<Error> {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 200);
    } catch {
      detail = '';
    }
    if (res.status === 401 || res.status === 403) return new AbortError(err(`${provider} auth failed: check ${keyName}`, 'auth'));
    if (res.status === 429 || res.status >= 500) {
      const retryAfter = Number(res.headers.get('retry-after'));
      if (Number.isFinite(retryAfter) && retryAfter > 0) await sleep(Math.min(retryAfter * 1000, MAX_RETRY_AFTER_MS));
      return err(`${provider} search failed with HTTP ${res.status}: ${detail}`, 'transient');
    }
    return new AbortError(err(`${provider} search failed with HTTP ${res.status}: ${detail}`, 'unknown'));
  }

  async function fetchJson(url: string, init: RequestInit): Promise<unknown> {
    try {
      return await pRetry(
        async () => {
          try {
            const res = await doFetch(url, { ...init, method: 'GET', signal: AbortSignal.timeout(cfg.requestTimeoutMs) });
            if (!res.ok) throw await httpError(res);
            return await res.json();
          } catch (e) {
            if (e instanceof AbortError || e instanceof StockError) throw e;
            const timedOut = (e as Error).name === 'TimeoutError';
            throw err(`${provider} search ${timedOut ? 'timed out' : 'network error'}: ${(e as Error).message}`, 'transient');
          }
        },
        { retries: cfg.retries, minTimeout, factor: 2 },
      );
    } catch (e) {
      if (e instanceof StockError) throw e;
      throw err(`${provider} search failed: ${(e as Error).message}`, 'unknown');
    }
  }

  return {
    err,
    async cachedGet<T>(queryNorm: string, url: string, init: RequestInit, schema: z.ZodType<T>): Promise<T> {
      const cached = await deps.repo.stockCache.get(provider, queryNorm, cfg.cacheMaxAgeMs);
      if (cached !== null) {
        try {
          const hit = schema.safeParse(JSON.parse(cached));
          if (hit.success) {
            log.info({ provider, query: queryNorm, cache: 'hit' }, 'stock search');
            return hit.data;
          }
        } catch {
          // A corrupt cache row is refetched below.
        }
      }
      log.info({ provider, query: queryNorm, cache: 'miss' }, 'stock search');
      const parsed = schema.safeParse(await fetchJson(url, init));
      if (!parsed.success) throw err(`${provider} search returned an unexpected response`, 'bad_response');
      await deps.repo.stockCache.put(provider, queryNorm, JSON.stringify(parsed.data));
      return parsed.data;
    },
  };
}
