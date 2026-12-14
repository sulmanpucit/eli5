import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';
import type { Notifier, NotifyEvent } from '@eli5/core';
import { createCompositeNotifier } from '../src/adapters/notify/composite.js';
import {
  createTelegramNotifier,
  escapeHtml,
  formatTelegram,
  redactTelegram,
  telegramFromEnv,
} from '../src/adapters/notify/telegram.js';

const TOKEN = '123456:ABC-secret-token';
const CHAT = '987654';
const RUN_ENV = { GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'owner/eli5', GITHUB_RUN_ID: '42' };
const RUN_URL = 'https://github.com/owner/eli5/actions/runs/42';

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

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function mockFetch(responders: Array<() => Response | Promise<Response>>) {
  let i = 0;
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const r = responders[Math.min(i, responders.length - 1)]!;
    i += 1;
    return r();
  });
}

function make(fetchFn: ReturnType<typeof mockFetch>, env: Record<string, string | undefined> = {}) {
  const { logger, lines } = captureLogger();
  const sleep = vi.fn(async (_ms: number) => {});
  const tg = createTelegramNotifier({ token: TOKEN, chatId: CHAT, logger, env, fetch: fetchFn as unknown as typeof fetch, sleep, retryMinTimeoutMs: 1 });
  return { tg, lines, sleep };
}

const bodyOf = (f: ReturnType<typeof mockFetch>, call = 0) => JSON.parse(String(f.mock.calls[call]![1]!.body)) as Record<string, unknown>;

describe('formatTelegram (D-13, D-14)', () => {
  it('escapes &, < and > in message, stage and jobId', () => {
    expect(escapeHtml('a & <b> c')).toBe('a &amp; &lt;b&gt; c');
    const text = formatTelegram({ level: 'info', stage: 'qa<gate>', message: 'Why do <cats> & dogs?', jobId: 'j&1' }, {});
    expect(text).toContain('qa&lt;gate&gt;');
    expect(text).toContain('Why do &lt;cats&gt; &amp; dogs?');
    expect(text).toContain('<code>j&amp;1</code>');
    expect(text.startsWith('<b>✅ ')).toBe(true);
  });

  it('caps the text at 4096 chars with an ellipsis marker', () => {
    const text = formatTelegram({ level: 'error', stage: 'upload', message: '<'.repeat(5000) }, RUN_ENV);
    expect(text.length).toBeLessThanOrEqual(4096);
    expect(text).toContain('…');
    expect(text).toContain(`Run: ${RUN_URL}`);
    expect(text).not.toMatch(/&[a-z]*…/); // never cuts an entity in half
  });

  it('adds the Actions run link to error/warn events only when all GITHUB_* vars are set', () => {
    expect(formatTelegram({ level: 'error', stage: 'upload', message: 'x' }, RUN_ENV)).toContain(`Run: ${RUN_URL}`);
    expect(formatTelegram({ level: 'warn', stage: 'upload', message: 'x' }, RUN_ENV)).toContain(`Run: ${RUN_URL}`);
    expect(formatTelegram({ level: 'info', stage: 'upload', message: 'x' }, RUN_ENV)).not.toContain('Run:');
    expect(formatTelegram({ level: 'error', stage: 'upload', message: 'x' }, { ...RUN_ENV, GITHUB_RUN_ID: undefined })).not.toContain('Run:');
  });

  it('puts url on its own line and publishAt as "Goes live:"', () => {
    const ev: NotifyEvent = { level: 'info', stage: 'publish', message: 'done', url: 'https://youtu.be/abc', publishAt: '2026-12-15T15:00:00.000Z' };
    const lines = formatTelegram(ev, {}).split('\n');
    expect(lines).toContain('https://youtu.be/abc');
    expect(lines).toContain('Goes live: 2026-12-15T15:00:00.000Z');
  });
});

