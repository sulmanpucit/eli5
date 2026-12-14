import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FakePublisher } from '../src/adapters/publish/fake.js';
import { acquireLock } from '../src/ops/lock.js';
import { planRun, runSlot } from '../src/ops/publish-run.js';
import type { RampState } from '../src/ops/ramp.js';
import { renderVideo } from '../src/stages/render.js';
import { makeTestDeps, type TestDeps } from './helpers/deps.js';
import { ARTIFACT_RUN_ID, seedPending } from './helpers/pending.js';

// Same media stand-ins as upload-resume.test.ts: this file is about slot orchestration, not pixels.
vi.mock('../src/stages/render.js', () => ({
  renderVideo: vi.fn(async ({ jobDir }: { jobDir: string }) => {
    const videoPath = path.join(jobDir, 'video.voice.mp4');
    await writeFile(videoPath, 'not really an mp4');
    return { videoPath, bundleMs: 1, renderMs: 1 };
  }),
}));

vi.mock('../src/stages/mix.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/stages/mix.js')>();
  const { copyFile } = await import('node:fs/promises');
  const { sha256File } = await import('../src/orchestrator/checkpoint.js');
  return {
    ...actual,
    chooseTrack: vi.fn(async () => null),
    mixVideo: vi.fn(async (_deps: unknown, { jobDir, voiceVideoPath }: { jobDir: string; voiceVideoPath: string }) => {
      const videoPath = path.join(jobDir, 'video.mp4');
      await copyFile(voiceVideoPath, videoPath);
      return {
        videoPath,
        videoSha256: await sha256File(videoPath),
        trackId: null,
        attributionRequired: false,
        creditLine: null,
        gainDb: null,
        voiceLufs: null,
        integratedLufs: -14,
        truePeakDb: -1.5,
        passes: 1,
        mixMs: 1,
      };
    }),
  };
});

vi.mock('../src/stages/qa.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/stages/qa.js')>();
  return { ...actual, runQa: vi.fn(async () => ({ passed: true, checks: [], videoSha256: 'stand-in', qaMs: 0, grabsDir: null })) };
});

const ENV_KEYS = ['ELI5_KILL_SWITCH', 'ELI5_DRY_RUN', 'ELI5_ALLOW_FAKE_CONTENT', 'GITHUB_RUN_ID'] as const;
const TODAY = '2026-12-15';
const YESTERDAY = '2026-12-14';
const clock = (iso: string) => (): Date => new Date(iso);
const fake = (t: TestDeps): FakePublisher => t.deps.publishers.youtube as FakePublisher;

function llmSpies(t: TestDeps) {
  return [
    vi.spyOn(t.deps.llm, 'writeScript'),
    vi.spyOn(t.deps.llm, 'factCheck'),
    vi.spyOn(t.deps.llm, 'classifyTopic'),
    vi.spyOn(t.deps.llm, 'sameQuestion'),
  ];
}
const llmCalls = (spies: ReturnType<typeof llmSpies>): number => spies.reduce((n, s) => n + s.mock.calls.length, 0);

async function runRows(t: TestDeps) {
  const res = await t.deps.repo.pipelineRuns.latest(['plan', 'publish', 'catchup']);
  return res;
}

