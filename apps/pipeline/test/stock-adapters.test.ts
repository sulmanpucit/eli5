import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StockConfigSchema, type StockCandidate, type StockConfig, type StockRendition } from '@eli5/core';
import { ConfigError, loadConfig } from '../src/config.js';
import { StockError, normalizeQuery, redactStock } from '../src/adapters/stock/common.js';
import { downloadClip, hostAllowed } from '../src/adapters/stock/download.js';
import { FAKE_STOCK_DIR, createFakeStockSource } from '../src/adapters/stock/fake.js';
import { createStockSources } from '../src/adapters/stock/index.js';
import { createPexelsSource } from '../src/adapters/stock/pexels.js';
import { createPixabaySource } from '../src/adapters/stock/pixabay.js';
import { aspectFit, rankClips } from '../src/stages/stock-rank.js';
import { stockSearch } from '../src/stock-search.js';
import type { AdapterDeps } from '../src/adapters/deps.js';
import { repoRoot, silent } from './helpers/deps.js';

const PEXELS_KEY = 'pexels-SECRET-123';
const PIXABAY_KEY = 'pixabay-SECRET-456';
const cfg: StockConfig = StockConfigSchema.parse({});

const json = (v: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', ...headers } });

interface Call {
  url: string;
  headers: Record<string, string>;
  redirect: string | undefined;
}

/** Plays `handlers` in order (repeating the last one) and records every call. */
function mockFetch(handlers: Array<(url: string) => Response | Promise<Response>>) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()), redirect: init?.redirect });
    const h = handlers[Math.min(calls.length - 1, handlers.length - 1)]!;
    return h(url);
  }) as typeof fetch;
  return { fn, calls };
}

/** In-memory stand-in for repo.stockCache with controllable ages. */
function memCache() {
  const rows = new Map<string, { json: string; at: number }>();
  const puts: string[] = [];
  return {
    rows,
    puts,
    stockCache: {
      async get(provider: string, q: string, maxAgeMs: number) {
        const r = rows.get(`${provider}|${q}`);
        if (!r) return null;
        return Date.now() - r.at <= maxAgeMs ? r.json : null;
      },
      async put(provider: string, q: string, responseJson: string) {
        puts.push(`${provider}|${q}`);
        rows.set(`${provider}|${q}`, { json: responseJson, at: Date.now() });
      },
    },
  };
}

const pexelsBody = {
  videos: [
    {
      id: 101,
      url: 'https://www.pexels.com/video/ocean-101/',
      duration: 12,
      user: { name: 'Ana', url: 'https://www.pexels.com/@ana' },
      video_files: [
        { id: 1, quality: 'hd', file_type: 'video/mp4', width: 1080, height: 1920, fps: 25, link: 'https://videos.pexels.com/video-files/101/hd.mp4' },
        { id: 2, quality: 'hls', file_type: 'video/mp4', width: null, height: null, fps: null, link: 'https://player.vimeo.com/external/101.m3u8' },
      ],
    },
  ],
};

const pixabayBody = {
  hits: [
    {
      id: 202,
      pageURL: 'https://pixabay.com/videos/waves-202/',
      duration: 15,
      user: 'Bo',
      user_id: 7,
      videos: {
        large: { url: '', width: 0, height: 0, size: 0 },
        medium: { url: 'https://cdn.pixabay.com/video/202/medium.mp4', width: 1280, height: 720, size: 4_000_000 },
        small: { url: 'https://cdn.pixabay.com/video/202/small.mp4', width: 960, height: 540, size: 2_000_000 },
        tiny: { url: 'https://cdn.pixabay.com/video/202/tiny.mp4', width: 640, height: 360, size: 900_000 },
      },
    },
  ],
};

const fast = { retryMinTimeoutMs: 1, sleep: async () => {} };

