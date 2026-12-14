import { randomUUID } from 'node:crypto';
import type { Client, InStatement } from '@libsql/client';
import type { AppConfig, HeartbeatConfig, Notifier } from '@eli5/core';
import { isNoSuchTable, withClient, type PreflightTarget } from '../db/preflight.js';
import { isKillSwitchOn } from '../orchestrator/switches.js';

/**
 * OPS-04 / D-15: the heartbeat (heartbeat.yml, every 6 h off the hour). It catches the two silent failures
 * the per-run alerts cannot: the channel went quiet (nothing published or scheduled for silenceHours while
 * publishing is on), and the schedule stopped (no plan/publish/catch-up run for maxRunGapHours, e.g. the
 * publish workflow was disabled after 60 days without commits). Repeat alerts are throttled to one per
 * throttleHours. Accepted limit (D-15): a total GitHub Actions outage stops the heartbeat too.
 *
 * Raw libSQL (no migrator, never prints the URL or token) and parameterised SQL only (T-04-09-04).
 */

export type HeartbeatReason = 'silence' | 'stale_run';

/** Runs that show the schedule fired. The heartbeat's own rows (kind 'heartbeat') never count. */
export const SCHEDULE_RUN_KINDS = ['plan', 'publish', 'catchup'] as const;
export const HEARTBEAT_KEY = 'heartbeat';
const RAMP_KEY = 'ramp';
const HOUR_MS = 3_600_000;

export interface HeartbeatCheckInput {
  now: Date;
  /** updatedAt of the newest uploads row with status 'posted' (a scheduled video is posted too), or null. */
  lastPostedAt: string | null;
  /** startedAt of the newest plan/publish/catch-up pipeline_runs row, or null. */
  lastRunAt: string | null;
  rampLevel: number;
  killSwitch: boolean;
  lastAlertAt: string | null;
  cfg: HeartbeatConfig;
}

export interface HeartbeatCheck {
  alert: boolean;
  reasons: HeartbeatReason[];
  /** True when there is something to report but the previous alert is younger than throttleHours. */
  suppressed: boolean;
}

const ageMs = (now: Date, iso: string | null): number => {
  if (iso === null) return Number.POSITIVE_INFINITY;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : now.getTime() - t;
};

/** Pure decision (injected clock). */
export function checkHeartbeat(x: HeartbeatCheckInput): HeartbeatCheck {
  const reasons: HeartbeatReason[] = [];
  // Silence only matters while publishing is on: the kill switch is off and at least one slot is active.
  if (!x.killSwitch && x.rampLevel >= 1 && ageMs(x.now, x.lastPostedAt) >= x.cfg.silenceHours * HOUR_MS) reasons.push('silence');
  // The plan job runs (and records a row) even under the kill switch, so a stale schedule always counts.
  if (ageMs(x.now, x.lastRunAt) > x.cfg.maxRunGapHours * HOUR_MS) reasons.push('stale_run');
  if (reasons.length === 0) return { alert: false, reasons, suppressed: false };
  const suppressed = x.lastAlertAt !== null && ageMs(x.now, x.lastAlertAt) < x.cfg.throttleHours * HOUR_MS;
  return { alert: !suppressed, reasons, suppressed };
}

export interface HeartbeatReport {
  alert: boolean;
  reasons: Array<HeartbeatReason | 'migrations_pending'>;
  suppressed: boolean;
  lastPostedAt: string | null;
  lastRunAt: string | null;
  rampLevel: number | null;
  killSwitch: boolean;
  runId: string | null;
}

export interface RunHeartbeatInput {
  db: PreflightTarget;
  config: AppConfig;
  env: Record<string, string | undefined>;
  notifier: Notifier;
  now: Date;
}

const hoursSince = (now: Date, iso: string): number => Math.floor((now.getTime() - Date.parse(iso)) / HOUR_MS);

/** The owner-facing text for the reasons (plain text; the Telegram adapter escapes it). */
export function heartbeatMessage(now: Date, check: HeartbeatCheck, x: { lastPostedAt: string | null; lastRunAt: string | null; cfg: HeartbeatConfig }): string {
  const lines: string[] = [];
  if (check.reasons.includes('silence')) {
    lines.push(
      x.lastPostedAt !== null && !Number.isNaN(Date.parse(x.lastPostedAt))
        ? `Nothing published or scheduled for ${hoursSince(now, x.lastPostedAt)} h (last: ${x.lastPostedAt}).`
        : `Nothing has been published or scheduled yet (silence limit ${x.cfg.silenceHours} h).`,
    );
  }
  if (check.reasons.includes('stale_run')) {
    lines.push(
      x.lastRunAt !== null && !Number.isNaN(Date.parse(x.lastRunAt))
        ? `No pipeline run since ${x.lastRunAt} (${hoursSince(now, x.lastRunAt)} h); check that the publish workflow is enabled.`
        : 'No pipeline run recorded; check that the publish workflow is enabled.',
    );
  }
  return lines.join('\n').slice(0, 2000);
}

