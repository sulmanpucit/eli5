import type { FoundUpload, ReconcileConfig } from '@eli5/core';
import type { UploadRow } from '../db/schema.js';

/** The outcome of looking a job up on the platform (publisher.findExisting). */
export type ReconcileLookup = { found: FoundUpload } | { missing: true } | { error: string };

export type ReconcileDecision =
  | { action: 'posted'; found: FoundUpload }
  | { action: 'needs_attention'; reason: string }
  /** Not yet "clearly missing" (D-04): keep the row interrupted; firstMissingAt is the value to persist. */
  | { action: 'defer'; reason: string; firstMissingAt: string | null }
  | { action: 'reupload' };

export interface ReconcileInput {
  row: Pick<UploadRow, 'status' | 'attempts' | 'attemptStartedAt' | 'reconcileFirstMissingAt' | 'updatedAt'>;
  lookup: ReconcileLookup;
  /** Injected clock (never read inside). */
  now: Date;
  cfg: Pick<ReconcileConfig, 'firstCheckAfterMin' | 'recheckAfterMin' | 'maxAutoReuploads' | 'autoReupload'>;
}

const MIN = 60_000;

function minutesSince(iso: string, now: Date): number {
  const t = Date.parse(iso);
  // An unparseable timestamp counts as "just now": the safe direction (defer, never re-upload early).
  return Number.isNaN(t) ? 0 : (now.getTime() - t) / MIN;
}

/**
 * PUB-05 / D-01 / D-04 / D-05 (RESEARCH Pattern 3), pure. Order:
 * found → posted; lookup failed → needs_attention (never re-upload blind);
 * attempt younger than firstCheckAfterMin → defer; first miss → defer and record firstMissingAt = now;
 * second miss younger than recheckAfterMin after the first → defer; attempts at the cap (1 + maxAutoReuploads)
 * → needs_attention; reconcile.autoReupload off → needs_attention; else reupload.
 */
export function decideReconcile({ row, lookup, now, cfg }: ReconcileInput): ReconcileDecision {
  if ('found' in lookup) return { action: 'posted', found: lookup.found };
  if ('error' in lookup) return { action: 'needs_attention', reason: `platform lookup failed: ${lookup.error}` };

  const startedAt = row.attemptStartedAt ?? row.updatedAt;
  const age = minutesSince(startedAt, now);
  if (age < cfg.firstCheckAfterMin) {
    return {
      action: 'defer',
      reason: `not found yet; attempt ${Math.floor(age)} min old (first check after ${cfg.firstCheckAfterMin} min)`,
      firstMissingAt: row.reconcileFirstMissingAt,
    };
  }
  if (!row.reconcileFirstMissingAt) {
    return {
      action: 'defer',
      reason: `first miss recorded; re-check after ${cfg.recheckAfterMin} min`,
      firstMissingAt: now.toISOString(),
    };
  }
  const sinceFirst = minutesSince(row.reconcileFirstMissingAt, now);
  if (sinceFirst < cfg.recheckAfterMin) {
    return {
      action: 'defer',
      reason: `still missing ${Math.floor(sinceFirst)} min after the first miss (re-check after ${cfg.recheckAfterMin} min)`,
      firstMissingAt: row.reconcileFirstMissingAt,
    };
  }
  if (row.attempts >= 1 + cfg.maxAutoReuploads) {
    return { action: 'needs_attention', reason: `clearly missing; automatic re-upload cap reached (D-05, ${row.attempts} attempts)` };
  }
  if (!cfg.autoReupload) {
    return { action: 'needs_attention', reason: 'clearly missing; auto re-upload disabled (reconcile.autoReupload)' };
  }
  return { action: 'reupload' };
}