describe('Pexels source', () => {
  it('searches portrait/medium with the key in the Authorization header and maps attribution', async () => {
    const cache = memCache();
    const m = mockFetch([() => json(pexelsBody)]);
    const src = createPexelsSource(cfg, { apiKey: PEXELS_KEY, logger: silent, repo: cache, fetch: m.fn, ...fast });
    const out = await src.search('Ocean  Waves & "sand"', { frame: 'phone', minSec: 5 });
    expect(m.calls).toHaveLength(1);
    const u = new URL(m.calls[0]!.url);
    expect(u.origin + u.pathname).toBe('https://api.pexels.com/v1/videos/search');
    expect(u.searchParams.get('query')).toBe('ocean waves sand');
    expect(u.searchParams.get('orientation')).toBe('portrait');
    expect(u.searchParams.get('size')).toBe('medium');
    expect(u.searchParams.get('per_page')).toBe('15');
    expect(m.calls[0]!.url).not.toContain(PEXELS_KEY);
    expect(m.calls[0]!.headers.authorization).toBe(PEXELS_KEY);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ provider: 'pexels', providerId: '101', author: 'Ana', authorUrl: 'https://www.pexels.com/@ana', durationSec: 12 });
    expect(out[0]!.renditions[1]!.fileType).toBe('application/x-mpegURL');
  });

  it('aborts on 401 without retrying and names the variable', async () => {
    const m = mockFetch([() => json({ error: 'nope' }, 401)]);
    const src = createPexelsSource(cfg, { apiKey: PEXELS_KEY, logger: silent, repo: memCache(), fetch: m.fn, ...fast });
    const e = await src.search('ocean', { frame: 'phone', minSec: 5 }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(StockError);
    expect((e as StockError).kind).toBe('auth');
    expect((e as StockError).message).toMatch(/PEXELS_API_KEY/);
    expect((e as StockError).message).not.toContain(PEXELS_KEY);
    expect(m.calls).toHaveLength(1);
  });

  it('aborts on 403 too', async () => {
    const m = mockFetch([() => json({}, 403)]);
    const src = createPexelsSource(cfg, { apiKey: PEXELS_KEY, logger: silent, repo: memCache(), fetch: m.fn, ...fast });
    await expect(src.search('ocean', { frame: 'phone', minSec: 5 })).rejects.toThrow(/auth failed/);
    expect(m.calls).toHaveLength(1);
  });

  it('honours Retry-After on 429 (capped) and retries 5xx with backoff', async () => {
    const slept: number[] = [];
    const m = mockFetch([() => json({}, 429, { 'retry-after': '2' }), () => json({}, 503), () => json(pexelsBody)]);
    const src = createPexelsSource(cfg, {
      apiKey: PEXELS_KEY,
      logger: silent,
      repo: memCache(),
      fetch: m.fn,
      retryMinTimeoutMs: 1,
      sleep: async (ms) => void slept.push(ms),
    });
    const out = await src.search('ocean', { frame: 'phone', minSec: 5 });
    expect(out).toHaveLength(1);
    expect(m.calls).toHaveLength(3);
    expect(slept).toEqual([2000]);
  });

  it('caps a huge Retry-After at 60 s', async () => {
    const slept: number[] = [];
    const m = mockFetch([() => json({}, 429, { 'retry-after': '9999' }), () => json(pexelsBody)]);
    const src = createPexelsSource(cfg, { apiKey: PEXELS_KEY, logger: silent, repo: memCache(), fetch: m.fn, retryMinTimeoutMs: 1, sleep: async (ms) => void slept.push(ms) });
    await src.search('ocean', { frame: 'phone', minSec: 5 });
    expect(slept).toEqual([60_000]);
  });
});

describe('Pixabay source', () => {
  it('searches with safesearch, per_page 20 and film, and maps only real renditions', async () => {
    const m = mockFetch([() => json(pixabayBody)]);
    const src = createPixabaySource(cfg, { apiKey: PIXABAY_KEY, logger: silent, repo: memCache(), fetch: m.fn, ...fast });
    const out = await src.search('ocean waves', { frame: 'window', minSec: 5 });
    const u = new URL(m.calls[0]!.url);
    expect(u.origin + u.pathname).toBe('https://pixabay.com/api/videos/');
    expect(u.searchParams.get('q')).toBe('ocean waves');
    expect(u.searchParams.get('safesearch')).toBe('true');
    expect(u.searchParams.get('per_page')).toBe('20');
    expect(u.searchParams.get('video_type')).toBe('film');
    expect(u.searchParams.get('key')).toBe(PIXABAY_KEY);
    expect(out[0]!.renditions.map((r) => r.width)).toEqual([1280, 960, 640]);
    expect(out[0]).toMatchObject({ provider: 'pixabay', providerId: '202', author: 'Bo', authorUrl: 'https://pixabay.com/users/Bo-7/' });
  });

  it('redacts the key from an error message that carries the request URL', async () => {
    const m = mockFetch([
      (url) => {
        throw new TypeError(`fetch failed for ${url}`);
      },
    ]);
    const src = createPixabaySource({ ...cfg, retries: 1 }, { apiKey: PIXABAY_KEY, logger: silent, repo: memCache(), fetch: m.fn, ...fast });
    const e = (await src.search('ocean', { frame: 'window', minSec: 5 }).catch((x: unknown) => x)) as StockError;
    expect(e).toBeInstanceOf(StockError);
    expect(e.message).toContain('key=[REDACTED]');
    expect(e.message).not.toContain(PIXABAY_KEY);
    expect(e.message).not.toContain('q=ocean');
    expect(m.calls).toHaveLength(2);
  });
});

