import pRetry, { AbortError } from 'p-retry';
import type { Notifier, NotifyEvent } from '@eli5/core';
import type { Logger } from '../../logger.js';

/**
 * D-13 / OPS-03: Telegram alerts with a plain fetch to the Bot API `sendMessage` (parse_mode HTML).
 * T-04-02-01: the bot token lives in the URL path, so no URL, request body or `err.cause` is ever
 * logged; every error string goes through redactTelegram. T-04-02-03: alert() never throws.
 */

const API_BASE = 'https://api.telegram.org';
const MAX_TEXT = 4096;
const MAX_LOG = 500;
const MAX_RETRY_AFTER_MS = 60_000;
const ELLIPSIS = '…';
const ICONS: Record<NotifyEvent['level'], string> = { info: '✅', warn: '⚠', error: '❌' };

type Env = Readonly<Record<string, string | undefined>>;

export interface TelegramSendResult {
  ok: boolean;
  status?: number;
  description?: string;
}

export type TelegramNotifier = Notifier & {
  /** Send raw text (HTML by default). Never throws; failures come back as `{ ok: false, ... }`. */
  send(text: string, html?: boolean): Promise<TelegramSendResult>;
};

export interface TelegramNotifierOptions {
  token: string;
  chatId: string;
  logger: Logger;
  env: Env;
  /** Injectable fetch (tests mock HTTP with it). */
  fetch?: typeof fetch;
  /** Injectable sleep for retry_after (tests make it instant). */
  sleep?: (ms: number) => Promise<void>;
  /** p-retry minTimeout (default 1000; tests shorten it). */
  retryMinTimeoutMs?: number;
  /** Per-request timeout (default 10 s). */
  timeoutMs?: number;
}

/** Escape the three characters Telegram HTML mode treats as markup (& first). */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Remove the token anywhere, any `/bot<x>/` path segment, and cap the length. */
export function redactTelegram(message: string, token: string): string {
  let out = message;
  if (token) out = out.split(token).join('[REDACTED]');
  out = out.replace(/\/bot[^/\s]+\//g, '/bot[REDACTED]/');
  return out.slice(0, MAX_LOG);
}

/** D-14: the Actions run link, only when all three GITHUB_* variables are set. */
function runUrl(env: Env): string | null {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id } = env;
  if (!server || !repo || !id) return null;
  return `${server}/${repo}/actions/runs/${id}`;
}

/** Cut escaped HTML to at most `max` chars (ellipsis included) without splitting an entity. */
function truncateEscaped(s: string, max: number): string {
  if (s.length <= max) return s;
  if (max <= 0) return '';
  const cut = s.slice(0, max - 1).replace(/&[a-z#0-9]*$/i, '');
  return cut + ELLIPSIS;
}

/**
 * HTML text for one event: bold icon + stage (+ job id), the message, then url, "Goes live:" and,
 * for warn/error inside Actions, "Run: <url>". Every interpolated value is escaped (T-04-02-02).
 * The total never exceeds 4096 chars; the message is truncated first.
 */
export function formatTelegram(event: NotifyEvent, env: Env): string {
  const header = `<b>${ICONS[event.level]} ${escapeHtml(event.stage)}</b>${event.jobId ? ` · job <code>${escapeHtml(event.jobId)}</code>` : ''}`;
  const tail: string[] = [];
  if (event.url) tail.push(escapeHtml(event.url));
  if (event.publishAt) tail.push(`Goes live: ${escapeHtml(event.publishAt)}`);
  const run = event.level === 'info' ? null : runUrl(env);
  if (run) tail.push(`Run: ${escapeHtml(run)}`);

  const fixed = [header, ...tail].join('\n').length + 1; // +1 for the newline before the message
  const message = truncateEscaped(escapeHtml(event.message), MAX_TEXT - fixed);
  const text = [header, message, ...tail].join('\n');
  return text.length <= MAX_TEXT ? text : truncateEscaped(text, MAX_TEXT);
}

/** Plain-text fallback for a parse error: drop tags, then unescape the entities we produce. */
function toPlain(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

interface TelegramResponse {
  ok?: boolean;
  description?: string;
  parameters?: { retry_after?: number };
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function createTelegramNotifier(opts: TelegramNotifierOptions): TelegramNotifier {
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? defaultSleep;
  const minTimeout = opts.retryMinTimeoutMs ?? 1000;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const log = opts.logger.child({ adapter: 'notify.telegram' });
  const endpoint = `${API_BASE}/bot${opts.token}/sendMessage`;
  const redact = (m: string): string => redactTelegram(m, opts.token);

  async function post(text: string, html: boolean): Promise<TelegramSendResult> {
    let last: TelegramSendResult = { ok: false };
    try {
      return await pRetry(
        async () => {
          let res: Response;
          try {
            res = await doFetch(endpoint, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                chat_id: opts.chatId,
                text,
                ...(html ? { parse_mode: 'HTML' } : {}),
                link_preview_options: { is_disabled: true },
              }),
              signal: AbortSignal.timeout(timeoutMs),
            });
          } catch (e) {
            const timedOut = (e as Error).name === 'TimeoutError';
            last = { ok: false, description: redact(`telegram ${timedOut ? 'timed out' : 'network error'}: ${(e as Error).message}`) };
            throw new Error(last.description);
          }
          let body: TelegramResponse = {};
          try {
            body = (await res.json()) as TelegramResponse;
          } catch {
            body = {};
          }
          if (res.ok && body.ok === true) return { ok: true } satisfies TelegramSendResult;
          const description = redact(body.description ?? (res.ok ? 'invalid response from Telegram' : `HTTP ${res.status}`));
          last = { ok: false, status: res.status, description };
          if (res.status === 429) {
            const after = Number(body.parameters?.retry_after);
            if (Number.isFinite(after) && after > 0) await sleep(Math.min(after * 1000, MAX_RETRY_AFTER_MS));
            throw new Error(description);
          }
          if (res.status >= 500) throw new Error(description);
          throw new AbortError(description);
        },
        { retries: 3, factor: 2, minTimeout },
      );
    } catch {
      return last;
    }
  }

  async function send(text: string, html = true): Promise<TelegramSendResult> {
    try {
      const res = await post(text, html);
      if (!res.ok && html && res.status === 400 && /can't parse entities/i.test(res.description ?? '')) {
        // T-04-02-02: a markup Telegram rejects is resent once as plain text.
        return await post(toPlain(text), false);
      }
      return res;
    } catch (e) {
      return { ok: false, description: redact(`telegram send failed: ${(e as Error).message}`) };
    }
  }

  return {
    send,
    async alert(event: NotifyEvent): Promise<void> {
      try {
        const res = await send(formatTelegram(event, opts.env));
        if (!res.ok) log.warn({ status: res.status, description: res.description }, 'telegram alert failed');
      } catch {
        // never throw out of alert()
      }
    },
  };
}

/** D-13: a Telegram notifier only when both TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are non-empty. */
export function telegramFromEnv(env: Env, logger: Logger): TelegramNotifier | null {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return null;
  return createTelegramNotifier({ token, chatId, logger, env });
}
