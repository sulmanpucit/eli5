import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PublishError, type FoundUpload, type PublishMetadata } from '@eli5/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FakePublisher } from '../src/adapters/publish/fake.js';
import { decideReconcile } from '../src/ops/reconcile.js';
import { ReauthRequiredError } from '../src/security/errors.js';
import { UploadFailedError, UploadInterruptedError, UploadNeedsAttentionError, uploadStage } from '../src/stages/upload.js';
import { makeTestDeps, silent, type TestDeps } from './helpers/deps.js';

const NOW = new Date('2026-12-15T12:00:00Z');
const minsAgo = (m: number): string => new Date(NOW.getTime() - m * 60_000).toISOString();
const CFG = { firstCheckAfterMin: 30, recheckAfterMin: 10, maxAutoReuploads: 1, autoReupload: true };
const FOUND: FoundUpload = { remoteId: 'yt_found', url: 'https://youtu.be/yt_found', privacyReported: 'private', publishAt: null };

type Row = Parameters<typeof decideReconcile>[0]['row'];
const row = (over: Partial<Row> = {}): Row => ({
  status: 'interrupted',
  attempts: 1,
  attemptStartedAt: minsAgo(45),
  reconcileFirstMissingAt: null,
  updatedAt: minsAgo(45),
  ...over,
});

describe('decideReconcile (D-01 / D-04 / D-05, pure)', () => {
  it('found -> posted', () => {
    const d = decideReconcile({ row: row(), lookup: { found: FOUND }, now: NOW, cfg: CFG });
    expect(d).toEqual({ action: 'posted', found: FOUND });
  });

  it('the lookup itself failed -> needs_attention (never re-upload blind)', () => {
    const d = decideReconcile({ row: row(), lookup: { error: 'quota' }, now: NOW, cfg: CFG });
    expect(d.action).toBe('needs_attention');
  });

  it('missing but the attempt is under firstCheckAfterMin old -> defer, no first-miss recorded', () => {
    const d = decideReconcile({ row: row({ attemptStartedAt: minsAgo(5) }), lookup: { missing: true }, now: NOW, cfg: CFG });
    expect(d).toMatchObject({ action: 'defer', firstMissingAt: null });
  });

  it('first miss after 30 min -> defer and record firstMissingAt = now', () => {
    const d = decideReconcile({ row: row(), lookup: { missing: true }, now: NOW, cfg: CFG });
    expect(d).toMatchObject({ action: 'defer', firstMissingAt: NOW.toISOString() });
  });

  it('second miss under recheckAfterMin after the first -> defer, keeps firstMissingAt', () => {
    const first = minsAgo(5);
    const d = decideReconcile({ row: row({ reconcileFirstMissingAt: first }), lookup: { missing: true }, now: NOW, cfg: CFG });
    expect(d).toMatchObject({ action: 'defer', firstMissingAt: first });
  });

  it('second miss >= 10 min after the first, attempts 1, autoReupload on -> reupload', () => {
    const d = decideReconcile({ row: row({ reconcileFirstMissingAt: minsAgo(15) }), lookup: { missing: true }, now: NOW, cfg: CFG });
    expect(d).toEqual({ action: 'reupload' });
  });

  it('exactly recheckAfterMin after the first miss counts as clearly missing', () => {
    const d = decideReconcile({ row: row({ reconcileFirstMissingAt: minsAgo(10) }), lookup: { missing: true }, now: NOW, cfg: CFG });
    expect(d.action).toBe('reupload');
  });

  it('attempts already 2 -> needs_attention (D-05 cap)', () => {
    const d = decideReconcile({
      row: row({ attempts: 2, reconcileFirstMissingAt: minsAgo(15) }),
      lookup: { missing: true },
      now: NOW,
      cfg: CFG,
    });
    expect(d.action).toBe('needs_attention');
    expect(d.action === 'needs_attention' && d.reason).toMatch(/cap/);
  });

  it('autoReupload off -> needs_attention naming the switch', () => {
    const d = decideReconcile({
      row: row({ reconcileFirstMissingAt: minsAgo(15) }),
      lookup: { missing: true },
      now: NOW,
      cfg: { ...CFG, autoReupload: false },
    });
    expect(d.action).toBe('needs_attention');
    expect(d.action === 'needs_attention' && d.reason).toContain('auto re-upload disabled');
  });

  it('attemptStartedAt null falls back to updatedAt', () => {
    const young = decideReconcile({ row: row({ attemptStartedAt: null, updatedAt: minsAgo(5) }), lookup: { missing: true }, now: NOW, cfg: CFG });
    expect(young).toMatchObject({ action: 'defer', firstMissingAt: null });
    const old = decideReconcile({ row: row({ attemptStartedAt: null, updatedAt: minsAgo(40) }), lookup: { missing: true }, now: NOW, cfg: CFG });
    expect(old).toMatchObject({ action: 'defer', firstMissingAt: NOW.toISOString() });
  });

  it('found wins even when the cap is reached', () => {
    const d = decideReconcile({ row: row({ attempts: 5 }), lookup: { found: FOUND }, now: NOW, cfg: CFG });
    expect(d.action).toBe('posted');
  });
});