describe('redactStock', () => {
  it('strips the raw key, key= values and URL query strings, and caps length', () => {
    const msg = `boom https://pixabay.com/api/videos/?key=abc123&q=x token abc123 also key=zzz and https://cdn.example/a.mp4?sig=s3cret`;
    const out = redactStock(msg, 'abc123');
    expect(out).not.toContain('abc123');
    expect(out).not.toContain('zzz');
    expect(out).not.toContain('s3cret');
    expect(out).toContain('https://pixabay.com/api/videos/?key=[REDACTED]');
    expect(redactStock('x'.repeat(2000)).length).toBe(500);
  });

  it('normalizes queries for the cache key', () => {
    expect(normalizeQuery('  Ocean   WAVES!! ')).toBe('ocean waves');
  });
});

describe('24 h search cache (both providers)', () => {
  it('reuses a fresh cached response without fetching, and refetches a stale one', async () => {
    for (const [make, body, provider] of [
      [(f: typeof fetch, repo: ReturnType<typeof memCache>) => createPexelsSource(cfg, { apiKey: PEXELS_KEY, logger: silent, repo, fetch: f, ...fast }), pexelsBody, 'pexels'],
      [(f: typeof fetch, repo: ReturnType<typeof memCache>) => createPixabaySource(cfg, { apiKey: PIXABAY_KEY, logger: silent, repo, fetch: f, ...fast }), pixabayBody, 'pixabay'],
    ] as const) {
      const cache = memCache();
      const m = mockFetch([() => json(body)]);
      const src = make(m.fn, cache);
      await src.search('Ocean waves', { frame: 'phone', minSec: 5 });
      await src.search('ocean   waves', { frame: 'phone', minSec: 5 });
      expect(m.calls).toHaveLength(1);
      expect(cache.puts).toEqual([`${provider}|ocean waves`]);
      // Age the row past 24 h: the next search fetches again and re-puts.
      cache.rows.get(`${provider}|ocean waves`)!.at = Date.now() - cfg.cacheMaxAgeMs - 1000;
      const again = await src.search('ocean waves', { frame: 'phone', minSec: 5 });
      expect(again).toHaveLength(1);
      expect(m.calls).toHaveLength(2);
      expect(cache.puts).toHaveLength(2);
    }
  });
});

const rend = (over: Partial<StockRendition> = {}): StockRendition => ({
  url: 'https://videos.pexels.com/x.mp4',
  width: 1080,
  height: 1920,
  fps: 30,
  fileType: 'video/mp4',
  sizeBytes: null,
  ...over,
});
const cand = (id: string, over: Partial<StockCandidate> = {}): StockCandidate => ({
  provider: 'pexels',
  providerId: id,
  pageUrl: `https://www.pexels.com/video/${id}/`,
  author: 'A',
  authorUrl: null,
  license: 'pexels-license',
  durationSec: 10,
  renditions: [rend()],
  ...over,
});

