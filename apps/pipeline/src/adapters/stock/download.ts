import { createWriteStream } from 'node:fs';
import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pRetry, { AbortError } from 'p-retry';
import type { StockConfig } from '@eli5/core';
import { StockError, redactStock } from './common.js';

/**
 * T-03-29 (RESEARCH Pattern 6, mirrors fal.ts T-02-13): download one stock clip from a link a third
 * party chose. https only; the host must be on stock.allowedHosts for the request URL, every redirect
 * hop and the final res.url; content-length and streamed bytes are capped; the whole transfer has a
 * timeout; bytes land in <dest>.tmp and are renamed only when complete (rm on any failure).
 * No API key is ever sent to a file host.
 */

const MAX_REDIRECTS = 5;

export type DownloadCfg = Pick<StockConfig, 'allowedHosts' | 'maxDownloadBytes' | 'downloadTimeoutMs' | 'retries'>;

export interface DownloadDeps {
  fetch?: typeof fetch;
  retryMinTimeoutMs?: number;
  /**
   * Fake source only: a file:// URL inside this directory is copied instead of fetched. Callers pass
   * it only for provider 'fake'; without it every file:// URL is rejected.
   */
  localFileRoot?: string;
}

/** Exact host match, or a `*.suffix` entry matching any subdomain of suffix (never suffix itself). */
export function hostAllowed(hostname: string, allowedHosts: readonly string[]): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  return allowedHosts.some((entry) => {
    const e = entry.toLowerCase();
    if (e.startsWith('*.')) return h.endsWith(e.slice(1)) && h.length > e.length - 1;
    return h === e;
  });
}

const fail = (message: string): StockError => new StockError(redactStock(message), 'download');

/** Throws unless `raw` is an https URL on an allowlisted host. */
function checkUrl(raw: string, cfg: DownloadCfg, what: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw fail(`stock ${what} is not a valid URL`);
  }
  if (u.protocol !== 'https:') throw fail(`stock ${what} rejected (must be https, got ${u.protocol})`);
  if (!hostAllowed(u.hostname, cfg.allowedHosts)) throw fail(`stock ${what} rejected (host ${u.hostname} is not allowlisted)`);
  return u;
}

async function copyLocal(url: string, dest: string, root: string, cfg: DownloadCfg): Promise<void> {
  const file = path.resolve(fileURLToPath(url));
  const base = path.resolve(root);
  if (!file.startsWith(base + path.sep)) throw fail('stock local file is outside the fake stock folder');
  const size = (await stat(file)).size;
  if (size === 0 || size > cfg.maxDownloadBytes) throw fail(`stock local file has a bad size (${size} bytes)`);
  const tmp = `${dest}.tmp`;
  try {
    await copyFile(file, tmp);
    await rename(tmp, dest);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

/** Download `url` to `dest` (absolute path) under the guards above. Resolves with the byte count. */
export async function downloadClip(url: string, dest: string, cfg: DownloadCfg, deps: DownloadDeps = {}): Promise<number> {
  await mkdir(path.dirname(dest), { recursive: true });
  if (url.startsWith('file:')) {
    if (!deps.localFileRoot) throw fail('stock url rejected (must be https, got file:)');
    await copyLocal(url, dest, deps.localFileRoot, cfg);
    return (await stat(dest)).size;
  }
  checkUrl(url, cfg, 'url');

  const doFetch = deps.fetch ?? fetch;
  const tmp = `${dest}.tmp`;
  const deadline = AbortSignal.timeout(cfg.downloadTimeoutMs);

  /** Follow redirects by hand so every hop is checked before it is requested. */
  async function open(): Promise<Response> {
    let current = url;
    for (let hop = 0; ; hop++) {
      const res = await doFetch(current, { method: 'GET', redirect: 'manual', signal: deadline });
      // A fetch that followed redirects itself still reports where it ended up.
      if (res.url) checkUrl(res.url, cfg, 'redirect target');
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        if (hop >= MAX_REDIRECTS) throw new AbortError(fail('stock download followed too many redirects'));
        current = checkUrl(new URL(res.headers.get('location')!, current).href, cfg, 'redirect target').href;
        await res.body?.cancel();
        continue;
      }
      return res;
    }
  }

  try {
    return await pRetry(
      async () => {
        let res: Response;
        try {
          res = await open();
        } catch (e) {
          if (e instanceof StockError) throw new AbortError(e);
          if (e instanceof AbortError) throw e;
          if ((e as Error).name === 'TimeoutError') throw new AbortError(fail('stock download timed out'));
          throw fail(`stock download network error: ${(e as Error).message}`);
        }
        if (!res.ok) {
          await res.body?.cancel();
          if (res.status === 429 || res.status >= 500) throw fail(`stock download failed with HTTP ${res.status}`);
          throw new AbortError(fail(`stock download failed with HTTP ${res.status}`));
        }
        const declared = Number(res.headers.get('content-length'));
        if (Number.isFinite(declared) && declared > cfg.maxDownloadBytes) {
          await res.body?.cancel();
          throw new AbortError(fail(`stock clip is too large (${declared} bytes > ${cfg.maxDownloadBytes})`));
        }
        if (!res.body) throw new AbortError(fail('stock download returned no body'));
        let bytes = 0;
        const out = createWriteStream(tmp);
        try {
          const reader = res.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > cfg.maxDownloadBytes) {
              await reader.cancel();
              throw new AbortError(fail(`stock clip is too large (more than ${cfg.maxDownloadBytes} bytes)`));
            }
            if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()));
          }
        } catch (e) {
          if (e instanceof AbortError || e instanceof StockError) throw e;
          if ((e as Error).name === 'TimeoutError') throw new AbortError(fail('stock download timed out'));
          throw fail(`stock download interrupted: ${(e as Error).message}`);
        } finally {
          await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
        }
        if (bytes === 0) throw new AbortError(fail('stock download was empty'));
        await rename(tmp, dest);
        return bytes;
      },
      { retries: cfg.retries, minTimeout: deps.retryMinTimeoutMs ?? 1000, factor: 2 },
    );
  } catch (e) {
    await rm(tmp, { force: true });
    if (e instanceof StockError) throw e;
    throw fail(`stock download failed: ${(e as Error).message}`);
  }
}
