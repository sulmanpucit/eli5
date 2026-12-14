import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { Notifier, RunOutcome, RunSummary } from '@eli5/core';
import type { AdapterDeps } from '../adapters/deps.js';
import type { Deps } from '../container.js';
import type { SlotRow, SlotStatus } from '../db/schema.js';
import { runPipeline } from '../orchestrator/run.js';
import { collectPendingUploads, publishUpload, type PendingUpload, type PublishVia } from '../stages/publish-upload.js';
import { isKillSwitchOn, primaryPlatform } from '../orchestrator/switches.js';
import { acquireLock, releaseLock } from './lock.js';
import { dayVerdict, evaluateRamp, type DayRecord, type RampState } from './ramp.js';
import {
  addDays,
  planSlot,
  publishAtFor,
  rampEvaluationDate,
  resolveSlot,
  type Privacy,
  type ResolvedSlot,
  type SlotDecision,
} from './slots.js';

/**
 * OPS-01 / OPS-02 / WR-02: "the right video for right now". `slot plan` (cheap, no adapters) tells the
 * workflow whether this cron tick has work; `publish --slot auto|<i>` takes the lease, serves the slot,
 * records its outcome and moves the ramp.
 */

/** What planRun needs: no adapters, so the CI plan job needs only the DB and Telegram secrets. */
export type PlanDeps = Pick<AdapterDeps, 'repo' | 'config' | 'env' | 'logger'> & { notifier: Notifier };

export const RAMP_KEY = 'ramp';
/** How far back an overdue ramp evaluation looks (a long outage is judged on its last month only). */
const RAMP_MAX_LOOKBACK_DAYS = 30;
/** T-04-05-04: --trigger is only logged and stored, capped. */
const TRIGGER_MAX = 40;

export interface PlanReport {
  action: 'run' | 'skip';
  reason: string;
  slot: ResolvedSlot | null;
  rampLevel: number;
  killSwitch: boolean;
  /** pipeline_runs id of this plan. */
  runId: string;
  /**
   * D-16 (04-08): uploads this run finishes first (the publish workflow downloads each artifact). Non-empty
   * makes the action 'run' (reason 'pending_uploads') even when the slot itself would be skipped.
   */
  pending: Array<Pick<PendingUpload, 'jobId' | 'artifactRunId' | 'artifactName'>>;
}

/** D-16 (04-08): what the pending pass did with one pending upload. */
export interface PendingResult {
  jobId: string;
  outcome: RunOutcome | 'error';
  via: PublishVia | null;
  /** True when this video filled the current slot (no new video is rendered for it). */
  filledSlot: boolean;
  error?: string;
}

export interface SlotRunSummary {
  action: 'run' | 'skip';
  reason: string;
  slot: ResolvedSlot | null;
  rampLevel: number;
  killSwitch: boolean;
  /** The pipeline run (null when skipped). */
  run: RunSummary | null;
  /** D-16 (04-08): the pending uploads finished before the slot decision. */
  pending: PendingResult[];
}

interface Decided {
  decision: SlotDecision;
  slot: ResolvedSlot | null;
  rampLevel: number;
  killSwitch: boolean;
}

function capTrigger(trigger: string | null | undefined): string | null {
  if (trigger == null) return null;
  const t = trigger.replace(/[^\x20-\x7e]/g, '').slice(0, TRIGGER_MAX);
  return t === '' ? null : t;
}

/** Actions run link when the GITHUB_* vars are all set, else null. */
export function runUrlFromEnv(env: Readonly<Record<string, string | undefined>>): string | null {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id } = env;
  return server && repo && id ? `${server}/${repo}/actions/runs/${id}` : null;
}

function isRampState(v: unknown): v is RampState {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  return (
    typeof s.level === 'number' &&
    typeof s.cleanStreak === 'number' &&
    Array.isArray(s.badDates) &&
    typeof s.lastEvaluatedDate === 'string'
  );
}

/**
 * D-09 / D-10: load the ramp, judge every settled day not judged yet, save it and alert on every level
 * change. Returns the current level (clamped to the configured range).
 */