describe('rankClips (D-09, no AI judging)', () => {
  it('prefers the aspect that fits the frame', () => {
    const portrait = cand('p');
    const landscape = cand('l', { renditions: [rend({ width: 1280, height: 960 })] });
    expect(rankClips([landscape, portrait], { frame: 'phone', needSec: 5 }, 's')[0]!.candidate.providerId).toBe('p');
    expect(rankClips([portrait, landscape], { frame: 'window', needSec: 5 }, 's')[0]!.candidate.providerId).toBe('l');
    const square = cand('q', { renditions: [rend({ width: 1080, height: 1080 })] });
    expect(rankClips([portrait, landscape, square], { frame: 'polaroid', needSec: 5 }, 's')[0]!.candidate.providerId).toBe('q');
    expect(aspectFit(1080, 1920, 'phone')).toBeCloseTo(1);
  });

  it('rejects clips shorter than needed and prefers 6-20 s', () => {
    const short = cand('short', { durationSec: 3 });
    const ok = cand('ok', { durationSec: 5 });
    const ideal = cand('ideal', { durationSec: 12 });
    const ranked = rankClips([short, ok, ideal], { frame: 'phone', needSec: 4 }, 's');
    expect(ranked.map((r) => r.candidate.providerId)).toEqual(['ideal', 'ok']);
  });

  it('rejects non-mp4 and HLS renditions and picks a 720-1440 short side at <= 30 fps', () => {
    const hlsOnly = cand('hls', { renditions: [rend({ url: 'https://player.vimeo.com/x.m3u8' }), rend({ fileType: 'application/x-mpegURL' })] });
    const webm = cand('webm', { renditions: [rend({ fileType: 'video/webm' })] });
    const multi = cand('multi', {
      renditions: [rend({ width: 2160, height: 3840, fps: 60 }), rend({ width: 720, height: 1280, fps: 30 }), rend({ width: 360, height: 640 })],
    });
    const ranked = rankClips([hlsOnly, webm, multi], { frame: 'phone', needSec: 5 }, 's');
    expect(ranked).toHaveLength(1);
    expect(ranked[0]!.rendition.width).toBe(720);
    const fps60 = cand('f60', { renditions: [rend({ fps: 60 })] });
    expect(rankClips([fps60, cand('f30')], { frame: 'phone', needSec: 5 }, 's')[0]!.candidate.providerId).toBe('f30');
  });

  it('rejects renditions over the byte cap', () => {
    const big = cand('big', { renditions: [rend({ sizeBytes: 100_000_000 })] });
    expect(rankClips([big], { frame: 'phone', needSec: 5, maxBytes: 60_000_000 }, 's')).toHaveLength(0);
  });

  it('breaks ties with the seed, independent of input order', () => {
    const list = ['a', 'b', 'c', 'd', 'e'].map((id) => cand(id));
    const order = (seed: string, l: StockCandidate[]) => rankClips(l, { frame: 'phone', needSec: 5 }, seed).map((r) => r.candidate.providerId);
    expect(order('job-1', list)).toEqual(order('job-1', [...list].reverse()));
    const seeds = ['job-1', 'job-2', 'job-3', 'job-4', 'job-5'].map((s) => order(s, list).join(''));
    expect(new Set(seeds).size).toBeGreaterThan(1);
  });
});

