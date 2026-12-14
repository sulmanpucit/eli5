import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import pino from 'pino';
import { PublisherYoutubeConfigSchema, type AppConfig, type NotifyEvent, type Notifier } from '@eli5/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createYoutubePublisher, type YoutubeClients } from '../src/adapters/publish/youtube.js';
import { loadConfig } from '../src/config.js';
import { openDb, type OpenDb } from '../src/db/client.js';
import { createRepo } from '../src/db/repo.js';
import { firstSlotRunUtc, runTokenCheck, type TokenCheckDeps } from '../src/ops/token-health.js';
import { ReauthRequiredError } from '../src/security/errors.js';
import { createTokenStore } from '../src/security/token-store.js';
import { repoRoot, silent } from './helpers/deps.js';

const ACCOUNT = 'UC_fixture_channel';
const TOKENS = { access_token: 'old-access', refresh_token: 'old-refresh', expiry_date: 1 };
const SCOPES = ['https://www.googleapis.com/auth/youtube.upload'];

interface Stub {
  clients: YoutubeClients;
  oauth: EventEmitter & { setCredentials: ReturnType<typeof vi.fn> };
  channelsList: ReturnType<typeof vi.fn>;
}

/** Google clients whose channels.list optionally emits a 'tokens' refresh first (like google-auth-library). */
function stub(opts: { fresh?: Record<string, unknown>; fail?: unknown } = {}): Stub {
  const oauth = Object.assign(new EventEmitter(), { setCredentials: vi.fn() });
  const channelsList = vi.fn(async () => {
    if (opts.fresh) oauth.emit('tokens', opts.fresh);
    if (opts.fail !== undefined) throw opts.fail;
    return { data: { items: [{ id: 'UC_live_channel' }] } };
  });
  return {
    oauth,
    channelsList,
    clients: { oauth, youtube: { channels: { list: channelsList } } } as unknown as YoutubeClients,
  };
}

function spyNotifier(): Notifier & { events: NotifyEvent[] } {
  const events: NotifyEvent[] = [];
  return {
    events,
    async alert(e) {
      events.push(e);
    },
  };
}

/** A logger whose output is captured (to prove no token or key reaches the logs). */
function captureLogger() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  return { logger: pino({ level: 'debug' }, stream), text: () => lines.join('') };
}

const invalidGrant = () => Object.assign(new Error('invalid_grant'), { response: { status: 400, data: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } } });

describe('checkHealth (OPS-07, youtube adapter)', () => {
  it('forces a refresh, calls channels.list(id, mine) and saves the rotated token before resolving', async () => {
    const s = stub({ fresh: { access_token: 'new-access', refresh_token: 'rotated-refresh', expiry_date: 99 } });
    let saved = false;
    const store = {
      get: vi.fn(async () => ({ platform: 'youtube', accountId: ACCOUNT, tokens: { ...TOKENS }, scopes: SCOPES })),
      save: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 20));
        saved = true;
      }),
    };
    const pub = createYoutubePublisher({
      config: PublisherYoutubeConfigSchema.parse({ provider: 'youtube', accountId: ACCOUNT }) as never,
      tokenStore: store,
      logger: silent,
      env: {},
      clientFactory: () => s.clients,
    });
    const res = await pub.checkHealth();
    expect(saved).toBe(true);
    expect(res).toEqual({ ok: true, channelId: 'UC_live_channel', refreshed: true });

    const creds = s.oauth.setCredentials.mock.calls[0]![0] as Record<string, unknown>;
    expect(creds).not.toHaveProperty('access_token');
    expect(creds).toMatchObject({ refresh_token: 'old-refresh', expiry_date: 0 });
    expect(s.channelsList).toHaveBeenCalledWith({ part: ['id'], mine: true });
    expect(store.save).toHaveBeenCalledWith(
      'youtube',
      ACCOUNT,
      { access_token: 'new-access', refresh_token: 'rotated-refresh', expiry_date: 99 },
      SCOPES,
    );
  });

  it('no tokens event -> refreshed false; invalid_grant -> ReauthRequiredError without retry', async () => {
    const store = { get: vi.fn(async () => ({ platform: 'youtube', accountId: ACCOUNT, tokens: { ...TOKENS }, scopes: SCOPES })), save: vi.fn() };
    const cfg = PublisherYoutubeConfigSchema.parse({ provider: 'youtube' }) as never;
    const ok = stub();
    expect(await createYoutubePublisher({ config: cfg, tokenStore: store, logger: silent, env: {}, clientFactory: () => ok.clients }).checkHealth()).toMatchObject({
      refreshed: false,
    });
    const bad = stub({ fail: invalidGrant() });
    const pub = createYoutubePublisher({ config: cfg, tokenStore: store, logger: silent, env: {}, clientFactory: () => bad.clients, retryMinTimeoutMs: 1 });
    await expect(pub.checkHealth()).rejects.toBeInstanceOf(ReauthRequiredError);
    expect(bad.channelsList).toHaveBeenCalledTimes(1);
  });
});

