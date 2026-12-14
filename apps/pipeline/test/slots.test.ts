import { describe, expect, it } from 'vitest';
import { ScheduleConfigSchema } from '@eli5/core';
import { planSlot, publishAtFor, rampEvaluationDate, resolveSlot, type ResolvedSlot } from '../src/ops/slots.js';

const cfg = ScheduleConfigSchema.parse({});
const at = (iso: string): Date => new Date(iso);
const TODAY = '2026-12-15';
const YESTERDAY = '2026-12-14';

describe('D-07 resolveSlot (default slots 14:00/22:00 UTC, lead 120, catch-up after 180 for 240)', () => {
  it('12:17Z serves slot 0 as a slot run', () => {
    expect(resolveSlot(at(`${TODAY}T12:17:00Z`), cfg)).toEqual({
      slotDate: TODAY,
      slotIndex: 0,
      goLiveAt: `${TODAY}T14:00:00.000Z`,
      kind: 'slot',
    });
  });

  it('13:55Z (a badly delayed cron) still serves slot 0 as a slot run', () => {
    const s = resolveSlot(at(`${TODAY}T13:55:00Z`), cfg);
    expect(s?.slotIndex).toBe(0);
    expect(s?.kind).toBe('slot');
  });

  it('15:17Z is slot 0 catch-up', () => {
    const s = resolveSlot(at(`${TODAY}T15:17:00Z`), cfg);
    expect(s).toMatchObject({ slotDate: TODAY, slotIndex: 0, kind: 'catchup' });
  });

  it('19:30Z is outside every window', () => {
    expect(resolveSlot(at(`${TODAY}T19:30:00Z`), cfg)).toBeNull();
  });

  it('20:17Z serves slot 1 as a slot run', () => {
    expect(resolveSlot(at(`${TODAY}T20:17:00Z`), cfg)).toMatchObject({
      slotDate: TODAY,
      slotIndex: 1,
      goLiveAt: `${TODAY}T22:00:00.000Z`,
      kind: 'slot',
    });
  });

  it('23:17Z is slot 1 catch-up', () => {
    expect(resolveSlot(at(`${TODAY}T23:17:00Z`), cfg)).toMatchObject({ slotDate: TODAY, slotIndex: 1, kind: 'catchup' });
  });

  it('01:30Z is the catch-up of YESTERDAY slot 1', () => {
    expect(resolveSlot(at(`${TODAY}T01:30:00Z`), cfg)).toMatchObject({
      slotDate: YESTERDAY,
      slotIndex: 1,
      goLiveAt: `${YESTERDAY}T22:00:00.000Z`,
      kind: 'catchup',
    });
  });

  it('window boundaries: 12:00Z starts slot 0, 15:00Z starts its catch-up, 19:00Z ends it', () => {
    expect(resolveSlot(at(`${TODAY}T11:59:59Z`), cfg)).toBeNull();
    expect(resolveSlot(at(`${TODAY}T12:00:00Z`), cfg)?.kind).toBe('slot');
    expect(resolveSlot(at(`${TODAY}T15:00:00Z`), cfg)?.kind).toBe('catchup');
    expect(resolveSlot(at(`${TODAY}T19:00:00Z`), cfg)).toBeNull();
  });

  it('an explicit index returns today\'s slot as a manual run, whatever the time', () => {
    expect(resolveSlot(at(`${TODAY}T09:00:00Z`), cfg, 1)).toEqual({
      slotDate: TODAY,
      slotIndex: 1,
      goLiveAt: `${TODAY}T22:00:00.000Z`,
      kind: 'manual',
    });
  });
});

describe('D-08 publishAtFor', () => {
  const slot: ResolvedSlot = { slotDate: TODAY, slotIndex: 0, goLiveAt: `${TODAY}T14:00:00.000Z`, kind: 'slot' };

  it('public slot run 105 min ahead -> the go-live time', () => {
    expect(publishAtFor(slot, at(`${TODAY}T12:15:00Z`), 'public')).toBe(`${TODAY}T14:00:00.000Z`);
  });

  it('public but only 10 min ahead -> null (publish now)', () => {
    expect(publishAtFor(slot, at(`${TODAY}T13:50:00Z`), 'public')).toBeNull();
  });

  it('public catch-up -> null', () => {
    expect(publishAtFor({ ...slot, kind: 'catchup' }, at(`${TODAY}T12:15:00Z`), 'public')).toBeNull();
  });

  it('private or unlisted -> null', () => {
    expect(publishAtFor(slot, at(`${TODAY}T12:15:00Z`), 'private')).toBeNull();
    expect(publishAtFor(slot, at(`${TODAY}T12:15:00Z`), 'unlisted')).toBeNull();
  });

  it('a past go-live is never sent', () => {
    expect(publishAtFor(slot, at(`${TODAY}T14:30:00Z`), 'public')).toBeNull();
  });
});

