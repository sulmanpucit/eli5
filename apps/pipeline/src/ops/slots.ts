import { hhmmToMinutes, type ScheduleConfig } from '@eli5/core';
import type { SlotStatus } from '../db/schema.js';

/**
 * OPS-01 slot timing. Pure: every function takes `now` (no wall clock inside), all times are UTC.
 */

const MIN = 60_000;
const DAY_MS = 24 * 60 * MIN;

/** Why this run serves a slot: its own run window, the catch-up window (D-11), or an explicit index. */
export type SlotKind = 'slot' | 'catchup' | 'manual';

export interface ResolvedSlot {
  /** UTC date the slot goes live on ('YYYY-MM-DD'). */
  slotDate: string;
  slotIndex: number;
  /** ISO go-live time (D-07). */
  goLiveAt: string;
  kind: SlotKind;
}

export type Privacy = 'private' | 'unlisted' | 'public';

/** 'YYYY-MM-DD' of a Date (UTC). */
export function utcDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** 'YYYY-MM-DD' shifted by n days. */
export function addDays(date: string, n: number): string {
  return utcDate(new Date(Date.parse(`${date}T00:00:00.000Z`) + n * DAY_MS));
}

function goLive(date: string, cfg: ScheduleConfig, index: number): Date {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + hhmmToMinutes(cfg.slotsUtc[index]!) * MIN);
}

/** End of the catch-up window of slot `index` on `date` (the slot is settled after this). */
function windowEnd(date: string, cfg: ScheduleConfig, index: number): Date {
  const runAt = goLive(date, cfg, index).getTime() - cfg.leadMinutes * MIN;
  return new Date(runAt + (cfg.catchUpAfterMinutes + cfg.catchUpWindowMinutes) * MIN);
}

/**
 * D-07 / D-11: which slot this run serves, from the clock (a delayed or early cron still maps correctly).
 * For each slot i on today and yesterday (UTC): runAt = goLive - leadMinutes, catchAt = runAt +
 * catchUpAfterMinutes. kind 'slot' when runAt <= now < catchAt; 'catchup' when catchAt <= now <
 * catchAt + catchUpWindowMinutes. Otherwise null. An explicit index (workflow_dispatch) returns today's slot
 * as kind 'manual'. The schema guarantees the windows never overlap, so at most one slot matches.
 */
export function resolveSlot(now: Date, cfg: ScheduleConfig, explicitIndex?: number): ResolvedSlot | null {
  const today = utcDate(now);
  if (explicitIndex !== undefined) {
    if (!Number.isInteger(explicitIndex) || explicitIndex < 0 || explicitIndex >= cfg.slotsUtc.length) return null;
    return { slotDate: today, slotIndex: explicitIndex, goLiveAt: goLive(today, cfg, explicitIndex).toISOString(), kind: 'manual' };
  }
  const t = now.getTime();
  for (const date of [today, addDays(today, -1)]) {
    for (let i = 0; i < cfg.slotsUtc.length; i++) {
      const live = goLive(date, cfg, i);
      const runAt = live.getTime() - cfg.leadMinutes * MIN;
      const catchAt = runAt + cfg.catchUpAfterMinutes * MIN;
      const catchEnd = catchAt + cfg.catchUpWindowMinutes * MIN;
      let kind: SlotKind | null = null;
      if (t >= runAt && t < catchAt) kind = 'slot';
      else if (t >= catchAt && t < catchEnd) kind = 'catchup';
      if (kind) return { slotDate: date, slotIndex: i, goLiveAt: live.toISOString(), kind };
    }
  }
  return null;
}

/**
 * D-08: the publishAt to send. Only for a public config (a private/unlisted upload is never scheduled, and
 * privacy is never switched automatically, T-04-05-03), never for a catch-up (it publishes immediately,
 * D-11), and only when go-live is at least `minLeadMin` ahead (the YouTube adapter does not check the clock).
 */
export function publishAtFor(slot: ResolvedSlot, now: Date, privacy: Privacy, minLeadMin = 15): string | null {
  if (privacy !== 'public' || slot.kind === 'catchup') return null;
  const ahead = Date.parse(slot.goLiveAt) - now.getTime();
  return ahead >= minLeadMin * MIN ? slot.goLiveAt : null;
}

export type SlotSkipReason =
  | 'outside_window'
  | 'kill_switch'
  | 'inactive'
  | 'already_filled'
  | 'pending_upload'
  | 'already_attempted';

export interface SlotDecision {
  action: 'run' | 'skip';
  reason: SlotSkipReason | 'due';
}

export interface PlanSlotInput {
  slot: ResolvedSlot | null;
  rampLevel: number;
  /** The slot's row (null when none yet). */
  slotRow: { status: SlotStatus } | null;
  /** Status of the job on the slot row, when any. */
  slotJobStatus: string | null;
  killSwitch: boolean;
}

/**
 * D-07 / D-09 / D-11: does this tick do paid work? Order: no slot -> outside_window; kill switch ->
 * kill_switch; index >= ramp level (not manual) -> inactive (D-09: slot 1 waits for the ramp); slot already
 * scheduled/published -> already_filled; catch-up/manual on a slot whose job is upload_pending ->
 * pending_upload (never a second video while the first may be live, T-04-05-02); a slot run on a slot that
 * already ran -> already_attempted (the catch-up handles it); else run.
 */
export function planSlot(x: PlanSlotInput): SlotDecision {
  const { slot, slotRow } = x;
  if (!slot) return { action: 'skip', reason: 'outside_window' };
  if (x.killSwitch) return { action: 'skip', reason: 'kill_switch' };
  if (slot.slotIndex >= x.rampLevel && slot.kind !== 'manual') return { action: 'skip', reason: 'inactive' };
  const status = slotRow?.status ?? null;
  if (status === 'scheduled' || status === 'published') return { action: 'skip', reason: 'already_filled' };
  if (slot.kind !== 'slot' && status === 'running' && x.slotJobStatus === 'upload_pending') {
    return { action: 'skip', reason: 'pending_upload' };
  }
  if (slot.kind === 'slot' && (status === 'running' || status === 'failed' || status === 'skipped')) {
    return { action: 'skip', reason: 'already_attempted' };
  }
  return { action: 'run', reason: 'due' };
}

/**
 * D-09 / D-10: the first date whose slots are not all settled yet (its last catch-up window is still open
 * or in the future). The ramp judges only the days before it, so a day is never called bad while a
 * catch-up for it can still run (for example the 01:30Z catch-up of yesterday's 22:00 slot).
 */
export function rampEvaluationDate(now: Date, cfg: ScheduleConfig): string {
  const today = utcDate(now);
  const yesterday = addDays(today, -1);
  const settled = cfg.slotsUtc.every((_, i) => windowEnd(yesterday, cfg, i).getTime() <= now.getTime());
  return settled ? today : yesterday;
}