describe('createTelegramNotifier (OPS-03)', () => {
  it('POSTs JSON to sendMessage with parse_mode HTML and returns ok true', async () => {
    const f = mockFetch([() => json({ ok: true, result: {} })]);
    const { tg } = make(f);
    await expect(tg.send('<b>hi</b>')).resolves.toEqual({ ok: true });
    expect(String(f.mock.calls[0]![0])).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(f.mock.calls[0]![1]!.method).toBe('POST');
    expect(bodyOf(f)).toMatchObject({ chat_id: CHAT, text: '<b>hi</b>', parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
  });

  it('waits retry_after seconds on 429 and then retries', async () => {
    const f = mockFetch([() => json({ ok: false, description: 'Too Many Requests', parameters: { retry_after: 2 } }, 429), () => json({ ok: true })]);
    const { tg, sleep } = make(f);
    await expect(tg.send('x')).resolves.toEqual({ ok: true });
    expect(sleep).toHaveBeenCalledWith(2000);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('caps a huge retry_after at 60 s', async () => {
    const f = mockFetch([() => json({ ok: false, parameters: { retry_after: 9999 } }, 429), () => json({ ok: true })]);
    const { tg, sleep } = make(f);
    await tg.send('x');
    expect(sleep).toHaveBeenCalledWith(60_000);
  });

  it('retries a 500 and gives up on a 403 without retrying', async () => {
    const f500 = mockFetch([() => json({ ok: false }, 500), () => json({ ok: true })]);
    await expect(make(f500).tg.send('x')).resolves.toEqual({ ok: true });
    expect(f500).toHaveBeenCalledTimes(2);

    const f403 = mockFetch([() => json({ ok: false, description: 'Forbidden: bot was blocked by the user' }, 403)]);
    await expect(make(f403).tg.send('x')).resolves.toEqual({ ok: false, status: 403, description: 'Forbidden: bot was blocked by the user' });
    expect(f403).toHaveBeenCalledTimes(1);
  });

  it('resends once as plain text when Telegram cannot parse the HTML entities', async () => {
    const f = mockFetch([
      () => json({ ok: false, description: "Bad Request: can't parse entities: unclosed tag" }, 400),
      () => json({ ok: true }),
    ]);
    const { tg } = make(f);
    await expect(tg.send('<b>broken &amp; text')).resolves.toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(2);
    const plain = bodyOf(f, 1);
    expect(plain.parse_mode).toBeUndefined();
    expect(plain.text).toBe('broken & text');
  });

  it('never logs the bot token when fetch rejects with the full URL in its message', async () => {
    const f = vi.fn(async () => {
      throw new TypeError(`fetch failed for https://api.telegram.org/bot${TOKEN}/sendMessage`, { cause: new Error(`connect ${TOKEN}`) });
    });
    const { logger, lines } = captureLogger();
    const tg = createTelegramNotifier({ token: TOKEN, chatId: CHAT, logger, env: {}, fetch: f as unknown as typeof fetch, sleep: async () => {}, retryMinTimeoutMs: 1 });
    const res = await tg.send('x');
    expect(res.ok).toBe(false);
    expect(f).toHaveBeenCalledTimes(4); // 1 + 3 retries
    await expect(tg.alert({ level: 'error', stage: 's', message: 'm' })).resolves.toBeUndefined();
    const all = lines.join('\n') + JSON.stringify(res);
    expect(all).toContain('[REDACTED]');
    expect(all).not.toContain('ABC-secret-token');
  });

  it('redactTelegram removes the raw token and any /bot<x>/ path segment and caps length', () => {
    expect(redactTelegram(`x ${TOKEN} y`, TOKEN)).toBe('x [REDACTED] y');
    expect(redactTelegram('https://api.telegram.org/bot999:other/sendMessage', TOKEN)).toBe('https://api.telegram.org/bot[REDACTED]/sendMessage');
    expect(redactTelegram('a'.repeat(900), TOKEN)).toHaveLength(500);
  });

  it('alert() resolves on every failure path and logs only status/description', async () => {
    const paths = [
      mockFetch([() => json({ ok: false, description: 'Unauthorized' }, 401)]),
      mockFetch([() => json({ ok: false }, 502)]),
      mockFetch([() => new Response('not json', { status: 200 })]),
    ];
    for (const f of paths) {
      const { tg, lines } = make(f);
      await expect(tg.alert({ level: 'error', stage: 'upload', message: 'boom' })).resolves.toBeUndefined();
      expect(lines.join('\n')).not.toContain('ABC-secret-token');
    }
    const { tg, lines } = make(paths[0]!);
    await tg.alert({ level: 'warn', stage: 'x', message: 'y' });
    const warn = JSON.parse(lines.find((l) => l.includes('telegram'))!) as Record<string, unknown>;
    expect(warn).toMatchObject({ status: 401, description: 'Unauthorized' });
  });

  it('alert() sends the formatted event', async () => {
    const f = mockFetch([() => json({ ok: true })]);
    const { tg } = make(f, RUN_ENV);
    await tg.alert({ level: 'error', stage: 'upload', message: 'quota <exceeded>', jobId: 'j_1' });
    const text = String(bodyOf(f).text);
    expect(text).toContain('❌ upload');
    expect(text).toContain('quota &lt;exceeded&gt;');
    expect(text).toContain(`Run: ${RUN_URL}`);
  });
});

describe('telegramFromEnv', () => {
  it('returns a notifier only when both variables are non-empty', () => {
    const { logger } = captureLogger();
    expect(telegramFromEnv({}, logger)).toBeNull();
    expect(telegramFromEnv({ TELEGRAM_BOT_TOKEN: TOKEN }, logger)).toBeNull();
    expect(telegramFromEnv({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '' }, logger)).toBeNull();
    expect(telegramFromEnv({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: CHAT }, logger)).not.toBeNull();
  });
});

describe('createCompositeNotifier', () => {
  const ev: NotifyEvent = { level: 'info', stage: 's', message: 'm' };

  it('calls console first and then Telegram', async () => {
    const order: string[] = [];
    const c: Notifier = { alert: vi.fn(async () => void order.push('console')) };
    const t: Notifier = { alert: vi.fn(async () => void order.push('telegram')) };
    await createCompositeNotifier(c, t).alert(ev);
    expect(order).toEqual(['console', 'telegram']);
  });

  it('runs only console when telegram is null', async () => {
    const c: Notifier = { alert: vi.fn(async () => {}) };
    await expect(createCompositeNotifier(c, null).alert(ev)).resolves.toBeUndefined();
    expect(c.alert).toHaveBeenCalledTimes(1);
  });

  it('never throws when either side fails, and a Telegram failure never stops the console log', async () => {
    const c: Notifier = { alert: vi.fn(async () => {}) };
    const t: Notifier = { alert: vi.fn(async () => Promise.reject(new Error('down'))) };
    await expect(createCompositeNotifier(c, t).alert(ev)).resolves.toBeUndefined();
    expect(c.alert).toHaveBeenCalledTimes(1);

    const badConsole: Notifier = { alert: vi.fn(async () => Promise.reject(new Error('stderr closed'))) };
    const t2: Notifier = { alert: vi.fn(async () => {}) };
    await expect(createCompositeNotifier(badConsole, t2).alert(ev)).resolves.toBeUndefined();
    expect(t2.alert).toHaveBeenCalledTimes(1);
  });
});