describe('D-07 / D-09 / D-11 planSlot', () => {
  const s0: ResolvedSlot = { slotDate: TODAY, slotIndex: 0, goLiveAt: `${TODAY}T14:00:00.000Z`, kind: 'slot' };
  const s1: ResolvedSlot = { slotDate: TODAY, slotIndex: 1, goLiveAt: `${TODAY}T22:00:00.000Z`, kind: 'slot' };
  const base = { rampLevel: 1, slotRow: null, slotJobStatus: null, killSwitch: false };

  it('no slot -> skip outside_window', () => {
    expect(planSlot({ ...base, slot: null })).toEqual({ action: 'skip', reason: 'outside_window' });
  });

  it('kill switch on -> skip kill_switch', () => {
    expect(planSlot({ ...base, slot: s0, killSwitch: true })).toEqual({ action: 'skip', reason: 'kill_switch' });
  });

  it('slot 1 at ramp level 1 -> inactive (slot and catch-up)', () => {
    expect(planSlot({ ...base, slot: s1 })).toEqual({ action: 'skip', reason: 'inactive' });
    expect(planSlot({ ...base, slot: { ...s1, kind: 'catchup' } })).toEqual({ action: 'skip', reason: 'inactive' });
  });

  it('slot 1 at level 1 as a manual run -> run', () => {
    expect(planSlot({ ...base, slot: { ...s1, kind: 'manual' } }).action).toBe('run');
  });

  it('slot 1 at level 2 -> run', () => {
    expect(planSlot({ ...base, rampLevel: 2, slot: s1 }).action).toBe('run');
  });

  it('a scheduled or published slot -> skip already_filled', () => {
    expect(planSlot({ ...base, slot: s0, slotRow: { status: 'scheduled' } })).toEqual({ action: 'skip', reason: 'already_filled' });
    expect(planSlot({ ...base, slot: { ...s0, kind: 'catchup' }, slotRow: { status: 'published' } })).toEqual({
      action: 'skip',
      reason: 'already_filled',
    });
  });

  it('catch-up with the slot failed, planned or absent -> run', () => {
    const c = { ...s0, kind: 'catchup' as const };
    expect(planSlot({ ...base, slot: c, slotRow: { status: 'failed' } }).action).toBe('run');
    expect(planSlot({ ...base, slot: c, slotRow: { status: 'planned' } }).action).toBe('run');
    expect(planSlot({ ...base, slot: c, slotRow: null }).action).toBe('run');
  });

  it('catch-up with the slot running on an upload_pending job -> skip pending_upload', () => {
    expect(
      planSlot({ ...base, slot: { ...s0, kind: 'catchup' }, slotRow: { status: 'running' }, slotJobStatus: 'upload_pending' }),
    ).toEqual({ action: 'skip', reason: 'pending_upload' });
  });

  it('a second slot run after one already ran -> skip already_attempted (the catch-up handles it)', () => {
    expect(planSlot({ ...base, slot: s0, slotRow: { status: 'failed' } })).toEqual({ action: 'skip', reason: 'already_attempted' });
    expect(planSlot({ ...base, slot: s0, slotRow: { status: 'running' } })).toEqual({ action: 'skip', reason: 'already_attempted' });
  });
});

describe('rampEvaluationDate: a day is only judged once its last catch-up window has closed', () => {
  it('01:30Z (yesterday slot 1 catch-up still open) -> yesterday', () => {
    expect(rampEvaluationDate(at(`${TODAY}T01:30:00Z`), cfg)).toBe(YESTERDAY);
  });
  it('12:17Z -> today', () => {
    expect(rampEvaluationDate(at(`${TODAY}T12:17:00Z`), cfg)).toBe(TODAY);
  });
});

describe('ScheduleConfigSchema refinements (T-04-05-05)', () => {
  it('rejects maxLevel above the number of slots', () => {
    expect(() => ScheduleConfigSchema.parse({ slotsUtc: ['14:00'], ramp: { maxLevel: 2 } })).toThrow();
  });
  it('rejects overlapping run/catch-up windows', () => {
    expect(() => ScheduleConfigSchema.parse({ slotsUtc: ['14:00', '16:00'] })).toThrow();
  });
  it('rejects a malformed time', () => {
    expect(() => ScheduleConfigSchema.parse({ slotsUtc: ['25:00'] })).toThrow();
  });
});