const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

function parseJson(text: unknown): Record<string, unknown> | null {
  if (typeof text !== 'string') return null;
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function readOps(c: Client, key: string): Promise<Record<string, unknown> | null> {
  const rs = await c.execute({ sql: 'SELECT value FROM ops_state WHERE key = ?', args: [key] });
  return parseJson(rs.rows[0]?.value);
}

/**
 * Read the state DB, decide, alert at most once (both reasons in one message), record a 'heartbeat'
 * pipeline_runs row and, only when it alerted, ops_state 'heartbeat'.lastAlertAt.
 */
export async function runHeartbeat(x: RunHeartbeatInput): Promise<HeartbeatReport> {
  const killSwitch = isKillSwitchOn(x.config, x.env);
  const nowIso = x.now.toISOString();
  return withClient(x.db, async (c) => {
    let lastPostedAt: string | null;
    let lastRunAt: string | null;
    let rampLevel: number;
    let lastAlertAt: string | null;
    try {
      const posted = await c.execute({ sql: 'SELECT max(updatedAt) AS t FROM uploads WHERE status = ?', args: ['posted'] });
      lastPostedAt = str(posted.rows[0]?.t);
      const kinds = [...SCHEDULE_RUN_KINDS];
      const runs = await c.execute({
        sql: `SELECT max(startedAt) AS t FROM pipeline_runs WHERE kind IN (${kinds.map(() => '?').join(', ')})`,
        args: kinds,
      });
      lastRunAt = str(runs.rows[0]?.t);
      const ramp = await readOps(c, RAMP_KEY);
      const level = Number(ramp?.level);
      rampLevel = Number.isInteger(level) && level >= 1 ? level : x.config.schedule.ramp.startLevel;
      lastAlertAt = str((await readOps(c, HEARTBEAT_KEY))?.lastAlertAt);
    } catch (e) {
      if (!isNoSuchTable(e)) throw e;
      // A DB without the Phase 4 tables cannot be checked; say so instead of failing silently.
      await x.notifier.alert({
        level: 'warn',
        stage: 'heartbeat',
        kind: 'heartbeat',
        message: 'Heartbeat: the state DB is missing Phase 4 tables; run `pnpm eli5 db migrate`.',
      });
      return { alert: true, reasons: ['migrations_pending'], suppressed: false, lastPostedAt: null, lastRunAt: null, rampLevel: null, killSwitch, runId: null };
    }

    const check = checkHeartbeat({ now: x.now, lastPostedAt, lastRunAt, rampLevel, killSwitch, lastAlertAt, cfg: x.config.heartbeat });
    if (check.alert) {
      await x.notifier.alert({
        level: 'warn',
        stage: 'heartbeat',
        kind: 'heartbeat',
        message: heartbeatMessage(x.now, check, { lastPostedAt, lastRunAt, cfg: x.config.heartbeat }),
      });
    }

    const runId = `r_${randomUUID()}`;
    const outcome = check.reasons.length === 0 ? 'ok' : `${check.alert ? 'alert' : 'suppressed'}:${check.reasons.join('+')}`;
    const writes: InStatement[] = [
      {
        sql: 'INSERT INTO pipeline_runs (id, kind, trigger, startedAt, finishedAt, outcome) VALUES (?, ?, ?, ?, ?, ?)',
        args: [runId, 'heartbeat', null, nowIso, nowIso, outcome],
      },
    ];
    if (check.alert) {
      writes.push({
        sql:
          'INSERT INTO ops_state (key, value, updatedAt) VALUES (?, ?, ?) ' +
          'ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt',
        args: [HEARTBEAT_KEY, JSON.stringify({ lastAlertAt: nowIso, reasons: check.reasons }), nowIso],
      });
    }
    await c.batch(writes, 'write');

    const report: HeartbeatReport = { alert: check.alert, reasons: check.reasons, suppressed: check.suppressed, lastPostedAt, lastRunAt, rampLevel, killSwitch, runId };
    return report;
  });
}
