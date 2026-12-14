import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppConfig, NotifyEvent, Notifier } from '@eli5/core';
import { HeartbeatConfigSchema } from '@eli5/core';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/client.js';
import { checkHeartbeat, runHeartbeat, type HeartbeatCheckInput } from '../src/ops/heartbeat.js';
import { repoRoot } from './helpers/deps.js';

const NOW = new Date('2026-12-15T12:47:00Z');
const hoursAgo = (h: number): string => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const cfg = HeartbeatConfigSchema.parse({});

const base = (over: Partial<HeartbeatCheckInput> = {}): HeartbeatCheckInput => ({
  now: NOW,
  lastPostedAt: hoursAgo(2),
  lastRunAt: hoursAgo(1),
  rampLevel: 1,
  killSwitch: false,
  lastAlertAt: null,
  cfg,
  ...over,
});

describe('checkHeartbeat (OPS-04 / D-15, pure)', () => {
  it('defaults: silence 24 h, throttle 6 h, max run gap 14 h', () => {
    expect(cfg).toEqual({ silenceHours: 24, throttleHours: 6, maxRunGapHours: 14 });
  });

  it('nothing posted for 30 h at ramp level 1 with the kill switch off -> silence', () => {
    expect(checkHeartbeat(base({ lastPostedAt: hoursAgo(30) }))).toEqual({ alert: true, reasons: ['silence'], suppressed: false });
  });

  it('posted 2 h ago -> no alert', () => {
    expect(checkHeartbeat(base())).toEqual({ alert: false, reasons: [], suppressed: false });
  });

  it('a scheduled upload (posted row with publishAt) counts as activity: posted 20 h ago -> no alert', () => {
    expect(checkHeartbeat(base({ lastPostedAt: hoursAgo(20) })).reasons).toEqual([]);
  });

  it('never posted -> silence', () => {
    expect(checkHeartbeat(base({ lastPostedAt: null })).reasons).toEqual(['silence']);
  });

  it('kill switch on -> no silence alert', () => {
    expect(checkHeartbeat(base({ lastPostedAt: hoursAgo(30), killSwitch: true }))).toEqual({ alert: false, reasons: [], suppressed: false });
  });

  it('newest plan/publish/catch-up run 15 h ago with maxRunGapHours 14 -> stale_run', () => {
    expect(checkHeartbeat(base({ lastRunAt: hoursAgo(15) }))).toEqual({ alert: true, reasons: ['stale_run'], suppressed: false });
  });

  it('a stale schedule is reported even under the kill switch, together with silence when both hold', () => {
    expect(checkHeartbeat(base({ lastRunAt: hoursAgo(15), killSwitch: true })).reasons).toEqual(['stale_run']);
    expect(checkHeartbeat(base({ lastRunAt: hoursAgo(15), lastPostedAt: hoursAgo(40) })).reasons).toEqual(['silence', 'stale_run']);
  });

  it('lastAlertAt 3 h ago -> suppressed (throttle 6 h)', () => {
    expect(checkHeartbeat(base({ lastPostedAt: hoursAgo(30), lastAlertAt: hoursAgo(3) }))).toEqual({
      alert: false,
      reasons: ['silence'],
      suppressed: true,
    });
  });

  it('lastAlertAt 7 h ago -> alert again', () => {
    expect(checkHeartbeat(base({ lastPostedAt: hoursAgo(30), lastAlertAt: hoursAgo(7) })).alert).toBe(true);
  });
});

function spyNotifier(): Notifier & { events: NotifyEvent[] } {
  const events: NotifyEvent[] = [];
  return {
    events,
    async alert(e) {
      events.push(e);
    },
  };
}

