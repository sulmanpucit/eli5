import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import pino from 'pino';
import path from 'node:path';
import { ReadStream } from 'node:fs';
import { PublishError, PublisherYoutubeConfigSchema, type TokenStore } from '@eli5/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createYoutubePublisher, type YoutubeClients, type YoutubePublisherConfig } from '../src/adapters/publish/youtube.js';
import { youtubeFind, youtubeRecent } from '../src/youtube-find.js';
import { createFakePublisher } from '../src/adapters/publish/fake.js';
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
  thumbSet: ReturnType<typeof vi.fn>;
  channelsList: ReturnType<typeof vi.fn>;
  playlistList: ReturnType<typeof vi.fn>;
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
  const thumbSet = vi.fn(async (params: { media: { body: { destroy?: () => void } } }) => {
    params.media.body.destroy?.();
    return { data: {} };
  });
  const channelsList = vi.fn(async () => ({ data: { items: [{ contentDetails: { relatedPlaylists: { uploads: 'UU_fixture' } } }] } }));
  const playlistList = vi.fn(async () => ({ data: { items: [], nextPageToken: null } }));
  return {
    oauth,
    insert,
    list,
    thumbSet,
    channelsList,
    playlistList,
    clients: {
      oauth,
      youtube: { videos: { insert, list }, thumbnails: { set: thumbSet }, channels: { list: channelsList }, playlistItems: { list: playlistList } },
    } as unknown as YoutubeClients,
  };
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
    // D-02: job tag first, description ends with the job marker.
    expect(params.requestBody.snippet.description).toBe(`${METADATA.description}\n\nref: eli5job-j1`);
    expect(params.requestBody.snippet.tags).toEqual(['eli5job-j1', ...METADATA.tags]);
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
    const refused = await pub2.publish({ jobId: 'j1', videoPath, metadata: METADATA }).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(PublishError);
    expect((refused as PublishError).kind).toBe('rejected');
    expect((refused as PublishError).message.startsWith('refusing to upload')).toBe(true);
    expect((refused as PublishError).message).toMatch(/privacyStatus/);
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

  it('D-02: a real job id is tagged first and marked in the description, even with a full tag budget', async () => {
    const { s, pub, videoPath } = await setup();
    const jobId = 'j_20261215120000_abc123';
    const tags = Array.from({ length: 40 }, (_, i) => `longtag-number-${i}`);
    await pub.publish({ jobId, videoPath, metadata: { ...METADATA, tags: ['eli5job-' + jobId, ...tags] } });
    const body = s.insert.mock.calls[0]![0].requestBody;
    expect(body.snippet.tags[0]).toBe(`eli5job-${jobId}`);
    expect(body.snippet.tags.filter((t: string) => t === `eli5job-${jobId}`)).toHaveLength(1);
    expect((body.snippet.tags as string[]).join(',').length).toBeLessThanOrEqual(500);
    expect(body.snippet.description.endsWith(`\n\nref: eli5job-${jobId}`)).toBe(true);
  });

  it('D-08: public + publishAt is sent as private with status.publishAt; no privacy warning on a private read-back', async () => {
    t = await makeTestDeps();
    const s = stub();
    const cap = captureLogger();
    const pub = createYoutubePublisher({ config: ytConfig({ privacy: 'public' }), tokenStore: store(), logger: cap.logger, env: {}, clientFactory: () => s.clients });
    const videoPath = await videoFile(t.tmp);
    const publishAt = '2026-12-15T14:00:00Z';
    const res = await pub.publish({ jobId: 'j1', videoPath, metadata: METADATA, publishAt });
    const status = s.insert.mock.calls[0]![0].requestBody.status;
    expect(status).toEqual({ privacyStatus: 'private', publishAt, selfDeclaredMadeForKids: false, containsSyntheticMedia: true });
    expect(res.publishAt).toBe(publishAt);
    expect(res.privacyRequested).toBe('public');
    expect(res.privacyReported).toBe('private');
    expect(res.sent).toMatchObject({ privacyStatus: 'private', publishAt, tagsCount: 3 });
    expect(cap.lines.some((l) => l.msg === 'youtube applied a different privacy')).toBe(false);
  });

  it('D-08: public without publishAt goes public; private/unlisted ignore publishAt', async () => {
    for (const privacy of ['private', 'unlisted'] as const) {
      const { s, pub, videoPath } = await setup(ytConfig({ privacy }));
      const res = await pub.publish({ jobId: 'j1', videoPath, metadata: METADATA, publishAt: '2026-12-15T14:00:00Z' });
      const status = s.insert.mock.calls[0]![0].requestBody.status;
      expect(status.privacyStatus).toBe(privacy);
      expect(status).not.toHaveProperty('publishAt');
      expect(res.publishAt).toBeNull();
      expect(res.sent).toMatchObject({ privacyStatus: privacy, publishAt: null });
      await t?.cleanup();
      t = undefined;
    }
    const { s, pub, videoPath } = await setup(ytConfig({ privacy: 'public' }));
    await pub.publish({ jobId: 'j1', videoPath, metadata: METADATA, publishAt: null });
    expect(s.insert.mock.calls[0]![0].requestBody.status).toEqual({ privacyStatus: 'public', selfDeclaredMadeForKids: false, containsSyntheticMedia: true });
  });

  it('D-03: insert failures become classified PublishErrors and insert is called exactly once (never retried)', async () => {
    const cases: Array<[string, (s: Stub) => void, 'rejected' | 'unknown']> = [
      ['ECONNRESET', (s) => s.insert.mockRejectedValueOnce(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })), 'unknown'],
      ['400 invalidTitle', (s) => s.insert.mockRejectedValueOnce(googleError(400, 'invalidTitle')), 'rejected'],
      ['503 backendError', (s) => s.insert.mockRejectedValueOnce(googleError(503, 'backendError')), 'unknown'],
      [
        'no id',
        (s) =>
          s.insert.mockImplementationOnce(async (params: { media: { body: { destroy?: () => void } } }) => {
            params.media.body.destroy?.();
            return { data: {} };
          }),
        'unknown',
      ],
    ];
    for (const [name, arrange, kind] of cases) {
      const { s, pub, videoPath } = await setup();
      arrange(s);
      const err = await pub.publish({ jobId: 'j1', videoPath, metadata: METADATA }).catch((e: unknown) => e);
      expect(err, name).toBeInstanceOf(PublishError);
      expect((err as PublishError).kind, name).toBe(kind);
      expect((err as PublishError).message, name).not.toContain('ya29');
      expect(s.insert, name).toHaveBeenCalledTimes(1);
      expect(s.list, name).not.toHaveBeenCalled();
      await t?.cleanup();
      t = undefined;
    }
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