async function updateRamp(x: PlanDeps, now: Date): Promise<number> {
  const cfg = x.config.schedule;
  const stored = await x.repo.opsState.get<unknown>(RAMP_KEY);
  const state = isRampState(stored) ? { ...stored, changedAt: stored.changedAt ?? null } : null;
  const today = rampEvaluationDate(now, cfg);
  const yesterday = addDays(today, -1);
  const clamp = (n: number): number => Math.min(Math.max(1, Math.trunc(n)), cfg.ramp.maxLevel);
  if (state && state.lastEvaluatedDate >= yesterday) return clamp(state.level);

  const days: DayRecord[] = [];
  if (state) {
    const level = clamp(state.level);
    const lookback = addDays(today, -RAMP_MAX_LOOKBACK_DAYS);
    let from = addDays(state.lastEvaluatedDate, 1);
    if (from < lookback) from = lookback;
    const rows = await x.repo.slots.listBetween(from, yesterday);
    const active = Array.from({ length: level }, (_, i) => i);
    for (let d = from; d <= yesterday; d = addDays(d, 1)) {
      days.push({ date: d, verdict: dayVerdict(rows.filter((r: SlotRow) => r.slotDate === d), active) });
    }
  }
  const before = state ? { ...state, level: clamp(state.level) } : null;
  const { state: next, change } = evaluateRamp({ state: before, days, today, cfg });
  await x.repo.opsState.set(RAMP_KEY, next);
  if (change) {
    const reason =
      change === 'up'
        ? `${cfg.ramp.stepUpAfterCleanDays} clean days in a row`
        : `${cfg.ramp.stepDownBadDays} bad days within ${cfg.ramp.stepDownWindowDays}`;
    x.logger.info({ ramp: next, change }, 'ramp changed');
    // D-10: every ramp change alerts.
    await x.notifier.alert({
      level: change === 'up' ? 'info' : 'warn',
      stage: 'ramp',
      kind: 'ramp',
      message: `Ramp ${change}: now ${next.level} video(s)/day (${reason})`,
    });
  }
  return next.level;
}

/** Resolve the slot, update the ramp and decide; marks inactive / kill-switch-blocked slots. */
async function decide(x: PlanDeps, now: Date, explicitIndex: number | undefined): Promise<Decided> {
  const cfg = x.config.schedule;
  const slot = resolveSlot(now, cfg, explicitIndex);
  const rampLevel = await updateRamp(x, now);
  const killSwitch = isKillSwitchOn(x.config, x.env);
  const slotRow = slot ? await x.repo.slots.get(slot.slotDate, slot.slotIndex) : null;
  const slotJobStatus = slotRow?.jobId ? ((await x.repo.jobs.get(slotRow.jobId))?.status ?? null) : null;
  const decision = planSlot({ slot, rampLevel, slotRow, slotJobStatus, killSwitch });

  if (slot && (slotRow === null || slotRow.status === 'planned' || slotRow.status === 'inactive')) {
    // D-09: an inactive slot is recorded so the day's verdict ignores it; a kill-switch block on an active slot
    // is recorded 'blocked' so the ramp treats the day as neutral (the owner paused it).
    let mark: SlotStatus | null = null;
    if (decision.reason === 'inactive') mark = 'inactive';
    else if (decision.reason === 'kill_switch' && (slot.slotIndex < rampLevel || slot.kind === 'manual')) mark = 'blocked';
    if (mark && slotRow?.status !== mark) await x.repo.slots.upsert(slot.slotDate, slot.slotIndex, { status: mark, goLiveAt: slot.goLiveAt });
  }
  return { decision, slot, rampLevel, killSwitch };
}

/**
 * `slot plan`: decide whether this tick has work, without adapters or paid calls. Records one pipeline_runs
 * row (kind 'plan'), which also tells the heartbeat the schedule fired.
 */