describe('uploadStage reconcile-first state machine (D-01 / D-03 / D-06 / WR-14)', () => {
  let t: TestDeps | undefined;
  const JOB = 'job-reconcile-unit';
  const META: PublishMetadata = { title: 'Why is the sky blue? #Shorts', description: 'd', tags: [] };
  let videoPath: string;
  let coverPath: string;

  const fake = (): FakePublisher => t!.deps.publishers.youtube as FakePublisher;
  const run = (extra: { dryRun?: boolean } = {}) =>
    uploadStage(t!.deps, { id: JOB }, { videoPath }, META, { logger: silent, now: () => NOW, coverPath, ...extra });

  beforeEach(async () => {
    t = await makeTestDeps({ config: (c) => void (c.reconcile.autoReupload = true) });
    await t.deps.repo.jobs.create({ id: JOB, dir: path.join(t.tmp, 'runs', JOB) });
    videoPath = path.join(t.tmp, 'video.mp4');
    coverPath = path.join(t.tmp, 'cover.jpg');
    await writeFile(videoPath, 'not really an mp4');
    await writeFile(coverPath, 'not really a jpeg');
    delete (t.deps.env as Record<string, string | undefined>).ELI5_KILL_SWITCH;
    delete (t.deps.env as Record<string, string | undefined>).ELI5_DRY_RUN;
  });

  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  const seed = (over: { status?: 'interrupted' | 'uploading'; attempts?: number; attemptStartedAt?: string | null; reconcileFirstMissingAt?: string | null }) =>
    t!.deps.repo.uploads.set(JOB, 'youtube', {
      status: over.status ?? 'interrupted',
      attempts: over.attempts ?? 1,
      attemptStartedAt: over.attemptStartedAt === undefined ? minsAgo(45) : over.attemptStartedAt,
      reconcileFirstMissingAt: over.reconcileFirstMissingAt ?? null,
    });

  it('interrupted row found on the platform -> posted, no publish, one info alert, thumbnail attempted', async () => {
    await seed({});
    fake().existing.set(JOB, FOUND);
    const alert = vi.spyOn(t!.deps.notifier, 'alert');

    const out = await run();
    expect(out.status).toBe('posted');
    expect(out.remoteId).toBe('yt_found');
    expect(out.url).toBe('https://youtu.be/yt_found');
    expect(fake().calls).toHaveLength(0);
    expect(fake().findCalls).toEqual([JOB]);
    expect(alert.mock.calls.map((c) => c[0].level)).toEqual(['info']);
    expect(fake().thumbnailCalls).toEqual([{ remoteId: 'yt_found', coverPath }]);
    expect((await t!.deps.repo.uploads.get(JOB, 'youtube'))?.thumbnail).toBe('set');
  });

  it('an "uploading" marker is looked up before anything else', async () => {
    await seed({ status: 'uploading', attemptStartedAt: minsAgo(2) });
    const out = await run();
    expect(fake().findCalls).toEqual([JOB]);
    expect(fake().calls).toHaveLength(0);
    expect(out.status).toBe('interrupted');
  });

  it('lookup throws -> UploadNeedsAttentionError, no publish, error alert', async () => {
    await seed({});
    fake().findError = new Error('quota exceeded');
    const alert = vi.spyOn(t!.deps.notifier, 'alert');

    await expect(run()).rejects.toBeInstanceOf(UploadNeedsAttentionError);
    expect(fake().calls).toHaveLength(0);
    const errors = alert.mock.calls.map((c) => c[0]).filter((a) => a.level === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain(JOB);
    expect((await t!.deps.repo.uploads.get(JOB, 'youtube'))?.status).toBe('interrupted');
  });

  it('interrupted row only 5 min old -> deferred: still interrupted, reconcileCheckedAt set, no publish', async () => {
    await seed({ attemptStartedAt: minsAgo(5) });
    const out = await run();
    expect(out.status).toBe('interrupted');
    expect(out.reconcileCheckedAt).toBe(NOW.toISOString());
    expect(out.reconcileFirstMissingAt).toBeNull();
    expect(fake().calls).toHaveLength(0);
  });

  it('clearly missing with autoReupload on -> re-uploads exactly once (attempts 2)', async () => {
    await seed({ reconcileFirstMissingAt: minsAgo(15) });
    const out = await run();
    expect(fake().calls).toHaveLength(1);
    expect(out.status).toBe('posted');
    expect(out.attempts).toBe(2);
    expect(out.attemptStartedAt).toBe(NOW.toISOString());
    expect(out.reconcileFirstMissingAt).toBeNull();
  });

  it('clearly missing but a dry run -> no re-upload, the interrupted evidence is kept', async () => {
    await seed({ reconcileFirstMissingAt: minsAgo(15) });
    const out = await run({ dryRun: true });
    expect(fake().calls).toHaveLength(0);
    expect(out.status).toBe('interrupted');
    expect(out.attempts).toBe(1);
  });

  it('publish throws PublishError("unknown") -> row interrupted with attemptStartedAt, UploadInterruptedError', async () => {
    fake().nextPublishError = new PublishError('unknown', 'socket hang up');
    await expect(run()).rejects.toBeInstanceOf(UploadInterruptedError);
    const r = await t!.deps.repo.uploads.get(JOB, 'youtube');
    expect(r?.status).toBe('interrupted');
    expect(r?.attemptStartedAt).toBe(NOW.toISOString());
    expect(r?.lastError).toContain('socket hang up');
  });

  it('a plain Error from publish is treated as unknown, never failed', async () => {
    fake().nextPublishError = new Error('ECONNRESET');
    await expect(run()).rejects.toBeInstanceOf(UploadInterruptedError);
    expect((await t!.deps.repo.uploads.get(JOB, 'youtube'))?.status).toBe('interrupted');
  });

  it('publish throws PublishError("rejected") -> row failed, UploadFailedError', async () => {
    fake().nextPublishError = new PublishError('rejected', 'invalid title');
    await expect(run()).rejects.toBeInstanceOf(UploadFailedError);
    expect((await t!.deps.repo.uploads.get(JOB, 'youtube'))?.status).toBe('failed');
  });

  it('publish throws ReauthRequiredError -> row failed', async () => {
    fake().nextPublishError = new ReauthRequiredError('youtube', 'token revoked');
    await expect(run()).rejects.toBeInstanceOf(UploadFailedError);
    expect((await t!.deps.repo.uploads.get(JOB, 'youtube'))?.status).toBe('failed');
  });

  it('publish succeeds but the "posted" DB write fails -> UploadInterruptedError, never UploadFailedError (WR-14)', async () => {
    const repoUploads = t!.deps.repo.uploads;
    const original = repoUploads.set.bind(repoUploads);
    let thrown = false;
    vi.spyOn(repoUploads, 'set').mockImplementation(async (jobId, platform, patch) => {
      if (!thrown && patch.status === 'posted') {
        thrown = true;
        throw new Error('db unavailable');
      }
      return original(jobId, platform, patch);
    });

    const err = await run().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UploadInterruptedError);
    expect(err).not.toBeInstanceOf(UploadFailedError);
    expect(fake().calls).toHaveLength(1);
    const r = await t!.deps.repo.uploads.get(JOB, 'youtube');
    expect(r?.status).toBe('interrupted');
    expect(r?.remoteId).toBe('fake_' + JOB);
  });
});