/** Lines a pino logger wrote (JSON), for asserting on warnings. */
function captureLogger() {
  const lines: Array<Record<string, unknown>> = [];
  const logger = pino({ level: 'debug' }, { write: (l: string) => void lines.push(JSON.parse(l) as Record<string, unknown>) });
  return { logger, lines };
}

const processing = (statuses: string[]) => {
  let i = 0;
  return vi.fn(async () => ({ data: { items: [{ processingDetails: { processingStatus: statuses[Math.min(i++, statuses.length - 1)] } }] } }));
};

const googleError = (status: number, reason: string) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data: { error: { message: `${reason} (Bearer ya29.secret)`, errors: [{ reason }] } } },
    config: { headers: { Authorization: 'Bearer ya29.secret' } },
  });

describe('YouTube thumbnail (VID-05, D-19, Pitfall 5)', () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  async function setup(list: ReturnType<typeof vi.fn>, coverBytes = 1000) {
    dir = await mkdtemp(path.join(os.tmpdir(), 'eli5-thumb-'));
    const coverPath = path.join(dir, 'cover.jpg');
    await writeFile(coverPath, Buffer.alloc(coverBytes, 1));
    const s = stub();
    s.clients.youtube.videos.list = list as unknown as YoutubeClients['youtube']['videos']['list'];
    const sleep = vi.fn(async (_ms: number) => undefined);
    const cap = captureLogger();
    const pub = createYoutubePublisher({ config: ytConfig(), tokenStore: store(), logger: cap.logger, env: {}, clientFactory: () => s.clients, sleep });
    return { s, pub, sleep, coverPath, lines: cap.lines, dir };
  }

  it("polls processingDetails until succeeded, then sets the thumbnail as image/jpeg ('set')", async () => {
    const list = processing(['uploaded', 'processing', 'succeeded']);
    const { s, pub, sleep, coverPath, lines } = await setup(list);
    expect(await pub.setThumbnail!('vid123', coverPath)).toBe('set');
    expect(list).toHaveBeenCalledTimes(3);
    for (const [params] of list.mock.calls as unknown as Array<[{ part: string[]; id: string[] }]>) {
      expect(params).toEqual({ part: ['processingDetails'], id: ['vid123'] });
    }
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(15_000);
    expect(s.thumbSet).toHaveBeenCalledTimes(1);
    const [params] = s.thumbSet.mock.calls[0]! as [{ videoId: string; media: { mimeType: string; body: unknown } }];
    expect(params.videoId).toBe('vid123');
    expect(params.media.mimeType).toBe('image/jpeg');
    expect(params.media.body).toBeInstanceOf(ReadStream);
    expect(lines.some((l) => l.quotaUnits === 50 && l.thumbnail === 'set')).toBe(true);
  });

  it("a 403 forbidden returns 'unsupported' and warns about a verified channel", async () => {
    const { s, pub, coverPath, lines } = await setup(processing(['succeeded']));
    s.thumbSet.mockRejectedValueOnce(googleError(403, 'forbidden'));
    expect(await pub.setThumbnail!('vid123', coverPath)).toBe('unsupported');
    const warn = lines.find((l) => l.level === 40 && l.thumbnail === 'unsupported');
    expect(String(warn?.msg)).toMatch(/verified channel/);
    expect(JSON.stringify(lines)).not.toContain('ya29');
  });

  it("a 429 uploadRateLimitExceeded returns 'pending'", async () => {
    const { s, pub, coverPath } = await setup(processing(['succeeded']));
    s.thumbSet.mockRejectedValueOnce(googleError(429, 'uploadRateLimitExceeded'));
    expect(await pub.setThumbnail!('vid123', coverPath)).toBe('pending');
  });

  it("a timeout (still processing after 5 min) returns 'pending' without calling thumbnails.set", async () => {
    const list = processing(['processing']);
    const { s, pub, sleep, coverPath } = await setup(list);
    expect(await pub.setThumbnail!('vid123', coverPath)).toBe('pending');
    expect(sleep).toHaveBeenCalledTimes(20);
    expect(list).toHaveBeenCalledTimes(21);
    expect(s.thumbSet).not.toHaveBeenCalled();
  });

  it("any other error returns 'failed' with a sanitized message and never throws", async () => {
    const { s, pub, coverPath, lines } = await setup(processing(['succeeded']));
    s.thumbSet.mockRejectedValueOnce(googleError(400, 'invalidImage'));
    expect(await pub.setThumbnail!('vid123', coverPath)).toBe('failed');
    expect(JSON.stringify(lines)).not.toContain('ya29');
    expect(lines.some((l) => typeof l.err === 'string' && l.err.includes('invalidImage'))).toBe(true);
  });

  it("a cover above 2 MiB returns 'failed' without thumbnails.set", async () => {
    const big = await setup(processing(['succeeded']), 2 * 1024 * 1024 + 1);
    expect(await big.pub.setThumbnail!('vid123', big.coverPath)).toBe('failed');
    expect(big.s.thumbSet).not.toHaveBeenCalled();
  });

  it("a missing token or a missing cover file returns 'failed' without thumbnails.set", async () => {
    const t = await setup(processing(['succeeded']));
    const noToken = createYoutubePublisher({ config: ytConfig(), tokenStore: store(null), logger: silent, env: {}, clientFactory: () => t.s.clients });
    expect(await noToken.setThumbnail!('vid123', t.coverPath)).toBe('failed');
    expect(await t.pub.setThumbnail!('vid123', path.join(t.dir, 'nope.jpg'))).toBe('failed');
    expect(t.s.thumbSet).not.toHaveBeenCalled();
  });
});