export async function planRun(
  x: PlanDeps,
  opts: { now: Date; explicitIndex?: number; trigger?: string | null },
): Promise<PlanReport> {
  const guess = resolveSlot(opts.now, x.config.schedule, opts.explicitIndex);
  const run = await x.repo.pipelineRuns.start({
    kind: 'plan',
    trigger: capTrigger(opts.trigger),
    slotDate: guess?.slotDate ?? null,
    slotIndex: guess?.slotIndex ?? null,
    runUrl: runUrlFromEnv(x.env),
  });
  try {
    const d = await decide(x, opts.now, opts.explicitIndex);
    const pending = (await collectPendingUploads(x, opts.now)).map(({ jobId, artifactRunId, artifactName }) => ({ jobId, artifactRunId, artifactName }));
    // D-16: pending uploads are finished even when the slot has no work (not under the kill switch: nothing could be sent).
    const forPending = d.decision.action === 'skip' && pending.length > 0 && !d.killSwitch;
    const report: PlanReport = {
      action: forPending ? 'run' : d.decision.action,
      reason: forPending ? 'pending_uploads' : d.decision.reason,
      slot: d.slot,
      rampLevel: d.rampLevel,
      killSwitch: d.killSwitch,
      runId: run.id,
      pending,
    };
    await x.repo.pipelineRuns.finish(run.id, { outcome: report.action === 'run' ? 'run' : `skip:${report.reason}` });
    x.logger.info({ plan: report }, 'slot plan');
    return report;
  } catch (e) {
    await x.repo.pipelineRuns.finish(run.id, { outcome: 'error' }).catch(() => undefined);
    throw e;
  }
}

export interface RunSlotOptions {
  /** Injected clock (the CLI passes () => new Date()). */
  now: () => Date;
  explicitIndex?: number;
  trigger?: string | null;
  /** Override of publisher.youtube.privacy (tests; the fake publisher has none and counts as private). */
  privacy?: Privacy;
  /** Lease holder id (default gha-<GITHUB_RUN_ID> or host-<pid>). */
  holder?: string;
  /** D-16 (04-08): directory holding <jobId>/video.mp4 (+ cover.jpg) for pending uploads (downloaded artifacts). */
  pendingDir?: string | null;
}

async function isFile(file: string): Promise<boolean> {
  return stat(file).then(
    (s) => s.isFile(),
    () => false,
  );
}

/**
 * D-16 (04-08): finish every pending upload of the last reconcile.lookbackHours once, before the slot renders.
 * Each goes through publishUpload (check-first, sha-verified). A video freshly uploaded while the current slot
 * is runnable fills that slot (with its publishAt, D-08), so no second video is rendered for it (T-04-08-04);
 * a video found already live (or uploaded with no slot to fill) updates the slot it was made for instead.
 * One pending job's error is logged and alerted and never stops the others or the slot render.
 */
async function finishPendingUploads(
  deps: Deps,
  x: { current: Decided; privacy: Privacy; now: () => Date; pendingDir: string | null },
): Promise<PendingResult[]> {
  const { repo, config, notifier, logger } = deps;
  const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 500);
  let list: PendingUpload[];
  try {
    list = await collectPendingUploads(deps, x.now());
  } catch (e) {
    logger.error({ error: errMsg(e) }, 'could not list pending uploads; continuing with the slot');
    return [];
  }
  if (list.length === 0) return [];
  const fillable = x.current.decision.action === 'run' ? x.current.slot : null;
  let filled = false;
  const results: PendingResult[] = [];
  for (const p of list) {
    const dir = x.pendingDir ? path.join(x.pendingDir, p.jobId) : null;
    const video = dir ? path.join(dir, 'video.mp4') : null;
    const cover = dir ? path.join(dir, 'cover.jpg') : null;
    const videoPath = video && (await isFile(video)) ? video : null;
    const coverPath = cover && (await isFile(cover)) ? cover : null;
    const fillSlot = !filled && fillable && videoPath ? fillable : null;
    const publishAt = fillSlot ? publishAtFor(fillSlot, x.now(), x.privacy, config.schedule.minPublishAtLeadMinutes) : null;
    try {
      logger.info({ jobId: p.jobId, videoAvailable: videoPath !== null, publishAt }, 'finishing a pending upload (D-16)');
      const r = await publishUpload(deps, { jobId: p.jobId, videoPath, coverPath, publishAt, now: x.now, logger });
      let filledSlot = false;
      if (r.outcome === 'published') {
        const up = await repo.uploads.get(p.jobId, primaryPlatform(config));
        const status: SlotStatus = up?.publishAt != null && Date.parse(up.publishAt) > x.now().getTime() ? 'scheduled' : 'published';
        const originals = await repo.slots.findByJob(p.jobId);
        const same = (o: SlotRow, s: ResolvedSlot): boolean => o.slotDate === s.slotDate && o.slotIndex === s.slotIndex;
        if (r.via === 'uploaded' && fillSlot) {
          const prev = await repo.slots.get(fillSlot.slotDate, fillSlot.slotIndex);
          await repo.slots.upsert(fillSlot.slotDate, fillSlot.slotIndex, {
            status,
            jobId: p.jobId,
            goLiveAt: fillSlot.goLiveAt,
            attempts: (prev?.attempts ?? 0) + 1,
            lastError: null,
          });
          filled = true;
          filledSlot = true;
          // Its own slot missed its go-live: settle it (a 'running' slot naming a published job would invite a catch-up).
          for (const o of originals) {
            if (!same(o, fillSlot) && o.status === 'running') {
              await repo.slots.upsert(o.slotDate, o.slotIndex, { status: 'failed', lastError: `published later in slot ${fillSlot.slotDate} #${fillSlot.slotIndex}` });
            }
          }
        } else {
          for (const o of originals) {
            if (o.status === 'running') await repo.slots.upsert(o.slotDate, o.slotIndex, { status, lastError: null });
          }
        }
      }
      results.push({ jobId: p.jobId, outcome: r.outcome, via: r.via, filledSlot });
    } catch (e) {
      const error = errMsg(e);
      logger.error({ jobId: p.jobId, error }, 'pending upload could not be finished; continuing');
      await notifier.alert({ level: 'error', stage: 'upload', jobId: p.jobId, message: `Pending upload for job ${p.jobId} could not be finished: ${error}`.slice(0, 2000) });
      results.push({ jobId: p.jobId, outcome: 'error', via: null, filledSlot: false, error });
    }
  }
  return results;
}

