import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ReadStream } from 'node:fs';
import { PublisherYoutubeConfigSchema, type TokenStore } from '@eli5/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createYoutubePublisher, type YoutubeClients, type YoutubePublisherConfig } from '../src/adapters/publish/youtube.js';
import { ReauthRequiredError } from '../src/security/errors.js';
import { createTokenStore } from '../src/security/token-store.js';
import { uploadStage } from '../src/stages/upload.js';
import { makeTestDeps, silent, type TestDeps } from './helpers/deps.js';

const insertFixture = JSON.parse(
  readFileSync(new URL('./fixtures/youtube-insert-response.json', import.meta.url), 'utf8'),
) as { id: string };

const STORED = {
  platform: 'youtube',
  accountId: 'UC_fixture_channel',
  tokens: { access_token: 'old-access', refresh_token: 'keep-me-refresh', expiry_date: 1 },
  scopes: ['https://www.googleapis.com/auth/youtube.upload'],
};

const METADATA = { title: 'Why is the sky blue?', description: 'Sunlight and air.', tags: ['eli5', 'science'] };

function ytConfig(overrides: Record<string, unknown> = {}): YoutubePublisherConfig {
  const cfg = PublisherYoutubeConfigSchema.parse({ provider: 'youtube', ...overrides });
  if (cfg.provider !== 'youtube') throw new Error('expected youtube config');
  return cfg;
}

interface Stub {
  clients: YoutubeClients;
  oauth: EventEmitter & { setCredentials: ReturnType<typeof vi.fn> };
  insert: ReturnType<typeof vi.fn>;
  list: ReturnType<typeof vi.fn>;
}

function stub(): Stub {
  const oauth = Object.assign(new EventEmitter(), { setCredentials: vi.fn() });
  const insert = vi.fn(async (params: { media: { body: { destroy?: () => void } } }) => {
    params.media.body.destroy?.();
    return { data: insertFixture };
  });
  const list = vi.fn(async () => ({
    data: { items: [{ id: insertFixture.id, status: { privacyStatus: 'private', madeForKids: false, selfDeclaredMadeForKids: false } }] },
  }));
  return { oauth, insert, list, clients: { oauth, youtube: { videos: { insert, list } } } as unknown as YoutubeClients };
}

function store(stored: typeof STORED | null = STORED): TokenStore & { save: ReturnType<typeof vi.fn> } {
  return { get: vi.fn(async () => (stored ? structuredClone(stored) : null)), save: vi.fn(async () => undefined) };
}

let tmpVideo: string;
async function videoFile(dir: string): Promise<string> {
  tmpVideo = path.join(dir, 'video.mp4');
  await writeFile(tmpVideo, 'fake mp4 bytes');
  return tmpVideo;
}