describe('downloadClip guard (T-03-29)', () => {
  let tmp: string;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-stock-dl-'));
  });
  afterAll(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });
  const dcfg = { ...cfg, retries: 1, maxDownloadBytes: 1000 };
  const bytes = (n: number, headers: Record<string, string> = {}) => new Response(new Uint8Array(n).fill(7), { status: 200, headers });
  const noTmp = async () => expect((await readdir(tmp)).filter((f) => f.endsWith('.tmp'))).toEqual([]);

  it('matches the host allowlist exactly or by *. suffix', () => {
    expect(hostAllowed('cdn.pixabay.com', cfg.allowedHosts)).toBe(true);
    expect(hostAllowed('vod-progressive.akamaized.net', cfg.allowedHosts)).toBe(false);
    expect(hostAllowed('gcs-vimeo.vimeocdn.com', cfg.allowedHosts)).toBe(true);
    expect(hostAllowed('vimeocdn.com', cfg.allowedHosts)).toBe(false);
    expect(hostAllowed('evilvimeocdn.com', cfg.allowedHosts)).toBe(false);
    expect(hostAllowed('cdn.pixabay.com.evil.net', cfg.allowedHosts)).toBe(false);
  });

  it('downloads an allowlisted https clip atomically', async () => {
    const m = mockFetch([() => bytes(500, { 'content-length': '500' })]);
    const dest = path.join(tmp, 'ok.mp4');
    expect(await downloadClip('https://cdn.pixabay.com/video/1.mp4', dest, dcfg, { fetch: m.fn, retryMinTimeoutMs: 1 })).toBe(500);
    expect((await readFile(dest)).length).toBe(500);
    expect(m.calls[0]!.redirect).toBe('manual');
    expect(m.calls[0]!.headers.authorization).toBeUndefined();
    await noTmp();
  });

  it('rejects http and non-allowlisted hosts without fetching', async () => {
    const m = mockFetch([() => bytes(10)]);
    await expect(downloadClip('http://cdn.pixabay.com/v.mp4', path.join(tmp, 'a.mp4'), dcfg, { fetch: m.fn })).rejects.toThrow(/https/);
    await expect(downloadClip('https://169.254.169.254/latest', path.join(tmp, 'a.mp4'), dcfg, { fetch: m.fn })).rejects.toThrow(/not allowlisted/);
    expect(m.calls).toHaveLength(0);
  });

  it('rejects a redirect (Location hop) to a host off the allowlist', async () => {
    const m = mockFetch([() => new Response(null, { status: 302, headers: { location: 'https://evil.example/x.mp4' } })]);
    await expect(downloadClip('https://videos.pexels.com/v.mp4', path.join(tmp, 'r1.mp4'), dcfg, { fetch: m.fn })).rejects.toThrow(/evil\.example is not allowlisted/);
    expect(m.calls).toHaveLength(1);
    await noTmp();
  });

  it('follows an allowlisted redirect hop', async () => {
    const m = mockFetch([
      () => new Response(null, { status: 302, headers: { location: 'https://gcs.vimeocdn.com/x.mp4' } }),
      () => bytes(100),
    ]);
    expect(await downloadClip('https://player.vimeo.com/v.mp4', path.join(tmp, 'r2.mp4'), dcfg, { fetch: m.fn })).toBe(100);
    expect(m.calls.map((c) => new URL(c.url).hostname)).toEqual(['player.vimeo.com', 'gcs.vimeocdn.com']);
  });

  it('rejects a final res.url (fetch followed the redirect itself) off the allowlist', async () => {
    const m = mockFetch([
      () => {
        const res = bytes(100);
        Object.defineProperty(res, 'url', { value: 'https://evil.example/landed.mp4' });
        return res;
      },
    ]);
    const dest = path.join(tmp, 'r3.mp4');
    await expect(downloadClip('https://videos.pexels.com/v.mp4', dest, dcfg, { fetch: m.fn })).rejects.toThrow(/not allowlisted/);
    expect(existsSync(dest)).toBe(false);
    await noTmp();
  });

  it('aborts when the declared size is over the cap', async () => {
    const m = mockFetch([() => bytes(10, { 'content-length': '5000' })]);
    const dest = path.join(tmp, 'big1.mp4');
    await expect(downloadClip('https://cdn.pixabay.com/v.mp4', dest, dcfg, { fetch: m.fn })).rejects.toThrow(/too large/);
    expect(m.calls).toHaveLength(1);
    expect(existsSync(dest)).toBe(false);
    await noTmp();
  });

  it('aborts when the streamed bytes pass the cap and leaves no .tmp', async () => {
    const m = mockFetch([() => bytes(5000)]);
    const dest = path.join(tmp, 'big2.mp4');
    await expect(downloadClip('https://cdn.pixabay.com/v.mp4', dest, dcfg, { fetch: m.fn })).rejects.toThrow(/too large/);
    expect(existsSync(dest)).toBe(false);
    await noTmp();
  });

  it('retries a 5xx and aborts a 404', async () => {
    const m = mockFetch([() => new Response('x', { status: 502 }), () => bytes(50)]);
    expect(await downloadClip('https://cdn.pixabay.com/v.mp4', path.join(tmp, 'r5.mp4'), dcfg, { fetch: m.fn, retryMinTimeoutMs: 1 })).toBe(50);
    const n = mockFetch([() => new Response('x', { status: 404 })]);
    await expect(downloadClip('https://cdn.pixabay.com/v.mp4', path.join(tmp, 'r6.mp4'), dcfg, { fetch: n.fn, retryMinTimeoutMs: 1 })).rejects.toThrow(/404/);
    expect(n.calls).toHaveLength(1);
  });

  it('rejects file:// unless a local root is given, and anything outside that root', async () => {
    const root = path.join(tmp, 'fake-root');
    await mkdir(root, { recursive: true });
    const inside = path.join(root, 'c.mp4');
    await writeFile(inside, 'clip');
    const url = pathToFileURL(inside).href;
    await expect(downloadClip(url, path.join(tmp, 'f1.mp4'), dcfg)).rejects.toThrow(/https/);
    await expect(downloadClip(pathToFileURL(path.join(tmp, 'ok.mp4')).href, path.join(tmp, 'f2.mp4'), dcfg, { localFileRoot: root })).rejects.toThrow(/outside/);
    expect(await downloadClip(url, path.join(tmp, 'f3.mp4'), dcfg, { localFileRoot: root })).toBe(4);
  });
});

