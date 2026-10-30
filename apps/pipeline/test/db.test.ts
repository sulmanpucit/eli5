import { describe, expect, it } from 'vitest';
import { createClient } from '@libsql/client';
import { openDb } from '../src/db/client.js';
import { createRepo } from '../src/db/repo.js';

const TABLES = ['__drizzle_migrations', 'job_stages', 'jobs', 'oauth_tokens', 'topics', 'uploads'];

describe('libSQL state (FND-04)', () => {
  it('applies the committed migrations on :memory:', async () => {
    const { client, close } = await openDb({ url: ':memory:' });
    const rs = await client.execute("select name from sqlite_master where type = 'table' order by name");
    const names = rs.rows.map((r) => String(r.name));
    for (const t of TABLES) expect(names).toContain(t);
    close();
  });

  it('is idempotent: re-opening a migrated file DB applies nothing new', async () => {
    const os = await import('node:os');
    const path = await import('node:path');
    const { mkdtemp, rm } = await import('node:fs/promises');
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-db-'));
    const url = `file:${path.join(tmp, 'nested', 'state.db')}`;
    (await openDb({ url })).close();
    (await openDb({ url })).close();
    const c = createClient({ url });
    const rs = await c.execute('select count(*) as n from __drizzle_migrations');
    expect(Number(rs.rows[0]!.n)).toBeGreaterThanOrEqual(1);
    c.close();
    await rm(tmp, { recursive: true, force: true });
  });

  it('moves a topic new -> in_progress -> used', async () => {
    const { db, close } = await openDb({ url: ':memory:' });
    const repo = createRepo(db);
    const topic = { id: 'cli-00000001', question: 'Why do owls hoot?', category: 'cli', source: 'cli' as const };
    expect(await repo.topics.upsertCliTopic(topic)).toEqual(topic);
    expect((await repo.topics.getStatusMap()).get(topic.id)).toBe('new');

    await repo.jobs.create({ id: 'j1', dir: '/tmp/j1' });
    await repo.topics.markInProgress(topic, 'j1');
    expect((await repo.topics.get(topic.id))).toMatchObject({ status: 'in_progress', jobId: 'j1' });

    await repo.topics.markUsed(topic.id);
    expect((await repo.topics.getStatusMap()).get(topic.id)).toBe('used');

    await repo.topics.markRejected(topic.id, 'misleading claim');
    expect(await repo.topics.get(topic.id)).toMatchObject({ status: 'rejected', rejectReason: 'misleading claim' });

    // Same question again through --topic keeps the stored id (unique question constraint).
    const again = await repo.topics.upsertCliTopic({ ...topic, id: 'cli-ffffffff' });
    expect(again.id).toBe(topic.id);
    close();
  });

  it('tracks jobs and finds the latest running one', async () => {
    const { db, close } = await openDb({ url: ':memory:' });
    const repo = createRepo(db);
    expect(await repo.jobs.findRunning()).toBeNull();
    await repo.jobs.create({ id: 'j1', dir: '/tmp/j1' });
    expect((await repo.jobs.findRunning())?.id).toBe('j1');
    await repo.jobs.setStatus('j1', 'failed', 'boom');
    expect(await repo.jobs.get('j1')).toMatchObject({ status: 'failed', error: 'boom' });
    expect(await repo.jobs.findRunning()).toBeNull();
    close();
  });

  it('upserts an upload row by (jobId, platform)', async () => {
    const { db, close } = await openDb({ url: ':memory:' });
    const repo = createRepo(db);
    await repo.uploads.set('j1', 'youtube', { status: 'uploading', attempts: 1 });
    const posted = await repo.uploads.set('j1', 'youtube', { status: 'posted', remoteId: 'abc' });
    expect(posted).toMatchObject({ jobId: 'j1', platform: 'youtube', status: 'posted', remoteId: 'abc', attempts: 1 });
    await repo.uploads.set('j2', 'youtube', { status: 'skipped_dry_run' });
    expect((await repo.uploads.get('j2', 'youtube'))?.status).toBe('skipped_dry_run');
    expect((await repo.uploads.get('j1', 'youtube'))?.remoteId).toBe('abc');
    close();
  });

  it('upserts stage rows and oauth tokens', async () => {
    const { db, close } = await openDb({ url: ':memory:' });
    const repo = createRepo(db);
    await repo.stages.markRunning('j1', 'tts', { provider: 'fake' });
    expect((await repo.stages.get('j1', 'tts'))?.status).toBe('running');
    await repo.stages.markDone('j1', 'tts', { artifactPath: '/x/tts.json', sha256: 'abc', provider: 'fake' });
    expect(await repo.stages.get('j1', 'tts')).toMatchObject({ status: 'done', sha256: 'abc', provider: 'fake' });

    await repo.tokens.upsert({ platform: 'youtube', accountId: 'me', ciphertext: 'c1', keyVersion: 'v1', scopes: 's' });
    await repo.tokens.upsert({ platform: 'youtube', accountId: 'me', ciphertext: 'c2', keyVersion: 'v1', scopes: 's' });
    expect((await repo.tokens.get('youtube'))?.ciphertext).toBe('c2');
    expect((await repo.tokens.get('youtube', 'me'))?.ciphertext).toBe('c2');
    expect(await repo.tokens.get('tiktok')).toBeNull();
    close();
  });
});