describe('runTokenCheck (OPS-07 / D-17)', () => {
  let tmp: string;
  let url: string;
  let config: AppConfig;
  let key: Buffer;
  let env: Record<string, string | undefined>;
  const opened: OpenDb[] = [];

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-token-'));
    url = `file:${path.join(tmp, 'state.db')}`;
    config = loadConfig({ root: repoRoot, env: { DATABASE_URL: url } });
    config.publisher.youtube = PublisherYoutubeConfigSchema.parse({ provider: 'youtube', accountId: ACCOUNT });
    key = randomBytes(32);
    env = { GOOGLE_OAUTH_CLIENT_ID: 'client-id', GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret', TOKEN_ENC_KEY: key.toString('base64') };
  });

  afterEach(async () => {
    for (const o of opened.splice(0)) o.close();
    await rm(tmp, { recursive: true, force: true });
  });

  const makeStore: TokenCheckDeps['makeStore'] = async (k) => {
    const o = await openDb({ url });
    return { store: createTokenStore({ repo: createRepo(o.db), key: k, logger: silent }), close: o.close };
  };

  async function seedToken(withKey: Buffer = key): Promise<void> {
    const o = await openDb({ url });
    opened.push(o);
    await createTokenStore({ repo: createRepo(o.db), key: withKey, logger: silent }).save('youtube', ACCOUNT, TOKENS, SCOPES);
  }

  async function storedTokens(): Promise<Record<string, unknown> | null> {
    const o = await openDb({ url });
    opened.push(o);
    return (await createTokenStore({ repo: createRepo(o.db), key, logger: silent }).get('youtube', ACCOUNT))?.tokens ?? null;
  }

  it('success: no alert, exit 0, the rotated token is stored encrypted, logs carry ids only', async () => {
    await seedToken();
    const s = stub({ fresh: { access_token: 'new-access', refresh_token: 'rotated-refresh' } });
    const n = spyNotifier();
    const cap = captureLogger();
    const r = await runTokenCheck({ config, env, logger: cap.logger, notifier: n, makeStore, clientFactory: () => s.clients });
    expect(r).toEqual({ exitCode: 0, report: { ok: true, accountId: ACCOUNT, channelId: 'UC_live_channel', refreshed: true } });
    expect(n.events).toEqual([]);
    expect(await storedTokens()).toMatchObject({ access_token: 'new-access', refresh_token: 'rotated-refresh' });
    for (const secret of ['new-access', 'rotated-refresh', 'old-refresh', 'client-secret', key.toString('base64')]) {
      expect(cap.text()).not.toContain(secret);
    }
    expect(cap.text()).toContain('UC_live_channel');
  });

  it('invalid_grant: one error alert naming `pnpm eli5 oauth youtube`, exit 1', async () => {
    await seedToken();
    const s = stub({ fail: invalidGrant() });
    const n = spyNotifier();
    const r = await runTokenCheck({ config, env, logger: silent, notifier: n, makeStore, clientFactory: () => s.clients, retryMinTimeoutMs: 1 });
    expect(r.exitCode).toBe(1);
    expect(r.report.ok).toBe(false);
    expect(n.events).toHaveLength(1);
    expect(n.events[0]).toMatchObject({ level: 'error', stage: 'token', kind: 'token' });
    expect(n.events[0]!.message).toContain('pnpm eli5 oauth youtube');
    expect(n.events[0]!.message).toContain(`${firstSlotRunUtc(config)} UTC`);
    expect(n.events[0]!.message).not.toMatch(/\n\s+at /); // no stack trace
  });

  it('no stored token -> alert + exit 1', async () => {
    const n = spyNotifier();
    const r = await runTokenCheck({ config, env, logger: silent, notifier: n, makeStore, clientFactory: () => stub().clients });
    expect(r.exitCode).toBe(1);
    expect(n.events).toHaveLength(1);
    expect(n.events[0]!.message).toContain('no stored OAuth token');
  });

  it('missing TOKEN_ENC_KEY -> alert naming the variable (never a value) + exit 1, the DB is never opened', async () => {
    const n = spyNotifier();
    const spyStore = vi.fn(makeStore);
    const r = await runTokenCheck({ config, env: { ...env, TOKEN_ENC_KEY: undefined }, logger: silent, notifier: n, makeStore: spyStore, clientFactory: () => stub().clients });
    expect(r.exitCode).toBe(1);
    expect(spyStore).not.toHaveBeenCalled();
    expect(n.events[0]!.message).toContain('TOKEN_ENC_KEY');
  });

  it('a different TOKEN_ENC_KEY (or key version) -> alert + exit 1, never the key', async () => {
    await seedToken(randomBytes(32));
    const n = spyNotifier();
    const r = await runTokenCheck({ config, env, logger: silent, notifier: n, makeStore, clientFactory: () => stub().clients });
    expect(r.exitCode).toBe(1);
    expect(n.events[0]!.message).toContain('could not be decrypted');
    expect(n.events[0]!.message).not.toContain(key.toString('base64'));

    const o = await openDb({ url });
    opened.push(o);
    await o.client.execute({ sql: "UPDATE oauth_tokens SET keyVersion = 'v0' WHERE platform = 'youtube'", args: [] });
    const n2 = spyNotifier();
    expect((await runTokenCheck({ config, env, logger: silent, notifier: n2, makeStore, clientFactory: () => stub().clients })).exitCode).toBe(1);
    expect(n2.events[0]!.message).toContain('key version');
  });

  it('fake provider: skipped, exit 0, no alert, no store', async () => {
    config.publisher.youtube = { provider: 'fake' };
    const n = spyNotifier();
    const spyStore = vi.fn(makeStore);
    const r = await runTokenCheck({ config, env: {}, logger: silent, notifier: n, makeStore: spyStore });
    expect(r).toEqual({ exitCode: 0, report: { ok: true, skipped: 'publisher.youtube.provider is fake' } });
    expect(n.events).toEqual([]);
    expect(spyStore).not.toHaveBeenCalled();
  });

  it('firstSlotRunUtc: slot 0 go-live minus leadMinutes', () => {
    expect(firstSlotRunUtc(config)).toBe('12:00');
  });
});