describe('YouTube publisher (PUB-01, D-15, D-19)', () => {
  let t: TestDeps | undefined;
  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  async function setup(cfg = ytConfig(), tokenStore: TokenStore = store()) {
    t = await makeTestDeps();
    const s = stub();
    const pub = createYoutubePublisher({ config: cfg, tokenStore, logger: silent, env: {}, clientFactory: () => s.clients });
    const videoPath = await videoFile(t.tmp);
    return { s, pub, videoPath, tokenStore };
  }

  it('1: insert request is a private, not-for-kids, synthetic-media Short with #Shorts title', async () => {
    const { s, pub, videoPath } = await setup();
    await pub.publish({ jobId: 'j1', videoPath, metadata: METADATA });
    expect(s.insert).toHaveBeenCalledTimes(1);
    const [params] = s.insert.mock.calls[0]!;
    expect(params.part).toEqual(['snippet', 'status']);
    expect(params.notifySubscribers).toBe(false);
    expect(params.requestBody.status).toEqual({
      privacyStatus: 'private',
      selfDeclaredMadeForKids: false,
      containsSyntheticMedia: true,
    });
    expect(params.requestBody.snippet.categoryId).toBe('27');
    expect(params.requestBody.snippet.title).toBe('Why is the sky blue? #Shorts');
    expect(params.requestBody.snippet.description).toBe(METADATA.description);
    expect(params.requestBody.snippet.tags).toEqual(METADATA.tags);
    expect(params.media.mimeType).toBe('video/mp4');
    expect(params.media.body).toBeInstanceOf(ReadStream);
    expect((params.media.body as ReadStream).path).toBe(videoPath);
    // Title stays within 100 chars and keeps the #Shorts suffix.
    await pub.publish({ jobId: 'j1', videoPath, metadata: { ...METADATA, title: 'x'.repeat(120) } });
    const longTitle = s.insert.mock.calls[1]![0].requestBody.snippet.title as string;
    expect(longTitle.length).toBeLessThanOrEqual(100);
    expect(longTitle.endsWith(' #Shorts')).toBe(true);
  });

  it('2: privacy comes from config; zod defaults to private; undefined privacy is refused', async () => {
    expect(ytConfig().privacy).toBe('private');
    expect(ytConfig().containsSyntheticMedia).toBe(true);
    const { s, pub, videoPath } = await setup(ytConfig({ privacy: 'unlisted' }));
    await pub.publish({ jobId: 'j1', videoPath, metadata: METADATA });
    expect(s.insert.mock.calls[0]![0].requestBody.status.privacyStatus).toBe('unlisted');

    const broken = { ...ytConfig(), privacy: undefined } as unknown as YoutubePublisherConfig;
    const s2 = stub();
    const pub2 = createYoutubePublisher({ config: broken, tokenStore: store(), logger: silent, env: {}, clientFactory: () => s2.clients });
    await expect(pub2.publish({ jobId: 'j1', videoPath, metadata: METADATA })).rejects.toThrow(/privacyStatus/);
    expect(s2.insert).not.toHaveBeenCalled();
  });

  it('3: result carries remoteId, youtu.be url and the read-back status', async () => {
    const { s, pub, videoPath } = await setup();
    s.list.mockResolvedValueOnce({
      data: { items: [{ id: insertFixture.id, status: { privacyStatus: 'public', madeForKids: true } }] },
    });
    const res = await pub.publish({ jobId: 'j1', videoPath, metadata: METADATA });
    expect(s.list).toHaveBeenCalledWith({ part: ['status'], id: [insertFixture.id] });
    expect(res.remoteId).toBe(insertFixture.id);
    expect(res.url).toBe(`https://youtu.be/${insertFixture.id}`);
    expect(res.privacyRequested).toBe('private');
    expect(res.privacyReported).toBe('public');
    expect(res.madeForKidsReported).toBe(true);
    expect(res.sent).toMatchObject({ privacyStatus: 'private', containsSyntheticMedia: true, selfDeclaredMadeForKids: false });
  });

  it('4: a failing read-back is non-fatal (privacyReported null)', async () => {
    const { s, pub, videoPath } = await setup();
    s.list.mockRejectedValueOnce(new Error('quota'));
    const res = await pub.publish({ jobId: 'j1', videoPath, metadata: METADATA });
    expect(res.remoteId).toBe(insertFixture.id);
    expect(res.privacyReported).toBeNull();
    expect(res.madeForKidsReported).toBeNull();
  });

  it('5: missing token or invalid_grant → ReauthRequiredError', async () => {
    const { s, videoPath } = await setup();
    const none = createYoutubePublisher({ config: ytConfig(), tokenStore: store(null), logger: silent, env: {}, clientFactory: () => s.clients });
    await expect(none.publish({ jobId: 'j1', videoPath, metadata: METADATA })).rejects.toBeInstanceOf(ReauthRequiredError);
    await expect(none.publish({ jobId: 'j1', videoPath, metadata: METADATA })).rejects.toThrow(/pnpm eli5 oauth youtube/);

    const s2 = stub();
    s2.insert.mockRejectedValueOnce(
      Object.assign(new Error('Request failed'), { response: { status: 400, data: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } } }),
    );
    const pub2 = createYoutubePublisher({ config: ytConfig(), tokenStore: store(), logger: silent, env: {}, clientFactory: () => s2.clients });
    await expect(pub2.publish({ jobId: 'j1', videoPath, metadata: METADATA })).rejects.toBeInstanceOf(ReauthRequiredError);
  });

  it('6: a refresh merges new credentials with the stored ones and re-saves them', async () => {
    const tokenStore = store();
    const { s, pub, videoPath } = await setup(ytConfig(), tokenStore);
    s.insert.mockImplementationOnce(async (params: { media: { body: { destroy?: () => void } } }) => {
      params.media.body.destroy?.();
      s.oauth.emit('tokens', { access_token: 'new', expiry_date: 2 });
      return { data: insertFixture };
    });
    await pub.publish({ jobId: 'j1', videoPath, metadata: METADATA });
    expect(s.oauth.setCredentials).toHaveBeenCalledWith(STORED.tokens);
    await vi.waitFor(() => expect(tokenStore.save).toHaveBeenCalled());
    expect(tokenStore.save).toHaveBeenCalledWith(
      'youtube',
      STORED.accountId,
      { access_token: 'new', refresh_token: 'keep-me-refresh', expiry_date: 2 },
      STORED.scopes,
    );
  });

  it('IN-04: publish() resolves only after the refreshed token is saved (also when insert fails)', async () => {
    for (const fail of [false, true]) {
      let saved = false;
      const tokenStore = store();
      tokenStore.save.mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 30));
        saved = true;
      });
      const { s, pub, videoPath } = await setup(ytConfig(), tokenStore);
      s.insert.mockImplementationOnce(async (params: { media: { body: { destroy?: () => void } } }) => {
        params.media.body.destroy?.();
        s.oauth.emit('tokens', { access_token: 'new', expiry_date: 2 });
        if (fail) throw new Error('boom');
        return { data: insertFixture };
      });
      const p = pub.publish({ jobId: 'j1', videoPath, metadata: METADATA });
      if (fail) await expect(p).rejects.toThrow(/boom/);
      else await p;
      expect(saved).toBe(true);
      await t?.cleanup();
      t = undefined;
    }
  });

  it('7: googleapis errors are rebuilt without the Authorization header', async () => {
    const { s, pub, videoPath } = await setup();
    s.insert.mockRejectedValueOnce(
      Object.assign(new Error('Insufficient permissions'), {
        config: { headers: { Authorization: 'Bearer ya29.SECRET' } },
        response: {
          status: 403,
          config: { headers: { Authorization: 'Bearer ya29.SECRET' } },
          data: { error: { code: 403, message: 'Insufficient permissions', errors: [{ reason: 'forbidden' }] } },
        },
      }),
    );
    const err = (await pub.publish({ jobId: 'j1', videoPath, metadata: METADATA }).then(
      () => new Error('expected publish to fail'),
      (e: unknown) => e as Error,
    )) as Error;
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/YouTube API error 403/);
    const dump = JSON.stringify({ message: err.message, ...Object.fromEntries(Object.entries(err)) }) + String(err.stack);
    expect(dump).not.toContain('Bearer');
    expect(dump).not.toContain('ya29');
  });

  it('integration: through uploadStage the uploads row is posted with privacyReported', async () => {
    t = await makeTestDeps({ env: { TOKEN_ENC_KEY: randomBytes(32).toString('base64') } });
    const { deps } = t;
    const cfg = ytConfig();
    deps.config.publisher.youtube = cfg;
    const realStore = createTokenStore({ repo: deps.repo, key: randomBytes(32), logger: silent });
    await realStore.save('youtube', STORED.accountId, STORED.tokens, STORED.scopes);
    const s = stub();
    deps.publishers.youtube = createYoutubePublisher({ config: cfg, tokenStore: realStore, logger: silent, env: {}, clientFactory: () => s.clients });
    const videoPath = await videoFile(t.tmp);
    const row = await uploadStage(deps, { id: 'job-int' }, { videoPath }, METADATA, { logger: silent });
    expect(row.status).toBe('posted');
    expect(row.remoteId).toBe(insertFixture.id);
    expect(row.privacyRequested).toBe('private');
    expect(row.privacyReported).toBe('private');
    expect(row.madeForKidsReported).toBe(false);
  });
});