describe('createStockSources factory and the fake source', () => {
  let tmp: string;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-stock-'));
  });
  afterAll(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  const depsFor = (env: Record<string, string | undefined>): AdapterDeps => {
    const config = loadConfig({ root: repoRoot, env: { ELI5_RUNS_DIR: path.join(tmp, 'runs'), ...env } });
    return { config, logger: silent, env, repo: memCache() as unknown as AdapterDeps['repo'] };
  };

  it('defaults to fake and needs no keys', () => {
    const d = depsFor({});
    expect(d.config.stock.provider).toBe('fake');
    expect(createStockSources(d.config.stock, d).map((s) => s.provider)).toEqual(['fake']);
  });

  it('off returns no sources and needs no keys (WR-05)', () => {
    const d = depsFor({ ELI5_STOCK_PROVIDER: 'off' });
    expect(d.config.stock.provider).toBe('off');
    expect(createStockSources(d.config.stock, d)).toEqual([]);
  });

  it('real fails naming the missing variable, never a value', () => {
    const noPexels = depsFor({ ELI5_STOCK_PROVIDER: 'real', PIXABAY_API_KEY: PIXABAY_KEY });
    const a = () => createStockSources(noPexels.config.stock, noPexels);
    expect(a).toThrow(ConfigError);
    expect(a).toThrow(/PEXELS_API_KEY/);
    const noPixabay = depsFor({ ELI5_STOCK_PROVIDER: 'real', PEXELS_API_KEY: PEXELS_KEY });
    const b = () => createStockSources(noPixabay.config.stock, noPixabay);
    expect(b).toThrow(/PIXABAY_API_KEY/);
    try {
      b();
    } catch (e) {
      expect((e as Error).message).not.toContain(PEXELS_KEY);
    }
    const both = depsFor({ ELI5_STOCK_PROVIDER: 'real', PEXELS_API_KEY: PEXELS_KEY, PIXABAY_API_KEY: PIXABAY_KEY });
    expect(createStockSources(both.config.stock, both).map((s) => s.provider)).toEqual(['pexels', 'pixabay']);
  });

  it('fake search returns a generated local clip that ranks, reports and copies', async () => {
    const runsDir = path.join(tmp, 'runs');
    const src = createFakeStockSource({ runsDir });
    const report = await stockSearch([src], { query: 'ocean waves', frame: 'window', needSec: 5 });
    expect(report.errors).toEqual([]);
    expect(report.candidates).toHaveLength(1);
    expect(report.candidates[0]).toMatchObject({ rank: 1, provider: 'fake', rendition: { host: 'local-file', width: 720, height: 1280 } });
    expect(JSON.stringify(report)).not.toMatch(/key=/);
    const [c] = await src.search('anything', { frame: 'phone', minSec: 5 });
    const dest = path.join(tmp, 'clip.mp4');
    const n = await downloadClip(c!.renditions[0]!.url, dest, cfg, { localFileRoot: path.join(runsDir, FAKE_STOCK_DIR) });
    expect(n).toBeGreaterThan(1000);
  }, 60_000);

  it('stockSearch reports a failing source (redacted) and keeps the others', async () => {
    const failing = {
      provider: 'pixabay' as const,
      search: async () => {
        throw new StockError(redactStock(`boom https://pixabay.com/api/videos/?key=${PIXABAY_KEY}`, PIXABAY_KEY), 'transient');
      },
    };
    const ok = { provider: 'pexels' as const, search: async () => [cand('ok')] };
    const report = await stockSearch([ok, failing], { query: 'ocean', frame: 'phone', needSec: 5 });
    expect(report.candidates).toHaveLength(1);
    expect(report.errors).toEqual([{ provider: 'pixabay', kind: 'transient', message: expect.stringContaining('key=[REDACTED]') }]);
    expect(JSON.stringify(report)).not.toContain(PIXABAY_KEY);
  });
});