describe('runHeartbeat (raw libSQL)', () => {
  let tmp: string;
  let url: string;
  let client: Client;
  let config: AppConfig;

  beforeEach(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-heartbeat-'));
    url = `file:${path.join(tmp, 'state.db')}`;
    config = loadConfig({ root: repoRoot, env: { DATABASE_URL: url } });
    const open = await openDb({ url });
    open.close();
    client = createClient({ url });
  });

  afterEach(async () => {
    client.close();
    await rm(tmp, { recursive: true, force: true });
  });

  const posted = async (jobId: string, updatedAt: string, publishAt: string | null = null): Promise<void> => {
    await client.execute({
      sql: "INSERT INTO uploads (jobId, platform, status, attempts, publishAt, updatedAt) VALUES (?, 'youtube', 'posted', 1, ?, ?)",
      args: [jobId, publishAt, updatedAt],
    });
  };
  const run = async (kind: string, startedAt: string): Promise<void> => {
    await client.execute({ sql: 'INSERT INTO pipeline_runs (id, kind, startedAt) VALUES (?, ?, ?)', args: [`r_${kind}_${startedAt}`, kind, startedAt] });
  };
  const heartbeatRows = async (): Promise<Array<{ outcome: string }>> =>
    (await client.execute("SELECT outcome FROM pipeline_runs WHERE kind = 'heartbeat' ORDER BY startedAt")).rows.map((r) => ({ outcome: String(r.outcome) }));
  const lastAlert = async (): Promise<string | null> => {
    const r = (await client.execute("SELECT value FROM ops_state WHERE key = 'heartbeat'")).rows[0];
    return r ? (JSON.parse(String(r.value)) as { lastAlertAt: string }).lastAlertAt : null;
  };

  it('healthy channel: no alert, a heartbeat run row, no lastAlertAt', async () => {
    await posted('j_a', hoursAgo(3));
    await run('plan', hoursAgo(1));
    const n = spyNotifier();
    const r = await runHeartbeat({ db: { url }, config, env: {}, notifier: n, now: NOW });
    expect(r).toMatchObject({ alert: false, reasons: [], rampLevel: 1, killSwitch: false });
    expect(n.events).toEqual([]);
    expect(await heartbeatRows()).toEqual([{ outcome: 'ok' }]);
    expect(await lastAlert()).toBeNull();
  });

  it('silence and a stale schedule send ONE alert naming both, and record lastAlertAt', async () => {
    await posted('j_a', hoursAgo(31));
    await run('publish', hoursAgo(16));
    await run('heartbeat', hoursAgo(1)); // the heartbeat's own runs never count as the schedule firing
    const n = spyNotifier();
    const r = await runHeartbeat({ db: { url }, config, env: {}, notifier: n, now: NOW });
    expect(r.reasons).toEqual(['silence', 'stale_run']);
    expect(n.events).toHaveLength(1);
    expect(n.events[0]).toMatchObject({ level: 'warn', stage: 'heartbeat', kind: 'heartbeat' });
    expect(n.events[0]!.message).toContain('Nothing published or scheduled for 31 h');
    expect(n.events[0]!.message).toContain('check that the publish workflow is enabled');
    expect(await lastAlert()).toBe(NOW.toISOString());
    expect((await heartbeatRows()).at(-1)).toEqual({ outcome: 'alert:silence+stale_run' });
  });

  it('a scheduled upload counts as activity', async () => {
    await posted('j_a', hoursAgo(20), new Date(NOW.getTime() + 3_600_000).toISOString());
    await run('plan', hoursAgo(2));
    const n = spyNotifier();
    expect((await runHeartbeat({ db: { url }, config, env: {}, notifier: n, now: NOW })).alert).toBe(false);
    expect(n.events).toEqual([]);
  });

  it('throttles: a second run 3 h later is suppressed and keeps the first lastAlertAt', async () => {
    await posted('j_a', hoursAgo(40));
    await run('plan', hoursAgo(1));
    const n = spyNotifier();
    await runHeartbeat({ db: { url }, config, env: {}, notifier: n, now: NOW });
    const later = new Date(NOW.getTime() + 3 * 3_600_000);
    const r = await runHeartbeat({ db: { url }, config, env: {}, notifier: n, now: later });
    expect(r).toMatchObject({ alert: false, suppressed: true, reasons: ['silence'] });
    expect(n.events).toHaveLength(1);
    expect(await lastAlert()).toBe(NOW.toISOString());
    expect((await heartbeatRows()).at(-1)).toEqual({ outcome: 'suppressed:silence' });
  });

  it('kill switch (env) on: silence is not reported', async () => {
    await posted('j_a', hoursAgo(40));
    await run('plan', hoursAgo(1));
    const n = spyNotifier();
    const r = await runHeartbeat({ db: { url }, config, env: { ELI5_KILL_SWITCH: '1' }, notifier: n, now: NOW });
    expect(r).toMatchObject({ alert: false, killSwitch: true });
    expect(n.events).toEqual([]);
  });

  it('reads the ramp level from ops_state', async () => {
    await client.execute({ sql: "INSERT INTO ops_state (key, value, updatedAt) VALUES ('ramp', ?, ?)", args: [JSON.stringify({ level: 2 }), hoursAgo(1)] });
    await posted('j_a', hoursAgo(1));
    await run('plan', hoursAgo(1));
    expect((await runHeartbeat({ db: { url }, config, env: {}, notifier: spyNotifier(), now: NOW })).rampLevel).toBe(2);
  });

  it('a DB without the Phase 4 tables alerts "migrations pending" instead of throwing', async () => {
    const bare = `file:${path.join(tmp, 'bare.db')}`;
    const n = spyNotifier();
    const r = await runHeartbeat({ db: { url: bare }, config, env: {}, notifier: n, now: NOW });
    expect(r.reasons).toEqual(['migrations_pending']);
    expect(n.events).toHaveLength(1);
    expect(n.events[0]!.message).toContain('pnpm eli5 db migrate');
  });
});
