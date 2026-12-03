import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import pRetry, { AbortError } from 'p-retry';
import { z } from 'zod';
import {
  FalTimestampChunkSchema,
  TtsError,
  alignCaptionsToScript,
  foldCharTimings,
  type FalTtsConfig,
  type TtsErrorKind,
  type TtsProvider,
  type TtsResult,
} from '@eli5/core';
import type { Logger } from '../../logger.js';

/**
 * D-01..D-04 / AUD-01, AUD-02 (RESEARCH Pattern 7): ElevenLabs v4 voice Chris through fal.ai's queue API.
 *   submit (POST queue.fal.run/<model>) -> poll the returned status_url -> GET response_url ->
 *   download audio.url (https, *.fal.media, size-capped) -> fold character timings -> assert 1:1 vs script.
 * D-03: there is no fallback voice or provider. Retries are bounded; a missing/mismatched timing set gets
 * one fresh generation, then the take fails (never published without timings, D-20).
 * T-02-12 / Pitfall 11: the key is only ever sent in the Authorization header; error messages redact
 * `Key <value>` and media URLs, and logs carry only requestId, chars, duration and cost.
 */

const QUEUE_BASE = 'https://queue.fal.run';
const AUDIO_FILE = 'narration.raw.mp3';
const MAX_TEXT_CHARS = 5000;
const MAX_MESSAGE = 500;
const MAX_RETRY_AFTER_MS = 60_000;
/** WR-04: a 422 body that identifies a content/moderation refusal (vs. a request validation error). */
const CONTENT_POLICY_422 = /content[_ ]?policy|moderation|content[_ ]?violation|unsafe[_ ]?content|flagged/i;

export interface FalTtsDeps {
  apiKey: string;
  logger: Logger;
  /** Injectable fetch (tests mock HTTP with it). */
  fetch?: typeof fetch;
  /** p-retry minTimeout (default 2000; tests shorten it). */
  retryMinTimeoutMs?: number;
  /** Injectable sleep for polling and Retry-After (tests make it instant). */
  sleep?: (ms: number) => Promise<void>;
}

const SubmitSchema = z.object({
  request_id: z.string().min(1),
  status_url: z.string().url().nullish(),
  response_url: z.string().url().nullish(),
});

const StatusSchema = z.object({
  status: z.string(),
  error: z.unknown().optional(),
  error_type: z.string().nullish(),
});

const ResultSchema = z.object({
  audio: z.object({
    url: z.string().url(),
    content_type: z.string().nullish(),
    file_size: z.number().nullish(),
  }),
  timestamps: z.array(FalTimestampChunkSchema).nullish(),
});