/** D-08 / D-11: slot status for a finished run. */
function slotStatusFor(run: RunSummary, slot: ResolvedSlot, scheduled: boolean): SlotStatus {
  switch (run.outcome) {
    case 'published':
      return scheduled ? 'scheduled' : 'published';
    case 'blocked_kill_switch':
    case 'dry_run_complete':
      return 'blocked';
    case 'upload_pending':
      // The video may be live: keep the slot running with the job so the catch-up skips it (pending_upload).
      return 'running';
    default:
      return slot.kind === 'slot' ? 'failed' : 'skipped';
  }
}

async function alertSkipped(notifier: Notifier, slot: ResolvedSlot, outcome: string, jobId: string | null): Promise<void> {
  await notifier.alert({
    level: 'error',
    stage: 'slot',
    kind: 'failure',
    ...(jobId ? { jobId } : {}),
    message: `Slot ${slot.slotDate} #${slot.slotIndex} skipped: catch-up also failed (${outcome}); no backlog (D-11)`,
  });
}

/**
 * `publish --slot auto|<i>`: take the WR-02 lease (refused -> skip 'locked' before any paid call), decide
 * again under the lease, then run the pipeline with publishAt for the slot (D-08) and record the slot
 * outcome. A failed catch-up marks the slot 'skipped' and alerts (D-11). Writes one pipeline_runs row
 * (kind 'publish' for a slot run, 'catchup' for a catch-up or manual run). The lease is always released.
 */
