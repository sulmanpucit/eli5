import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FalTtsConfigSchema, TtsError, type FalTtsConfig } from '@eli5/core';
import { createFalTtsProvider, redactFal } from '../src/adapters/tts/fal.js';
import { silent } from './helpers/deps.js';

const KEY = 'sk-test-SECRET';
const TEXT = 'Why is the sky blue? Not green.';
const SUBMIT_URL = 'https://queue.fal.run/elevenlabs/tts/eleven-v4';
const STATUS_URL = 'https://queue.fal.run/elevenlabs/tts/requests/req-1/status';
const RESPONSE_URL = 'https://queue.fal.run/elevenlabs/tts/requests/req-1';
const AUDIO_URL = 'https://v3.fal.media/files/abc/narration.mp3';
const AUDIO = Buffer.from('ID3 fake mp3 bytes');

/** fal-shaped character timings for `text`, split into 2 chunks mid-word. */
function chunksFor(text: string) {
  const chars = [...text];
  const st = chars.map((_, i) => i * 0.05);
  const en = chars.map((_, i) => i * 0.05 + 0.05);
  const cut = Math.floor(chars.length / 2) + 1;
  return [
    { characters: chars.slice(0, cut), character_start_times_seconds: st.slice(0, cut), character_end_times_seconds: en.slice(0, cut) },
    { characters: chars.slice(cut), character_start_times_seconds: st.slice(cut), character_end_times_seconds: en.slice(cut) },
  ];
}

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  signal: AbortSignal | null;
}

type Handler = (call: Call) => Response | Promise<Response>;

const json = (v: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', ...headers } });

interface Routes {
  submit?: Handler[];
  status?: Handler[];
  result?: Handler[];
  audio?: Handler[];
}

/** Routes by URL; each route plays its queue, repeating the last handler. */
function mockFal(routes: Routes = {}) {
  const calls: Call[] = [];
  const queues = {
    submit: routes.submit ?? [() => json({ request_id: 'req-1', status_url: STATUS_URL, response_url: RESPONSE_URL })],
    status: routes.status ?? [() => json({ status: 'IN_QUEUE' }), () => json({ status: 'IN_PROGRESS' }), () => json({ status: 'COMPLETED' })],
    result: routes.result ?? [() => json({ audio: { url: AUDIO_URL, content_type: 'audio/mpeg' }, timestamps: chunksFor(TEXT) })],
    audio: routes.audio ?? [() => new Response(AUDIO, { status: 200, headers: { 'content-length': String(AUDIO.length) } })],
  };
  const idx = { submit: 0, status: 0, result: 0, audio: 0 };
  const pick = (k: keyof typeof queues, call: Call) => {
    const q = queues[k];
    const h = q[Math.min(idx[k], q.length - 1)]!;
    idx[k]++;
    return h(call);
  };
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>));
    const call: Call = { url, method: init?.method ?? 'GET', headers, body: init?.body ? JSON.parse(String(init.body)) : null, signal: init?.signal ?? null };
    calls.push(call);
    if (call.method === 'POST' && url === SUBMIT_URL) return pick('submit', call);
    if (url.endsWith('/status')) return pick('status', call);
    if (url.includes('queue.fal.run') && url.includes('/requests/')) return pick('result', call);
    return pick('audio', call);
  }) as typeof fetch;
  return { fetchFn, calls, count: (k: 'submit' | 'status' | 'result' | 'audio') => idx[k] };
}

function cfg(over: Partial<FalTtsConfig> = {}): FalTtsConfig {
  return FalTtsConfigSchema.parse({ provider: 'fal', pollIntervalMs: 1, ...over });
}

function captureLogger() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  return { logger: pino({ level: 'trace' }, stream), lines };
}