describe('uploadStage thumbnail hook (VID-05, T-03-25)', () => {
  let t: TestDeps | undefined;
  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  async function setup(env: Record<string, string | undefined> = {}) {
    await t?.cleanup();
    t = await makeTestDeps({ env });
    const videoPath = await videoFile(t.tmp);
    const coverPath = path.join(t.tmp, 'cover.jpg');
    await writeFile(coverPath, 'jpeg bytes');
    const deps = t.deps;
    const thumb = vi.spyOn(deps.publishers.youtube as Required<typeof deps.publishers.youtube>, 'setThumbnail');
    return { deps, videoPath, coverPath, thumb, tmp: t.tmp };
  }

  it("records 'set' on the upload row after the posted row is saved", async () => {
    const { deps, videoPath, coverPath, thumb } = await setup();
    const row = await uploadStage(deps, { id: 'job-t1' }, { videoPath }, METADATA, { logger: silent, coverPath });
    expect(row.status).toBe('posted');
    expect(row.thumbnail).toBe('set');
    expect(thumb).toHaveBeenCalledWith('fake_job-t1', coverPath);
    expect(await deps.repo.uploads.get('job-t1', 'youtube')).toMatchObject({ status: 'posted', thumbnail: 'set' });
  });

  it("a throwing setThumbnail still leaves the upload 'posted' (thumbnail 'failed')", async () => {
    const { deps, videoPath, coverPath, thumb } = await setup();
    thumb.mockRejectedValueOnce(new Error('boom'));
    const row = await uploadStage(deps, { id: 'job-t2' }, { videoPath }, METADATA, { logger: silent, coverPath });
    expect(row.status).toBe('posted');
    expect(await deps.repo.uploads.get('job-t2', 'youtube')).toMatchObject({ status: 'posted', thumbnail: 'failed' });
  });

  it("'unsupported' and 'pending' are recorded and the upload stays posted", async () => {
    for (const status of ['unsupported', 'pending'] as const) {
      const { deps, videoPath, coverPath, thumb } = await setup();
      thumb.mockResolvedValueOnce(status);
      const row = await uploadStage(deps, { id: `job-${status}` }, { videoPath }, METADATA, { logger: silent, coverPath });
      expect(row).toMatchObject({ status: 'posted', thumbnail: status });
      expect(await deps.repo.uploads.get(`job-${status}`, 'youtube')).toMatchObject({ status: 'posted', thumbnail: status });
    }
  });

  it('a dry run never calls setThumbnail', async () => {
    const { deps, videoPath, coverPath, thumb } = await setup();
    const row = await uploadStage(deps, { id: 'job-d' }, { videoPath }, METADATA, { logger: silent, coverPath, dryRun: true });
    expect(row.status).toBe('skipped_dry_run');
    expect(thumb).not.toHaveBeenCalled();
  });

  it('the kill switch never calls setThumbnail', async () => {
    const { deps, videoPath, coverPath, thumb } = await setup({ ELI5_KILL_SWITCH: '1' });
    const row = await uploadStage(deps, { id: 'job-k' }, { videoPath }, METADATA, { logger: silent, coverPath });
    expect(row.status).toBe('blocked_kill_switch');
    expect(thumb).not.toHaveBeenCalled();
  });

  it('a missing cover skips the thumbnail (status stays null)', async () => {
    const { deps, videoPath, thumb, tmp } = await setup();
    const row = await uploadStage(deps, { id: 'job-m' }, { videoPath }, METADATA, { logger: silent, coverPath: path.join(tmp, 'no-cover.jpg') });
    expect(row.status).toBe('posted');
    expect(row.thumbnail).toBeNull();
    expect(thumb).not.toHaveBeenCalled();
  });

  it('a resumed already-posted job with no thumbnail status tries the thumbnail once more', async () => {
    const { deps, videoPath, coverPath, thumb } = await setup();
    await uploadStage(deps, { id: 'job-r' }, { videoPath }, METADATA, { logger: silent });
    expect(thumb).not.toHaveBeenCalled();
    const row = await uploadStage(deps, { id: 'job-r' }, { videoPath }, METADATA, { logger: silent, coverPath });
    expect(row).toMatchObject({ status: 'posted', thumbnail: 'set' });
    expect(thumb).toHaveBeenCalledTimes(1);
    // Once a status is recorded, a further resume does not call it again.
    await uploadStage(deps, { id: 'job-r' }, { videoPath }, METADATA, { logger: silent, coverPath });
    expect(thumb).toHaveBeenCalledTimes(1);
  });
});

