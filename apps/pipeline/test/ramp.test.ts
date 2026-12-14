import { describe, expect, it } from 'vitest';
import { ScheduleConfigSchema } from '@eli5/core';
import { dayVerdict, evaluateRamp, type DayRecord, type RampState } from '../src/ops/ramp.js';
import type { SlotRow, SlotStatus } from '../src/db/schema.js';

const cfg = ScheduleConfigSchema.parse({});

/** 'YYYY-MM-DD' n days after 2026-12-01. */
const day = (n: number): string => new Date(Date.UTC(2026, 11, 1 + n)).toISOString().slice(0, 10);

const state = (over: Partial<RampState> = {}): RampState => ({
  level: 1,
  cleanStreak: 0,
  badDates: [],
  lastEvaluatedDate: day(0),
  changedAt: null,
  ...over,
});

const records = (from: number, verdicts: DayRecord['verdict'][]): DayRecord[] =>
  verdicts.map((verdict, i) => ({ date: day(from + i), verdict }));

const row = (slotIndex: number, status: SlotStatus): SlotRow => ({
  slotDate: day(1),
  slotIndex,
  goLiveAt: `${day(1)}T14:00:00.000Z`,
  status,
  jobId: null,
  attempts: 1,
  lastError: null,
  updatedAt: `${day(1)}T15:00:00.000Z`,
});

describe('D-09 / D-10 evaluateRamp', () => {
  it('7 clean days at level 1 -> level 2, change up, streak reset', () => {
    const r = evaluateRamp({ state: state(), days: records(1, Array(7).fill('clean')), today: day(8), cfg });
    expect(r.change).toBe('up');
    expect(r.state.level).toBe(2);
    expect(r.state.cleanStreak).toBe(0);
    expect(r.state.lastEvaluatedDate).toBe(day(7));
    expect(r.state.changedAt).toBe(day(8));
  });

  it('6 clean then 1 bad -> streak 0, still level 1', () => {
    const r = evaluateRamp({ state: state(), days: records(1, [...Array(6).fill('clean'), 'bad']), today: day(8), cfg });
    expect(r.change).toBeNull();
    expect(r.state.level).toBe(1);
    expect(r.state.cleanStreak).toBe(0);
  });

  it('6 clean days -> streak 6, no change', () => {
    const r = evaluateRamp({ state: state(), days: records(1, Array(6).fill('clean')), today: day(7), cfg });
    expect(r.change).toBeNull();
    expect(r.state.cleanStreak).toBe(6);
  });

  it('level 2 with 2 bad days within the last 7 -> level 1, change down, streak 0, badDates cleared', () => {
    const r = evaluateRamp({
      state: state({ level: 2, cleanStreak: 3 }),
      days: records(1, ['bad', 'clean', 'clean', 'bad']),
      today: day(5),
      cfg,
    });
    expect(r.change).toBe('down');
    expect(r.state.level).toBe(1);
    expect(r.state.cleanStreak).toBe(0);
    expect(r.state.badDates).toEqual([]);
  });

  it('level 2 with one bad day -> unchanged level, streak 0, the bad date remembered', () => {
    const r = evaluateRamp({ state: state({ level: 2, cleanStreak: 3 }), days: records(1, ['bad']), today: day(2), cfg });
    expect(r.change).toBeNull();
    expect(r.state.level).toBe(2);
    expect(r.state.badDates).toEqual([day(1)]);
  });

  it('level 2: two bad days more than 7 days apart do not step down', () => {
    const r = evaluateRamp({
      state: state({ level: 2 }),
      days: records(1, ['bad', 'clean', 'clean', 'clean', 'clean', 'clean', 'clean', 'clean', 'bad']),
      today: day(10),
      cfg,
    });
    expect(r.state.level).toBe(2);
    expect(r.change).toBeNull();
    expect(r.state.badDates).toEqual([day(9)]);
  });

  it('a neutral day (all active slots blocked) leaves the streak unchanged', () => {
    const r = evaluateRamp({ state: state({ cleanStreak: 4 }), days: records(1, ['neutral']), today: day(2), cfg });
    expect(r.state.cleanStreak).toBe(4);
    expect(r.change).toBeNull();
  });

  it('evaluating twice on the same day changes nothing', () => {
    const first = evaluateRamp({ state: state(), days: records(1, Array(7).fill('clean')), today: day(8), cfg });
    const second = evaluateRamp({ state: first.state, days: records(1, Array(7).fill('clean')), today: day(8), cfg });
    expect(second.change).toBeNull();
    expect(second.state).toEqual(first.state);
  });

  it('days on or before lastEvaluatedDate and on or after today are ignored', () => {
    const r = evaluateRamp({
      state: state({ lastEvaluatedDate: day(3) }),
      days: [...records(1, ['clean', 'clean', 'clean']), { date: day(4), verdict: 'clean' }, { date: day(5), verdict: 'bad' }],
      today: day(5),
      cfg,
    });
    expect(r.state.cleanStreak).toBe(1);
    expect(r.state.lastEvaluatedDate).toBe(day(4));
  });

  it('first evaluation with no state starts at startLevel with lastEvaluatedDate = yesterday', () => {
    const r = evaluateRamp({ state: null, days: [], today: day(5), cfg });
    expect(r.change).toBeNull();
    expect(r.state).toEqual({ level: cfg.ramp.startLevel, cleanStreak: 0, badDates: [], lastEvaluatedDate: day(4), changedAt: null });
  });

  it('never steps above maxLevel', () => {
    const r = evaluateRamp({ state: state({ level: 2 }), days: records(1, Array(14).fill('clean')), today: day(15), cfg });
    expect(r.state.level).toBe(2);
    expect(r.change).toBeNull();
  });
});

describe('dayVerdict', () => {
  it('a day with no row for an active slot is bad', () => {
    expect(dayVerdict([], [0])).toBe('bad');
    expect(dayVerdict([row(0, 'scheduled')], [0, 1])).toBe('bad');
  });

  it('failed, skipped or running active slots are bad', () => {
    expect(dayVerdict([row(0, 'failed')], [0])).toBe('bad');
    expect(dayVerdict([row(0, 'skipped')], [0])).toBe('bad');
    expect(dayVerdict([row(0, 'running')], [0])).toBe('bad');
  });

  it('all active slots scheduled or published is clean; inactive slots are ignored', () => {
    expect(dayVerdict([row(0, 'scheduled'), row(1, 'inactive')], [0])).toBe('clean');
    expect(dayVerdict([row(0, 'published'), row(1, 'scheduled')], [0, 1])).toBe('clean');
  });

  it('all active slots blocked (kill switch) is neutral', () => {
    expect(dayVerdict([row(0, 'blocked')], [0])).toBe('neutral');
  });
});