describe('OPS-01 / OPS-02 / WR-02: slot runs (04-05)', () => {
  let t: TestDeps | undefined;
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(async () => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    vi.mocked(renderVideo).mockClear();
    await t?.cleanup();
    t = undefined;
  });

  it('D-08: public slot run at 12:17Z uploads with publishAt = 14:00Z and the slot ends scheduled', async () => {
    t = await makeTestDeps();
    const s = await runSlot(t.deps, { now: clock(`${TODAY}T12:17:00Z`), privacy: 'public' });
    expect(s.action).toBe('run');
    expect(s.slot).toMatchObject({ slotDate: TODAY, slotIndex: 0, kind: 'slot' });
    expect(s.run?.outcome).toBe('published');
    expect(fake(t).calls).toHaveLength(1);
    expect(fake(t).calls[0]!.publishAt).toBe(`${TODAY}T14:00:00.000Z`);

    const row = await t.deps.repo.slots.get(TODAY, 0);
    expect(row?.status).toBe('scheduled');
    expect(row?.jobId).toBe(s.run?.jobId);
    expect(row?.attempts).toBe(1);
    expect(row?.goLiveAt).toBe(`${TODAY}T14:00:00.000Z`);

    const run = await runRows(t);
    expect(run?.kind).toBe('publish');
    expect(run?.finishedAt).not.toBeNull();
    expect(run?.jobId).toBe(s.run?.jobId);
    expect(run?.outcome).toBe('published');
  });

  it('D-08: a private config never sends publishAt and the slot ends published', async () => {
    t = await makeTestDeps();
    const s = await runSlot(t.deps, { now: clock(`${TODAY}T12:17:00Z`) });
    expect(s.run?.outcome).toBe('published');
    expect(fake(t).calls[0]!.publishAt).toBeNull();
    expect((await t.deps.repo.slots.get(TODAY, 0))?.status).toBe('published');
  });

  it('D-09: at ramp level 1, slot 1 at 20:17Z is inactive and exits before any LLM call', async () => {
    t = await makeTestDeps();
    const spies = llmSpies(t);
    const s = await runSlot(t.deps, { now: clock(`${TODAY}T20:17:00Z`), privacy: 'public' });
    expect(s).toMatchObject({ action: 'skip', reason: 'inactive', rampLevel: 1, run: null });
    expect(llmCalls(spies)).toBe(0);
    expect(fake(t).calls).toHaveLength(0);
    expect((await t.deps.repo.slots.get(TODAY, 1))?.status).toBe('inactive');
    const run = await runRows(t);
    expect(run?.kind).toBe('publish');
    expect(run?.outcome).toBe('skip:inactive');
    expect(run?.finishedAt).not.toBeNull();
  });

  it('D-11: a catch-up whose run fails marks the slot skipped and alerts (no backlog)', async () => {
    t = await makeTestDeps();
    vi.mocked(renderVideo).mockRejectedValue(new Error('render exploded'));
    const alert = vi.spyOn(t.deps.notifier, 'alert');
    try {
      const s: unknown = await runSlot(t.deps, { now: clock(`${TODAY}T15:17:00Z`), privacy: 'public' }).catch((e: unknown) => e);
      if (!(s instanceof Error)) expect((s as Awaited<ReturnType<typeof runSlot>>).run?.outcome).not.toBe('published');
    } finally {
      vi.mocked(renderVideo).mockReset();
    }
    expect(fake(t).calls).toHaveLength(0);
    expect((await t.deps.repo.slots.get(TODAY, 0))?.status).toBe('skipped');
    const messages = alert.mock.calls.map((c) => c[0].message);
    expect(messages.some((m) => m.includes('skipped'))).toBe(true);
    const run = await runRows(t);
    expect(run?.kind).toBe('catchup');
    expect(run?.finishedAt).not.toBeNull();
  });

  it('D-11: a catch-up of a slot already scheduled does nothing', async () => {
    t = await makeTestDeps();
    await t.deps.repo.slots.upsert(TODAY, 0, { status: 'scheduled', goLiveAt: `${TODAY}T14:00:00.000Z`, jobId: 'j1' });
    const spies = llmSpies(t);
    const s = await runSlot(t.deps, { now: clock(`${TODAY}T15:17:00Z`), privacy: 'public' });
    expect(s).toMatchObject({ action: 'skip', reason: 'already_filled' });
    expect(llmCalls(spies)).toBe(0);
  });

  it('D-11: a catch-up publishes immediately (no publishAt) when the slot failed', async () => {
    t = await makeTestDeps();
    await t.deps.repo.slots.upsert(TODAY, 0, { status: 'failed', goLiveAt: `${TODAY}T14:00:00.000Z`, attempts: 1 });
    const s = await runSlot(t.deps, { now: clock(`${TODAY}T15:17:00Z`), privacy: 'public' });
    expect(s.run?.outcome).toBe('published');
    expect(fake(t).calls[0]!.publishAt).toBeNull();
    const row = await t.deps.repo.slots.get(TODAY, 0);
    expect(row?.status).toBe('published');
    expect(row?.attempts).toBe(2);
  });

  it('WR-02: a held lease -> skip locked, no LLM call, one pipeline_runs row', async () => {
    t = await makeTestDeps();
    await acquireLock(t.deps.repo, 'someone-else', new Date(`${TODAY}T12:10:00Z`), 100 * 60_000);
    const spies = llmSpies(t);
    const s = await runSlot(t.deps, { now: clock(`${TODAY}T12:17:00Z`), privacy: 'public' });
    expect(s).toMatchObject({ action: 'skip', reason: 'locked', run: null });
    expect(llmCalls(spies)).toBe(0);
    const run = await runRows(t);
    expect(run?.outcome).toBe('skip:locked');
    expect(run?.finishedAt).not.toBeNull();
    // The other holder's lease is untouched.
    expect((await t.deps.repo.opsState.get<{ holder: string }>('pipeline_lock'))?.holder).toBe('someone-else');
  });

  it('WR-02: the lease is released after the run', async () => {
    t = await makeTestDeps();
    await runSlot(t.deps, { now: clock(`${TODAY}T20:17:00Z`), holder: 'me' });
    expect(await t.deps.repo.opsState.get('pipeline_lock')).toBeNull();
  });

  it('kill switch -> skip kill_switch and the active slot is recorded blocked', async () => {
    t = await makeTestDeps({ env: { ELI5_KILL_SWITCH: '1' } });
    const spies = llmSpies(t);
    const s = await runSlot(t.deps, { now: clock(`${TODAY}T12:17:00Z`), privacy: 'public' });
    expect(s).toMatchObject({ action: 'skip', reason: 'kill_switch', killSwitch: true });
    expect(llmCalls(spies)).toBe(0);
    expect((await t.deps.repo.slots.get(TODAY, 0))?.status).toBe('blocked');
  });

  it('planRun: writes a plan row, reports the decision and marks an inactive slot', async () => {
    t = await makeTestDeps();
    const p = await planRun(t.deps, { now: new Date(`${TODAY}T20:17:00Z`), trigger: '17 20 * * *' });
    expect(p).toMatchObject({ action: 'skip', reason: 'inactive', rampLevel: 1, killSwitch: false });
    expect(p.slot).toMatchObject({ slotIndex: 1, kind: 'slot' });
    expect(typeof p.runId).toBe('string');
    const run = await runRows(t);
    expect(run).toMatchObject({ id: p.runId, kind: 'plan', trigger: '17 20 * * *', slotDate: TODAY, slotIndex: 1 });
    expect(run?.finishedAt).not.toBeNull();
    expect((await t.deps.repo.slots.get(TODAY, 1))?.status).toBe('inactive');
  });

  it('planRun: outside every window -> skip outside_window', async () => {
    t = await makeTestDeps();
    const p = await planRun(t.deps, { now: new Date(`${TODAY}T19:30:00Z`) });
    expect(p).toMatchObject({ action: 'skip', reason: 'outside_window', slot: null });
  });

  it('D-10: a ramp step-up is saved and alerted', async () => {
    t = await makeTestDeps();
    const ramp: RampState = { level: 1, cleanStreak: 6, badDates: [], lastEvaluatedDate: '2026-12-13', changedAt: null };
    await t.deps.repo.opsState.set('ramp', ramp);
    await t.deps.repo.slots.upsert(YESTERDAY, 0, { status: 'published', goLiveAt: `${YESTERDAY}T14:00:00.000Z` });
    const alert = vi.spyOn(t.deps.notifier, 'alert');

    const p = await planRun(t.deps, { now: new Date(`${TODAY}T12:17:00Z`) });
    expect(p.rampLevel).toBe(2);
    const saved = await t.deps.repo.opsState.get<RampState>('ramp');
    expect(saved).toMatchObject({ level: 2, cleanStreak: 0, lastEvaluatedDate: YESTERDAY });
    const rampAlerts = alert.mock.calls.map((c) => c[0]).filter((e) => e.kind === 'ramp');
    expect(rampAlerts).toHaveLength(1);
    expect(rampAlerts[0]!.message).toContain('up');

    // Same day again: nothing changes, no second alert.
    await planRun(t.deps, { now: new Date(`${TODAY}T15:17:00Z`) });
    expect(alert.mock.calls.map((c) => c[0]).filter((e) => e.kind === 'ramp')).toHaveLength(1);
  });

  it('D-10: two bad days at level 2 step down and alert', async () => {
    t = await makeTestDeps();
    const ramp: RampState = { level: 2, cleanStreak: 2, badDates: ['2026-12-12'], lastEvaluatedDate: '2026-12-13', changedAt: null };
    await t.deps.repo.opsState.set('ramp', ramp);
    await t.deps.repo.slots.upsert(YESTERDAY, 0, { status: 'published', goLiveAt: `${YESTERDAY}T14:00:00.000Z` });
    await t.deps.repo.slots.upsert(YESTERDAY, 1, { status: 'skipped', goLiveAt: `${YESTERDAY}T22:00:00.000Z` });
    const alert = vi.spyOn(t.deps.notifier, 'alert');

    const p = await planRun(t.deps, { now: new Date(`${TODAY}T12:17:00Z`) });
    expect(p.rampLevel).toBe(1);
    const rampAlerts = alert.mock.calls.map((c) => c[0]).filter((e) => e.kind === 'ramp');
    expect(rampAlerts).toHaveLength(1);
    expect(rampAlerts[0]!.level).toBe('warn');
    expect(rampAlerts[0]!.message).toContain('down');
  });

  describe('D-16: scheduled runs finish pending uploads first (04-08)', () => {
    const NOW = `${TODAY}T12:17:00Z`;
    const at = (iso: string, minsBefore: number): string => new Date(Date.parse(iso) - minsBefore * 60_000).toISOString();
    /** D-04 clearly missing relative to the test clock. */
    const clearlyMissing = () => ({ status: 'interrupted' as const, attempts: 1, attemptStartedAt: at(NOW, 45), reconcileFirstMissingAt: at(NOW, 15) });
    const autoReupload = () => makeTestDeps({ config: (c) => void (c.reconcile.autoReupload = true) });

    async function stage(t: TestDeps, jobId: string, video: string): Promise<string> {
      const dir = path.join(t.tmp, 'pending');
      await mkdir(path.join(dir, jobId), { recursive: true });
      await copyFile(video, path.join(dir, jobId, 'video.mp4'));
      return dir;
    }

    it('planRun lists pending uploads and runs for them even when the slot is skipped', async () => {
      t = await makeTestDeps();
      const p1 = await seedPending(t, { upload: clearlyMissing(), createdAt: at(NOW, 120) });
      const p = await planRun(t.deps, { now: new Date(`${TODAY}T20:17:00Z`) });
      expect(p).toMatchObject({ action: 'run', reason: 'pending_uploads' });
      expect(p.pending).toEqual([{ jobId: p1.jobId, artifactRunId: ARTIFACT_RUN_ID, artifactName: `video-${p1.jobId}` }]);
    });

    it('planRun under the kill switch reports pending uploads but does not run for them', async () => {
      t = await makeTestDeps({ env: { ELI5_KILL_SWITCH: '1' } });
      await seedPending(t, { upload: clearlyMissing(), createdAt: at(NOW, 120) });
      const p = await planRun(t.deps, { now: new Date(NOW) });
      expect(p).toMatchObject({ action: 'skip', reason: 'kill_switch' });
      expect(p.pending).toHaveLength(1);
    });

    it('a freshly uploaded pending video fills the runnable slot with its publishAt; nothing is rendered', async () => {
      t = await autoReupload();
      const spies = llmSpies(t);
      const p1 = await seedPending(t, { upload: clearlyMissing(), createdAt: at(NOW, 900) });
      await t.deps.repo.slots.upsert(YESTERDAY, 1, { status: 'running', jobId: p1.jobId, goLiveAt: `${YESTERDAY}T22:00:00.000Z` });
      const pendingDir = await stage(t, p1.jobId, p1.videoPath);

      const s = await runSlot(t.deps, { now: clock(NOW), privacy: 'public', pendingDir });
      expect(s.pending).toEqual([{ jobId: p1.jobId, outcome: 'published', via: 'uploaded', filledSlot: true }]);
      expect(s).toMatchObject({ action: 'skip', reason: 'already_filled', run: null });
      expect(fake(t).calls.map((c) => c.jobId)).toEqual([p1.jobId]);
      expect(fake(t).calls[0]!.publishAt).toBe(`${TODAY}T14:00:00.000Z`);
      expect(vi.mocked(renderVideo)).not.toHaveBeenCalled();
      expect(llmCalls(spies)).toBe(0);

      const slot = await t.deps.repo.slots.get(TODAY, 0);
      expect(slot).toMatchObject({ status: 'scheduled', jobId: p1.jobId });
      const original = await t.deps.repo.slots.get(YESTERDAY, 1);
      expect(original?.status).toBe('failed');
      expect(original?.lastError).toContain(`${TODAY} #0`);
      expect((await t.deps.repo.jobs.get(p1.jobId))?.status).toBe('published');
    });

    it('a pending video found already live updates its original slot; the current slot still renders a new video', async () => {
      t = await makeTestDeps();
      const p1 = await seedPending(t, { upload: clearlyMissing(), createdAt: at(NOW, 900) });
      await t.deps.repo.slots.upsert(YESTERDAY, 0, { status: 'running', jobId: p1.jobId, goLiveAt: `${YESTERDAY}T14:00:00.000Z` });
      fake(t).existing.set(p1.jobId, { remoteId: 'yt_live', url: 'https://youtu.be/yt_live', privacyReported: 'private', publishAt: null });
      const pendingDir = await stage(t, p1.jobId, p1.videoPath);

      const s = await runSlot(t.deps, { now: clock(NOW), privacy: 'public', pendingDir });
      expect(s.pending).toEqual([{ jobId: p1.jobId, outcome: 'published', via: 'found', filledSlot: false }]);
      expect((await t.deps.repo.slots.get(YESTERDAY, 0))?.status).toBe('published');
      expect(s.action).toBe('run');
      expect(s.run?.outcome).toBe('published');
      expect(s.run?.jobId).not.toBe(p1.jobId);
      expect(fake(t).calls.map((c) => c.jobId)).toEqual([s.run!.jobId]);
      expect((await t.deps.repo.slots.get(TODAY, 0))).toMatchObject({ status: 'scheduled', jobId: s.run!.jobId });
    });

    it('a pending job without its artifact is reconciled only: a needed re-upload ends needs_attention, never re-rendered', async () => {
      t = await autoReupload();
      const p1 = await seedPending(t, { upload: clearlyMissing(), createdAt: at(NOW, 900) });
      const s = await runSlot(t.deps, { now: clock(NOW), privacy: 'public', pendingDir: path.join(t.tmp, 'absent') });
      expect(s.pending).toEqual([{ jobId: p1.jobId, outcome: 'needs_attention', via: 'failed', filledSlot: false }]);
      expect(fake(t).findCalls.filter((j) => j === p1.jobId)).toHaveLength(1);
      expect(fake(t).calls.map((c) => c.jobId)).not.toContain(p1.jobId);
      expect((await t.deps.repo.jobs.get(p1.jobId))?.status).toBe('needs_attention');
      // The slot is served by a fresh video (a different topic), not by re-rendering the pending one.
      expect(s.run?.outcome).toBe('published');
      expect(s.run?.jobId).not.toBe(p1.jobId);
    });

    it('each pending job is attempted once; a throw in one never stops the others or the slot render', async () => {
      t = await makeTestDeps();
      const bad = await seedPending(t, { upload: clearlyMissing(), createdAt: at(NOW, 900) });
      const waiting = await seedPending(t, { upload: { status: 'interrupted', attempts: 1, attemptStartedAt: at(NOW, 5) }, createdAt: at(NOW, 600) });
      const pendingDir = await stage(t, waiting.jobId, waiting.videoPath);
      await mkdir(path.join(pendingDir, bad.jobId), { recursive: true });
      await writeFile(path.join(pendingDir, bad.jobId, 'video.mp4'), 'not the logged video');
      const alert = vi.spyOn(t.deps.notifier, 'alert');

      const s = await runSlot(t.deps, { now: clock(NOW), privacy: 'public', pendingDir });
      expect(s.pending.map((r) => [r.jobId, r.outcome])).toEqual([
        [bad.jobId, 'error'],
        [waiting.jobId, 'upload_pending'],
      ]);
      expect(s.pending[0]!.error).toContain('sha256');
      expect(fake(t).findCalls.filter((j) => j === waiting.jobId)).toHaveLength(1);
      expect(fake(t).findCalls).not.toContain(bad.jobId);
      expect(alert.mock.calls.some(([e]) => e.jobId === bad.jobId && e.message.includes('could not be finished'))).toBe(true);
      expect((await t.deps.repo.jobs.get(bad.jobId))?.status).toBe('upload_pending');
      expect(s.run?.outcome).toBe('published');
    });
  });
});