/** Strip anything secret-looking (the key, `Key <value>`, fal media links) and cap the length. */
export function redactFal(message: string, apiKey?: string): string {
  let out = message;
  if (apiKey) out = out.split(apiKey).join('[REDACTED]');
  return out
    .replace(/Key\s+\S+/g, 'Key [REDACTED]')
    .replace(/https?:\/\/[^\s"'<>]*fal\.media[^\s"'<>]*/gi, '[media-url]')
    .slice(0, MAX_MESSAGE);
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function createFalTtsProvider(cfg: FalTtsConfig, deps: FalTtsDeps): TtsProvider {
  const doFetch = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const log = deps.logger.child({ adapter: 'tts.fal' });
  const minTimeout = deps.retryMinTimeoutMs ?? 2000;
  const authHeaders = { Authorization: `Key ${deps.apiKey}` };
  const err = (message: string, kind: TtsErrorKind): TtsError => new TtsError(redactFal(message, deps.apiKey), kind);

  /** Classify a non-2xx response: auth / content policy abort, 429 and 5xx retry. */
  async function httpError(res: Response, what: string): Promise<Error> {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 300);
    } catch {
      detail = '';
    }
    if (res.status === 401 || res.status === 403) return new AbortError(err('fal auth failed: check FAL_KEY', 'auth'));
    if (res.status === 422) {
      // WR-04: fal (FastAPI) also uses 422 for request validation (unknown voice, bad output_format,
      // a model schema change). Only a body naming a content/moderation error is the script's fault;
      // anything else is 'unknown' (D-03: slot skipped, topic handed back, never rejected).
      const kind: TtsErrorKind = CONTENT_POLICY_422.test(detail) ? 'content_policy' : 'unknown';
      const label = kind === 'content_policy' ? 'fal rejected the text' : 'fal rejected the request';
      return new AbortError(err(`${label} (${what} 422): ${detail}`, kind));
    }
    if (res.status === 429 || res.status >= 500) {
      const retryAfter = Number(res.headers.get('retry-after'));
      if (Number.isFinite(retryAfter) && retryAfter > 0) await sleep(Math.min(retryAfter * 1000, MAX_RETRY_AFTER_MS));
      return err(`fal ${what} failed with HTTP ${res.status}: ${detail}`, 'transient');
    }
    return new AbortError(err(`fal ${what} failed with HTTP ${res.status}: ${detail}`, 'unknown'));
  }

  /**
   * One HTTP call with bounded retries for 429/5xx/network errors. WR-10: `retryNetwork: false` (the
   * paid, non-idempotent submit POST) does not retry a network error or timeout, because the request
   * may already have queued a generation whose response was lost.
   */
  async function withRetry<T>(what: string, fn: () => Promise<T>, opts: { retryNetwork?: boolean } = {}): Promise<T> {
    try {
      return await pRetry(
        async () => {
          try {
            return await fn();
          } catch (e) {
            if (e instanceof AbortError || e instanceof TtsError) throw e;
            // Network failure (fetch TypeError, WR-05 TimeoutError etc.): retryable.
            const timedOut = (e as Error).name === 'TimeoutError';
            const netErr = err(`fal ${what} ${timedOut ? 'timed out' : 'network error'}: ${(e as Error).message}`, 'transient');
            if (opts.retryNetwork === false) throw new AbortError(netErr);
            throw netErr;
          }
        },
        { retries: cfg.retries, minTimeout, factor: 2 },
      );
    } catch (e) {
      if (e instanceof TtsError) throw e;
      throw err(`fal ${what} failed: ${(e as Error).message}`, 'transient');
    }
  }

  async function getJson(url: string, what: string): Promise<unknown> {
    return withRetry(what, async () => {
      const res = await doFetch(url, { method: 'GET', headers: authHeaders, signal: AbortSignal.timeout(cfg.requestTimeoutMs) });
      if (!res.ok) throw await httpError(res, what);
      return res.json();
    });
  }

  async function submit(text: string): Promise<z.infer<typeof SubmitSchema>> {
    const body: Record<string, unknown> = {
      text,
      voice: cfg.voice,
      timestamps: true,
      output_format: cfg.outputFormat,
      apply_text_normalization: 'auto',
    };
    if (cfg.stability !== undefined) body.stability = cfg.stability;
    if (cfg.similarityBoost !== undefined) body.similarity_boost = cfg.similarityBoost;
    if (cfg.seed !== undefined) body.seed = cfg.seed;
    const json = await withRetry('submit', async () => {
      const res = await doFetch(`${QUEUE_BASE}/${cfg.model}`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(cfg.requestTimeoutMs),
      });
      if (!res.ok) throw await httpError(res, 'submit');
      return res.json();
    }, { retryNetwork: false });
    const parsed = SubmitSchema.safeParse(json);
    if (!parsed.success) throw err('fal submit returned an unexpected response', 'unknown');
    return parsed.data;
  }

  /** Pitfall 10: poll the status_url fal returned; the OpenAPI path is only a fallback. */
  async function waitForCompletion(statusUrl: string): Promise<void> {
    const deadline = Date.now() + cfg.pollTimeoutMs;
    for (;;) {
      const st = StatusSchema.safeParse(await getJson(statusUrl, 'status'));
      if (!st.success) throw err('fal status returned an unexpected response', 'unknown');
      if (st.data.status === 'COMPLETED') {
        if (st.data.error) {
          const type = st.data.error_type ?? '';
          const kind: TtsErrorKind = /content_policy/i.test(type) ? 'content_policy' : 'transient';
          throw err(`fal request completed with an error (${type || 'unknown'})`, kind);
        }
        return;
      }
      if (Date.now() >= deadline) throw err(`fal request did not complete within ${cfg.pollTimeoutMs} ms`, 'transient');
      await sleep(cfg.pollIntervalMs);
    }
  }

  /** T-02-13: https + *.fal.media only, size-capped on content-length and on the streamed bytes. */
  async function download(url: string, outDir: string): Promise<void> {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw err('fal audio url is not a valid URL', 'download');
    }
    if (u.protocol !== 'https:' || !u.hostname.endsWith('.fal.media')) {
      throw err(`fal audio url rejected (must be https on *.fal.media, got ${u.protocol}//${u.hostname})`, 'download');
    }
    const final = path.join(outDir, AUDIO_FILE);
    const tmp = `${final}.tmp`;
    await withRetry('download', async () => {
      // No Authorization header: the key never goes to the media host.
      // WR-05: the signal also aborts a stalled body read (reader.read() rejects).
      const res = await doFetch(url, { method: 'GET', signal: AbortSignal.timeout(cfg.downloadTimeoutMs) });
      if (!res.ok) {
        if (res.status >= 500 || res.status === 429) throw err(`fal audio download failed with HTTP ${res.status}`, 'transient');
        throw new AbortError(err(`fal audio download failed with HTTP ${res.status}`, 'download'));
      }
      const declared = Number(res.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > cfg.maxDownloadBytes) {
        throw new AbortError(err(`fal audio is too large (${declared} bytes > ${cfg.maxDownloadBytes})`, 'download'));
      }
      if (!res.body) throw new AbortError(err('fal audio download returned no body', 'download'));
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
            throw new AbortError(err(`fal audio is too large (more than ${cfg.maxDownloadBytes} bytes)`, 'download'));
          }
          if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()));
        }
      } finally {
        await new Promise<void>((resolve, reject) => out.end((e?: Error | null) => (e ? reject(e) : resolve())));
      }
      if (bytes === 0) throw new AbortError(err('fal audio download was empty', 'download'));
    }).catch(async (e: unknown) => {
      await rm(tmp, { force: true });
      throw e;
    });
    if ((await stat(tmp)).size === 0) throw err('fal audio download was empty', 'download');
    await rename(tmp, final);
  }

  /** One generation: submit, wait, fetch the result, download, fold + align. */
  async function generate(text: string, outDir: string): Promise<{ captions: TtsResult['captions']; requestId: string }> {
    const sub = await submit(text);
    const requestId = sub.request_id;
    const statusUrl = sub.status_url ?? `${QUEUE_BASE}/${cfg.model}/requests/${requestId}/status`;
    const responseUrl = sub.response_url ?? `${QUEUE_BASE}/${cfg.model}/requests/${requestId}`;
    await waitForCompletion(statusUrl);
    const result = ResultSchema.safeParse(await getJson(responseUrl, 'result'));
    if (!result.success) throw err('fal result returned an unexpected response', 'unknown');
    await download(result.data.audio.url, outDir);

    const chunks = result.data.timestamps;
    if (!chunks || chunks.length === 0) throw err(`fal returned no timestamps (request ${requestId})`, 'timings');
    const captions = alignCaptionsToScript(foldCharTimings(chunks), text);
    if (captions.length === 0) throw err(`fal returned empty timestamps (request ${requestId})`, 'timings');
    return { captions, requestId };
  }

  return {
    async synthesize({ text, outDir }): Promise<TtsResult> {
      if (text.length > MAX_TEXT_CHARS) throw err(`narration is ${text.length} characters (fal limit ${MAX_TEXT_CHARS})`, 'unknown');
      await mkdir(outDir, { recursive: true });
      const started = Date.now();
      let generations = 0;
      for (;;) {
        generations++;
        try {
          const { captions, requestId } = await generate(text, outDir);
          const chars = text.length;
          // WR-10: every generation is billed, including a take regenerated for unusable timings.
          const estimatedCostUsd = Math.round(((chars * generations * cfg.costPer1kChars) / 1000) * 1e6) / 1e6;
          log.info({ requestId, chars, durationMs: Date.now() - started, estimatedCostUsd, generations }, 'fal narration ready');
          return { provider: 'fal', voice: cfg.voice, audioFile: AUDIO_FILE, captions, chars, estimatedCostUsd, requestId };
        } catch (e) {
          // D-20: missing or mismatched timings get exactly one fresh generation.
          if (e instanceof TtsError && e.kind === 'timings' && generations < 2) {
            log.warn({ generations, kind: e.kind }, 'fal take had unusable timings; generating once more');
            continue;
          }
          if (e instanceof TtsError) throw new TtsError(redactFal(e.message, deps.apiKey), e.kind);
          throw err(`fal TTS failed: ${(e as Error).message}`, 'unknown');
        }
      }
    },
  };
}