export async function runSlot(deps: Deps, opts: RunSlotOptions): Promise<SlotRunSummary> {
  const { repo, config, env, notifier, logger } = deps;
  const cfg = config.schedule;
  // GITHUB_RUN_ID is set by Actions itself (not an owner setting, so not in .env.example).
  const { GITHUB_RUN_ID: ghaRunId } = env;
  const holder = opts.holder ?? (ghaRunId ? `gha-${ghaRunId}` : `host-${process.pid}`);
  const startedAt = opts.now();
  const guess = resolveSlot(startedAt, cfg, opts.explicitIndex);
  const kindOf = (s: ResolvedSlot | null): string => (s && s.kind !== 'slot' ? 'catchup' : 'publish');
  const pr = await repo.pipelineRuns.start({
    kind: kindOf(guess),
    trigger: capTrigger(opts.trigger),
    slotDate: guess?.slotDate ?? null,
    slotIndex: guess?.slotIndex ?? null,
    runUrl: runUrlFromEnv(env),
  });

  if (!(await acquireLock(repo, holder, startedAt, cfg.lockTtlMinutes * 60_000))) {
    logger.warn({ holder }, 'pipeline lock held by another run; skipping (WR-02)');
    await repo.pipelineRuns.finish(pr.id, { outcome: 'skip:locked' });
    const stored = await repo.opsState.get<unknown>(RAMP_KEY);
    return {
      action: 'skip',
      reason: 'locked',
      slot: guess,
      rampLevel: isRampState(stored) ? stored.level : cfg.ramp.startLevel,
      killSwitch: isKillSwitchOn(config, env),
      run: null,
      pending: [],
    };
  }

  try {
    // Decide again under the lease: another run may have filled the slot meanwhile (T-04-05-01).
    const d0 = await decide(deps, opts.now(), opts.explicitIndex);
    const privacy: Privacy = opts.privacy ?? (config.publisher.youtube.provider === 'youtube' ? config.publisher.youtube.privacy : 'private');
    // D-16: finish yesterday's unfinished uploads first, then decide once more (a pending video may have filled
    // this slot, or settled the job a catch-up was waiting on).
    const pending = await finishPendingUploads(deps, { current: d0, privacy, now: opts.now, pendingDir: opts.pendingDir ?? null });
    const d = pending.length > 0 ? await decide(deps, opts.now(), opts.explicitIndex) : d0;
    const base = { slot: d.slot, rampLevel: d.rampLevel, killSwitch: d.killSwitch };
    if (d.decision.action === 'skip' || !d.slot) {
      await repo.pipelineRuns.finish(pr.id, { outcome: `skip:${d.decision.reason}`, kind: kindOf(d.slot) });
      logger.info({ ...base, reason: d.decision.reason, pending: pending.length }, 'slot run skipped');
      return { action: 'skip', reason: d.decision.reason, ...base, run: null, pending };
    }
    const slot = d.slot;
    const prev = await repo.slots.get(slot.slotDate, slot.slotIndex);
    await repo.slots.upsert(slot.slotDate, slot.slotIndex, {
      status: 'running',
      goLiveAt: slot.goLiveAt,
      attempts: (prev?.attempts ?? 0) + 1,
      jobId: null,
      lastError: null,
    });

    const publishAt = publishAtFor(slot, opts.now(), privacy, cfg.minPublishAtLeadMinutes);
    logger.info({ slot, privacy, publishAt }, 'slot run starting');

    let run: RunSummary;
    try {
      run = await runPipeline(deps, { publishAt, dryRun: false });
    } catch (e) {
      const message = (e instanceof Error ? e.message : String(e)).slice(0, 1000);
      const status: SlotStatus = slot.kind === 'slot' ? 'failed' : 'skipped';
      await repo.slots.upsert(slot.slotDate, slot.slotIndex, { status, lastError: message }).catch(() => undefined);
      if (status === 'skipped') await alertSkipped(notifier, slot, 'error', null);
      throw e;
    }

    let scheduled = false;
    if (run.outcome === 'published') {
      const upload = await repo.uploads.get(run.jobId, primaryPlatform(config));
      scheduled = upload?.publishAt != null && Date.parse(upload.publishAt) > opts.now().getTime();
    }
    const status = slotStatusFor(run, slot, scheduled);
    const failed = status === 'failed' || status === 'skipped';
    const lastError = failed ? ((await repo.jobs.get(run.jobId))?.error ?? `run ${run.outcome}`).slice(0, 1000) : null;
    await repo.slots.upsert(slot.slotDate, slot.slotIndex, { status, jobId: run.jobId, lastError });
    if (status === 'skipped') await alertSkipped(notifier, slot, run.outcome, run.jobId);
    await repo.pipelineRuns.finish(pr.id, { outcome: run.outcome, jobId: run.jobId });
    logger.info({ slot, status, outcome: run.outcome, jobId: run.jobId }, 'slot run finished');
    return { action: 'run', reason: d.decision.reason, ...base, run, pending };
  } catch (e) {
    // Every call leaves a finished pipeline_runs row, even when it throws.
    await repo.pipelineRuns.finish(pr.id, { outcome: 'error' }).catch(() => undefined);
    throw e;
  } finally {
    await releaseLock(repo, holder).catch((e: unknown) =>
      logger.warn({ error: e instanceof Error ? e.message : String(e) }, 'pipeline lock release failed; it expires on its own'),
    );
  }
}