describe('YouTube findExisting / listRecentUploads (D-01, D-02, research Pattern 2)', () => {
  const JOB = 'j_20261215120000_abc123';

  interface V {
    id: string;
    tags?: string[];
    description?: string;
    privacyStatus?: string;
    publishAt?: string | null;
    publishedAt?: string;
    title?: string;
  }

  /** A stub channel with `videos` (newest first) in its uploads playlist, paged 50 at a time. */
  function channel(videos: V[]) {
    const s = stub();
    s.playlistList.mockImplementation(async (params: { pageToken?: string; maxResults: number }) => {
      const start = params.pageToken ? Number(params.pageToken) : 0;
      const page = videos.slice(start, start + params.maxResults);
      const next = start + params.maxResults < videos.length ? String(start + params.maxResults) : null;
      return { data: { items: page.map((v) => ({ contentDetails: { videoId: v.id } })), nextPageToken: next } };
    });
    s.list.mockImplementation(async (params: { id: string[] }) => ({
      data: {
        items: videos
          .filter((v) => params.id.includes(v.id))
          .map((v) => ({
            id: v.id,
            snippet: { title: v.title ?? 'A title', tags: v.tags ?? ['eli5'], description: v.description ?? 'Body.', publishedAt: v.publishedAt ?? '2026-12-14T10:00:00Z' },
            status: { privacyStatus: v.privacyStatus ?? 'private', publishAt: v.publishAt ?? null },
          })),
      },
    }));
    const cap = captureLogger();
    const pub = createYoutubePublisher({
      config: ytConfig(),
      tokenStore: store(),
      logger: cap.logger,
      env: {},
      clientFactory: () => s.clients,
      retryMinTimeoutMs: 1,
    });
    return { s, pub, lines: cap.lines };
  }

  const many = (n: number): V[] => Array.from({ length: n }, (_, i) => ({ id: `v${String(i).padStart(3, '0')}` }));

  it('lists channels -> uploads playlist (50 per page) -> videos.list in batches of at most 50, newest first', async () => {
    const vids = many(120);
    vids[3] = { id: 'v003', tags: [`eli5job-${JOB}`, 'eli5'], publishAt: '2026-12-15T14:00:00Z' };
    const { s, pub } = channel(vids);
    const items = await pub.listRecentUploads(100);
    expect(s.channelsList).toHaveBeenCalledTimes(1);
    expect(s.channelsList).toHaveBeenCalledWith({ part: ['contentDetails'], mine: true });
    expect(s.playlistList).toHaveBeenCalledTimes(2);
    for (const [params] of s.playlistList.mock.calls as unknown as Array<[{ maxResults: number; playlistId: string }]>) {
      expect(params.maxResults).toBe(50);
      expect(params.playlistId).toBe('UU_fixture');
    }
    expect(s.list).toHaveBeenCalledTimes(2);
    for (const [params] of s.list.mock.calls as unknown as Array<[{ part: string[]; id: string[] }]>) {
      expect(params.id.length).toBeLessThanOrEqual(50);
      expect(params.part).toEqual(['snippet', 'status']);
    }
    expect(items).toHaveLength(100);
    expect(items[0]!.remoteId).toBe('v000');
    expect(items[3]).toEqual({ remoteId: 'v003', privacyStatus: 'private', publishAt: '2026-12-15T14:00:00Z', publishedAt: '2026-12-14T10:00:00Z', jobTag: `eli5job-${JOB}` });
    expect(items[0]!.jobTag).toBeNull();
  });

  it('a short limit reads one page only', async () => {
    const { s, pub } = channel(many(120));
    const items = await pub.listRecentUploads(20);
    expect(items).toHaveLength(20);
    expect(s.playlistList).toHaveBeenCalledTimes(1);
    expect(s.list).toHaveBeenCalledTimes(1);
  });

  it('findExisting matches the job tag', async () => {
    const { pub, lines } = channel([{ id: 'other' }, { id: 'mine', tags: ['eli5', `eli5job-${JOB}`], privacyStatus: 'private', publishAt: '2026-12-15T14:00:00Z' }]);
    expect(await pub.findExisting(JOB)).toEqual({ remoteId: 'mine', url: 'https://youtu.be/mine', privacyReported: 'private', publishAt: '2026-12-15T14:00:00Z' });
    const log = lines.find((l) => l.msg === 'youtube reconcile lookup');
    expect(log).toMatchObject({ jobId: JOB, scanned: 2, found: true });
  });

  it('findExisting matches the description marker when tags were dropped', async () => {
    const { pub } = channel([{ id: 'mine', tags: [], description: `Body.\n\n#Shorts\n\nref: eli5job-${JOB}` }]);
    expect((await pub.findExisting(JOB))?.remoteId).toBe('mine');
    const items = await pub.listRecentUploads(10);
    expect(items[0]!.jobTag).toBe(`eli5job-${JOB}`);
  });

  it('findExisting returns null when absent, and never matches by title', async () => {
    const { pub } = channel([{ id: 'a', title: JOB }, { id: 'b', title: `eli5job-${JOB}`, tags: ['eli5job-j_20261215120000_ffffff'] }]);
    expect(await pub.findExisting(JOB)).toBeNull();
  });

  it('a playlistItems.list 500 is retried and succeeds on the second call', async () => {
    const { s, pub } = channel([{ id: 'mine', tags: [`eli5job-${JOB}`] }]);
    s.playlistList.mockRejectedValueOnce(googleError(500, 'backendError'));
    expect((await pub.findExisting(JOB))?.remoteId).toBe('mine');
    expect(s.playlistList).toHaveBeenCalledTimes(2);
  });

  it('a persistent failure throws a sanitized error; invalid_grant throws ReauthRequiredError without retrying', async () => {
    const { s, pub } = channel([{ id: 'mine' }]);
    s.playlistList.mockRejectedValue(googleError(503, 'backendError'));
    const err = (await pub.findExisting(JOB).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/YouTube API error 503/);
    expect(err.message).not.toContain('ya29');
    expect(s.playlistList).toHaveBeenCalledTimes(3);

    const c2 = channel([{ id: 'mine' }]);
    c2.s.channelsList.mockRejectedValue(
      Object.assign(new Error('Request failed'), { response: { status: 400, data: { error: 'invalid_grant' } } }),
    );
    await expect(c2.pub.findExisting(JOB)).rejects.toBeInstanceOf(ReauthRequiredError);
    expect(c2.s.channelsList).toHaveBeenCalledTimes(1);
  });

  it('channels.list with no items throws instead of returning null', async () => {
    const { s, pub } = channel([{ id: 'mine', tags: [`eli5job-${JOB}`] }]);
    s.channelsList.mockResolvedValue({ data: { items: [] } });
    await expect(pub.findExisting(JOB)).rejects.toThrow(/uploads playlist/);
  });

  it('youtube find / recent reports; the fake or a missing publisher is refused', async () => {
    const { pub } = channel([{ id: 'mine', tags: [`eli5job-${JOB}`] }, { id: 'x' }]);
    expect(await youtubeFind(pub, JOB)).toEqual({ jobId: JOB, found: true, remoteId: 'mine', url: 'https://youtu.be/mine', privacyReported: 'private', publishAt: null });
    expect(await youtubeFind(pub, 'j_20261215120000_000000')).toEqual({ jobId: 'j_20261215120000_000000', found: false });
    const recent = await youtubeRecent(pub, 20);
    expect(recent.count).toBe(2);
    expect(recent.items.map((i) => i.remoteId)).toEqual(['mine', 'x']);
    await expect(youtubeRecent(createFakePublisher(), 5)).rejects.toThrow(/provider is fake/);
    await expect(youtubeFind(undefined, JOB)).rejects.toThrow(/not enabled/);
  });
});