describe('fal TTS adapter (AUD-01, AUD-02, D-01..D-04)', () => {
  let out: string;
  beforeEach(async () => {
    out = await mkdtemp(path.join(os.tmpdir(), 'eli5-fal-'));
  });
  afterEach(async () => {
    await rm(out, { recursive: true, force: true });
  });

  const provider = (m: ReturnType<typeof mockFal>, c: FalTtsConfig = cfg(), logger = silent) =>
    createFalTtsProvider(c, { apiKey: KEY, logger, fetch: m.fetchFn, retryMinTimeoutMs: 1, sleep: async () => {} });

  it('submits Chris with timestamps, polls status_url, fetches response_url and downloads the audio atomically', async () => {
    const m = mockFal();
    const res = await provider(m).synthesize({ text: TEXT, outDir: out });

    const submit = m.calls[0]!;
    expect(submit.method).toBe('POST');
    expect(submit.url).toBe(SUBMIT_URL);
    expect(submit.headers.Authorization).toBe(`Key ${KEY}`);
    expect(submit.body).toMatchObject({ text: TEXT, voice: 'Chris', timestamps: true, output_format: 'mp3_44100_128' });
    expect(m.calls.filter((c) => c.url === STATUS_URL)).toHaveLength(3);
    expect(m.calls.filter((c) => c.url === RESPONSE_URL)).toHaveLength(1);
    const dl = m.calls.find((c) => c.url === AUDIO_URL)!;
    expect(dl.headers.Authorization).toBeUndefined();

    expect(res).toMatchObject({ provider: 'fal', voice: 'Chris', audioFile: 'narration.raw.mp3', requestId: 'req-1', chars: TEXT.length });
    expect(res.estimatedCostUsd).toBeCloseTo((TEXT.length * 0.08) / 1000, 9);
    expect(res.captions.map((c) => c.text)).toEqual(['Why', ' is', ' the', ' sky', ' blue?', ' Not', ' green.']);
    expect(readFileSync(path.join(out, 'narration.raw.mp3'))).toEqual(AUDIO);
    expect((await readdir(out)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('falls back to the OpenAPI status path when submit returns no status_url (Pitfall 10)', async () => {
    const m = mockFal({ submit: [() => json({ request_id: 'req-9' })] });
    await provider(m).synthesize({ text: TEXT, outDir: out });
    expect(m.calls.some((c) => c.url === 'https://queue.fal.run/elevenlabs/tts/eleven-v4/requests/req-9/status')).toBe(true);
    expect(m.calls.some((c) => c.url === 'https://queue.fal.run/elevenlabs/tts/eleven-v4/requests/req-9')).toBe(true);
  });

  it('retries a 503 and succeeds', async () => {
    const m = mockFal({
      submit: [() => json({ detail: 'busy' }, 503), () => json({ request_id: 'req-1', status_url: STATUS_URL, response_url: RESPONSE_URL })],
    });
    const res = await provider(m).synthesize({ text: TEXT, outDir: out });
    expect(res.requestId).toBe('req-1');
    expect(m.count('submit')).toBe(2);
  });

  it('401 → TtsError kind auth after exactly one submit', async () => {
    const m = mockFal({ submit: [() => json({ detail: 'bad key' }, 401)] });
    const e = await provider(m).synthesize({ text: TEXT, outDir: out }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(TtsError);
    expect((e as TtsError).kind).toBe('auth');
    expect((e as TtsError).message).toMatch(/fal auth failed: check FAL_KEY/);
    expect(m.count('submit')).toBe(1);
  });

  it('422 content_policy_violation → TtsError kind content_policy, no retry', async () => {
    const m = mockFal({ submit: [() => json({ detail: [{ type: 'content_policy_violation' }] }, 422)] });
    const e = await provider(m).synthesize({ text: TEXT, outDir: out }).catch((x: unknown) => x);
    expect((e as TtsError).kind).toBe('content_policy');
    expect(m.count('submit')).toBe(1);
  });

  it('a validation 422 (unknown voice) → TtsError kind unknown, not content_policy (WR-04)', async () => {
    const m = mockFal({
      submit: [() => json({ detail: [{ loc: ['body', 'voice'], msg: 'Input should be a valid voice', type: 'enum' }] }, 422)],
    });
    const e = await provider(m).synthesize({ text: TEXT, outDir: out }).catch((x: unknown) => x);
    expect((e as TtsError).kind).toBe('unknown');
    expect(m.count('submit')).toBe(1);
  });

  it('a stalled status call times out and is retried as transient (WR-05)', async () => {
    const hang: Handler = (call) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = call.signal;
        if (!signal) return; // would hang forever without a timeout
        signal.addEventListener('abort', () => reject(signal.reason as Error));
      });
    const m = mockFal({ status: [hang, () => json({ status: 'COMPLETED' })] });
    const res = await provider(m, cfg({ requestTimeoutMs: 20 })).synthesize({ text: TEXT, outDir: out });
    expect(res.requestId).toBe('req-1');
    expect(m.count('status')).toBe(2);
    expect(m.calls.every((c) => c.signal instanceof AbortSignal)).toBe(true);
  });

  it('a stalled download body times out (WR-05)', async () => {
    const stalled = (call: Call) =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(4));
            call.signal?.addEventListener('abort', () => c.error(call.signal!.reason));
          },
        }),
      );
    const m = mockFal({ audio: [stalled] });
    const e = await provider(m, cfg({ downloadTimeoutMs: 20, retries: 1 })).synthesize({ text: TEXT, outDir: out }).catch((x: unknown) => x);
    expect((e as TtsError).kind).toBe('transient');
    expect(m.count('audio')).toBe(2);
    expect(await readdir(out)).toEqual([]);
  });

  it('a network error on the paid submit POST is not retried (WR-10)', async () => {
    const m = mockFal({ submit: [() => Promise.reject(new TypeError('fetch failed')), () => json({ request_id: 'req-1', status_url: STATUS_URL, response_url: RESPONSE_URL })] });
    const e = await provider(m).synthesize({ text: TEXT, outDir: out }).catch((x: unknown) => x);
    expect((e as TtsError).kind).toBe('transient');
    expect(m.count('submit')).toBe(1);
  });

  it('persistent 5xx → TtsError kind transient after the configured retries', async () => {
    const m = mockFal({ submit: [() => json({}, 502)] });
    const e = await provider(m, cfg({ retries: 2 })).synthesize({ text: TEXT, outDir: out }).catch((x: unknown) => x);
    expect((e as TtsError).kind).toBe('transient');
    expect(m.count('submit')).toBe(3);
  });

  for (const bad of ['http://v3.fal.media/x.mp3', 'https://evil.example.com/x.mp3', 'https://fal.media.evil.com/x.mp3']) {
    it(`rejects audio url ${bad} (T-02-13)`, async () => {
      const m = mockFal({ result: [() => json({ audio: { url: bad }, timestamps: chunksFor(TEXT) })] });
      const e = await provider(m).synthesize({ text: TEXT, outDir: out }).catch((x: unknown) => x);
      expect((e as TtsError).kind).toBe('download');
      expect(m.count('audio')).toBe(0);
    });
  }

  it('rejects a download whose content-length exceeds the cap', async () => {
    const m = mockFal({ audio: [() => new Response(Buffer.alloc(64), { headers: { 'content-length': '64' } })] });
    const e = await provider(m, cfg({ maxDownloadBytes: 32 })).synthesize({ text: TEXT, outDir: out }).catch((x: unknown) => x);
    expect((e as TtsError).kind).toBe('download');
    expect(existsSync(path.join(out, 'narration.raw.mp3'))).toBe(false);
  });

  it('rejects a download whose streamed bytes exceed the cap (no content-length)', async () => {
    const big = () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(20));
            c.enqueue(new Uint8Array(20));
            c.close();
          },
        }),
      );
    const m = mockFal({ audio: [big] });
    const e = await provider(m, cfg({ maxDownloadBytes: 32 })).synthesize({ text: TEXT, outDir: out }).catch((x: unknown) => x);
    expect((e as TtsError).kind).toBe('download');
    expect(await readdir(out)).toEqual([]);
  });

  it('missing timestamps → one fresh generation, then TtsError kind timings', async () => {
    const m = mockFal({ result: [() => json({ audio: { url: AUDIO_URL }, timestamps: null })] });
    const e = await provider(m).synthesize({ text: TEXT, outDir: out }).catch((x: unknown) => x);
    expect((e as TtsError).kind).toBe('timings');
    expect(m.count('submit')).toBe(2);
  });

  it('a timing mismatch on the first take is regenerated once and then succeeds', async () => {
    const m = mockFal({
      result: [
        () => json({ audio: { url: AUDIO_URL }, timestamps: chunksFor('Why is the sea blue? Not green.') }),
        () => json({ audio: { url: AUDIO_URL }, timestamps: chunksFor(TEXT) }),
      ],
    });
    const res = await provider(m).synthesize({ text: TEXT, outDir: out });
    expect(res.captions).toHaveLength(7);
    expect(m.count('submit')).toBe(2);
    // WR-10: both generations are billed.
    expect(res.estimatedCostUsd).toBeCloseTo((2 * TEXT.length * 0.08) / 1000, 9);
  });

  it('rejects text over 5000 characters before calling fal', async () => {
    const m = mockFal();
    await expect(provider(m).synthesize({ text: 'a '.repeat(2600), outDir: out })).rejects.toBeInstanceOf(TtsError);
    expect(m.calls).toHaveLength(0);
  });

  it('never puts the key or a fal.media URL into errors or logs (T-02-12)', async () => {
    const leaky = () => json({ detail: `Key ${KEY} failed at ${AUDIO_URL}` }, 500);
    const { logger, lines } = captureLogger();
    const m = mockFal({ submit: [leaky] });
    const e = await provider(m, cfg({ retries: 1 }), logger).synthesize({ text: TEXT, outDir: out }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(TtsError);
    const msg = (e as Error).message;
    expect(msg).not.toContain(KEY);
    expect(msg).not.toContain('fal.media');

    // Success path logs: only requestId / chars / duration / cost.
    const ok = mockFal();
    await provider(ok, cfg(), logger).synthesize({ text: TEXT, outDir: out });
    const all = lines.join('\n');
    expect(all).not.toContain(KEY);
    expect(all).not.toContain('fal.media');
    expect(all).toContain('req-1');
  });

  it('redactFal strips Key values and media links', () => {
    expect(redactFal(`Authorization: Key abc123 url https://x.fal.media/a?b=c`)).toBe('Authorization: Key [REDACTED] url [media-url]');
  });
});
