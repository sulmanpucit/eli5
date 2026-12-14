import type { ScheduleConfig } from '@eli5/core';
import type { SlotRow } from '../db/schema.js';
import { addDays } from './slots.js';

/**
 * OPS-02 ramp (D-09 / D-10). Pure: no clock, no I/O. Stored as JSON in ops_state 'ramp'.
 */
export interface RampState {
  /** Videos per day = active slot indexes [0, level). */
  level: number;
  /** Consecutive clean days at this level (neutral days do not break it). */
  cleanStreak: number;
  /** Recent bad days ('YYYY-MM-DD'), only those inside ramp.stepDownWindowDays. */
  badDates: string[];
  /** Last day already judged; the next evaluation starts the day after. */
  lastEvaluatedDate: string;
  /** Date ('YYYY-MM-DD') of the last level change, or null. */
  changedAt: string | null;
}

export type DayVerdict = 'clean' | 'bad' | 'neutral';

export interface DayRecord {
  date: string;
  verdict: DayVerdict;
}

/**
 * One day's verdict from its slot rows. Any active index with no row, or a row that is failed, skipped or
 * still running -> bad. All active rows blocked (kill switch) -> neutral (the owner paused it; not the
 * pipeline's fault). All active rows scheduled or published -> clean. Anything else (planned, or a mix of
 * blocked and filled) -> neutral. Inactive indexes are ignored.
 */
export function dayVerdict(rows: SlotRow[], activeIndexes: number[]): DayVerdict {
  const statuses = activeIndexes.map((i) => rows.find((r) => r.slotIndex === i)?.status ?? null);
  if (statuses.some((s) => s === null || s === 'failed' || s === 'skipped' || s === 'running')) return 'bad';
  if (statuses.every((s) => s === 'scheduled' || s === 'published')) return 'clean';
  return 'neutral';
}

function dayDiff(later: string, earlier: string): number {
  return Math.round((Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / 86_400_000);
}

export interface EvaluateRampInput {
  state: RampState | null;
  /** Day verdicts; only dates after state.lastEvaluatedDate and before `today` are used. */
  days: DayRecord[];
  /** First date not yet judged (see rampEvaluationDate). */
  today: string;
  cfg: ScheduleConfig;
}

/**
 * D-09 / D-10: judge each unjudged day in order. Clean: streak + 1, and at streak >= stepUpAfterCleanDays
 * below maxLevel step up (streak 0). Bad: streak 0, remember the date, and at level > 1 with
 * >= stepDownBadDays bad days inside stepDownWindowDays step down (streak 0, bad dates cleared). Neutral:
 * nothing. With no state the ramp starts at ramp.startLevel and judges nothing before yesterday.
 * Idempotent: a second call with the same `today` changes nothing. `change` is the net direction.
 */
export function evaluateRamp(x: EvaluateRampInput): { state: RampState; change: 'up' | 'down' | null } {
  const r = x.cfg.ramp;
  const yesterday = addDays(x.today, -1);
  if (!x.state) {
    return {
      state: { level: r.startLevel, cleanStreak: 0, badDates: [], lastEvaluatedDate: yesterday, changedAt: null },
      change: null,
    };
  }
  const start = x.state;
  if (start.lastEvaluatedDate >= yesterday) return { state: start, change: null };

  const s: RampState = { ...start, badDates: [...start.badDates] };
  const days = x.days
    .filter((d) => d.date > start.lastEvaluatedDate && d.date < x.today)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const maxLevel = Math.max(1, r.maxLevel);
  for (const d of days) {
    s.badDates = s.badDates.filter((b) => dayDiff(d.date, b) < r.stepDownWindowDays);
    if (d.verdict === 'clean') {
      s.cleanStreak += 1;
      if (s.level < maxLevel && s.cleanStreak >= r.stepUpAfterCleanDays) {
        s.level += 1;
        s.cleanStreak = 0;
        s.changedAt = x.today;
      }
    } else if (d.verdict === 'bad') {
      s.cleanStreak = 0;
      if (!s.badDates.includes(d.date)) s.badDates.push(d.date);
      if (s.level > 1 && s.badDates.length >= r.stepDownBadDays) {
        s.level -= 1;
        s.badDates = [];
        s.changedAt = x.today;
      }
    }
  }
  s.badDates = s.badDates.filter((b) => dayDiff(yesterday, b) < r.stepDownWindowDays);
  s.lastEvaluatedDate = yesterday;
  const change = s.level > start.level ? 'up' : s.level < start.level ? 'down' : null;
  return { state: s, change };
}
