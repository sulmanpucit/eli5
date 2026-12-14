import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type OpenDb } from '../src/db/client.js';
import { createRepo, type Repo } from '../src/db/repo.js';
import { acquireLock, releaseLock } from '../src/ops/lock.js';

const T0 = new Date('2026-12-15T12:17:00Z');
const TTL = 100 * 60_000;
const later = (ms: number): Date => new Date(T0.getTime() + ms);

describe('WR-02 pipeline lease (ops_state pipeline_lock)', () => {
  let tmp: string;
  let open: OpenDb;
  let repo: Repo;

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-lock-'));
    open = await openDb({ url: `file:${path.join(tmp, 'state.db')}` });
    repo = createRepo(open.db);
  });

  afterEach(async () => {
    open.close();
    await rm(tmp, { recursive: true, force: true });
  });

  it('A acquires a free lease', async () => {
    expect(await acquireLock(repo, 'A', T0, TTL)).toBe(true);
    expect(await repo.opsState.get<{ holder: string; until: string }>('pipeline_lock')).toEqual({
      holder: 'A',
      until: later(TTL).toISOString(),
    });
  });

  it('B is refused while A holds a valid lease', async () => {
    await acquireLock(repo, 'A', T0, TTL);
    expect(await acquireLock(repo, 'B', later(60_000), TTL)).toBe(false);
    expect((await repo.opsState.get<{ holder: string }>('pipeline_lock'))?.holder).toBe('A');
  });

  it('B acquires once A\'s lease has expired', async () => {
    await acquireLock(repo, 'A', T0, TTL);
    expect(await acquireLock(repo, 'B', later(TTL + 1000), TTL)).toBe(true);
    expect((await repo.opsState.get<{ holder: string }>('pipeline_lock'))?.holder).toBe('B');
  });

  it('A can re-acquire (extend) its own lease', async () => {
    await acquireLock(repo, 'A', T0, TTL);
    expect(await acquireLock(repo, 'A', later(60_000), TTL)).toBe(true);
  });

  it('release by B does not free A\'s lease; release by A does', async () => {
    await acquireLock(repo, 'A', T0, TTL);
    await releaseLock(repo, 'B');
    expect(await acquireLock(repo, 'B', later(60_000), TTL)).toBe(false);
    await releaseLock(repo, 'A');
    expect(await acquireLock(repo, 'B', later(60_000), TTL)).toBe(true);
  });

  it('opsState.set / get round-trips JSON', async () => {
    await repo.opsState.set('ramp', { level: 2 });
    expect(await repo.opsState.get('ramp')).toEqual({ level: 2 });
    expect(await repo.opsState.get('missing')).toBeNull();
  });
});
