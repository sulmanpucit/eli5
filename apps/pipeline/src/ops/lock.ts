import type { Repo } from '../db/repo.js';

/** ops_state key of the publish lease. */
export const PIPELINE_LOCK_KEY = 'pipeline_lock';

type LeaseRepo = Pick<Repo, 'opsState'>;

/**
 * WR-02: Actions concurrency serialises workflow runs; this lease also stops a host run racing an Actions run
 * against the same Turso DB. A single compare-and-set statement takes the lease when it is free, expired or
 * already held by `holder`, and sets it to expire `ttlMs` after `now`. Returns false when someone else holds a
 * valid lease: the caller must stop before any paid call (T-04-05-01).
 */
export async function acquireLock(repo: LeaseRepo, holder: string, now: Date, ttlMs: number): Promise<boolean> {
  return repo.opsState.tryLease(PIPELINE_LOCK_KEY, holder, new Date(now.getTime() + ttlMs).toISOString(), now.toISOString());
}

/** WR-02: free the lease, only when `holder` holds it (an expired lease taken over by another run is left alone). */
export async function releaseLock(repo: LeaseRepo, holder: string): Promise<void> {
  await repo.opsState.releaseLease(PIPELINE_LOCK_KEY, holder);
}
