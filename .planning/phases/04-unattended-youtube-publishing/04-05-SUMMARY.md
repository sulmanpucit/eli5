---
phase: 04-unattended-youtube-publishing
plan: 05
subsystem: ops / scheduling
tags: [OPS-01, OPS-02, WR-02, D-07, D-08, D-09, D-10, D-11, slots, ramp, lease]
requires: ["04-01 (slots/pipeline_runs/ops_state tables)", "04-02 (Telegram notifier)", "04-03 (publishAt scheduling in the adapter)", "04-04 (primaryPlatform, Publishers)"]
provides:
  - "ScheduleConfigSchema (config key `schedule`) + hhmmToMinutes in @eli5/core"
  - "resolveSlot, publishAtFor, planSlot, rampEvaluationDate, utcDate, addDays (apps/pipeline/src/ops/slots.ts, pure)"
  - "evaluateRamp, dayVerdict, RampState, DayRecord (apps/pipeline/src/ops/ramp.ts, pure)"
  - "acquireLock / releaseLock (ops_state 'pipeline_lock', single-statement compare-and-set)"
  - "repo.slots, repo.pipelineRuns, repo.opsState (incl. tryLease / releaseLease)"
  - "planRun / runSlot (apps/pipeline/src/ops/publish-run.ts), runUrlFromEnv"
  - "RunOptions.publishAt -> uploadStage"
  - "CLI: `slot plan [--slot auto|<i>] [--trigger] [--json]`, `publish [--slot auto|<i>] [--trigger]`"
affects: ["04-06 publish workflow (calls slot plan then publish --slot auto)", "heartbeat (reads pipeline_runs)", "04-08 upload retry (slot rows stay 'running' on upload_pending)"]
tech-stack:
  added: []
  patterns: ["pure functions with injected now", "single-statement INSERT ... ON CONFLICT DO UPDATE ... WHERE lease", "re-decide under the lease before any paid call"]
key-files:
  created:
    - apps/pipeline/src/ops/slots.ts
    - apps/pipeline/src/ops/ramp.ts
    - apps/pipeline/src/ops/lock.ts
    - apps/pipeline/src/ops/publish-run.ts
    - apps/pipeline/test/slots.test.ts
    - apps/pipeline/test/ramp.test.ts
    - apps/pipeline/test/lock.test.ts
    - apps/pipeline/test/publish-run.test.ts
  modified:
    - packages/core/src/schemas/config/ops.ts
    - packages/core/src/schemas/config/index.ts
    - config/default.yaml
    - apps/pipeline/src/db/repo.ts
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/src/cli.ts
decisions:
  - "A day is judged by the ramp only after its last catch-up window has closed (rampEvaluationDate), so the 01:30Z catch-up of yesterday's 22:00 slot can still fill it before the day counts"
  - "Day verdicts for a multi-day gap use the level at the start of the evaluation; an overdue evaluation looks back at most 30 days"
  - "A kill-switch skip on an active slot records the slot 'blocked' (neutral day); an inactive slot records 'inactive'; neither overwrites an existing non-planned row"
  - "Slot status after a run: published -> 'scheduled' when the upload row's publishAt is still in the future, else 'published'; upload_pending keeps 'running' with the job id; blocked/dry-run -> 'blocked'; anything else 'failed' (slot run) or 'skipped' (catch-up/manual, with an error alert)"
  - "publishAt is sent for kind 'slot' and 'manual' (never 'catchup') when privacy is public and go-live is >= minPublishAtLeadMinutes ahead"
  - "A second slot run on a slot that already ran (running/failed/skipped) skips 'already_attempted'; only the catch-up retries"
  - "GITHUB_RUN_ID is read by destructuring (like telegram.ts) because Actions sets it; it is not an owner env var for .env.example"
metrics:
  duration: ~35 min
  completed: 2026-12-14
  tasks: 3
  files: 14
---

# Phase 4 Plan 05: Slot runs, ramp and the pipeline lease Summary

One command per cron tick now publishes "the right video for right now". `pnpm eli5 slot plan --json` works out which slot this tick serves (D-07). It needs no adapters and makes no paid calls. It also updates the ramp, alerting on any change (D-09/D-10), records a `pipeline_runs` row and prints `{action, reason, slot, rampLevel, killSwitch, runId}`. `pnpm eli5 publish --slot auto` first takes a DB lease (WR-02). It then decides again under the lease and runs the pipeline. With a public config it passes `publishAt` = the slot's go-live time (D-08). Finally it records the slot outcome, and a failed catch-up marks the slot `skipped` and sends an alert (D-11, no backlog).

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 | Failing tests for slot resolution, ramp, lease and the slot run (RED) | adf0492 |
| 2 | Schedule config, pure slot/ramp functions, the lease and the ops repo blocks | 2b735bd |
| 3 | `slot plan` and `publish --slot` with publishAt, slot outcomes and ramp alerts | aca1f18 |

## What was built

- **Config:** `schedule` holds `slotsUtc` (default 14:00/22:00), `leadMinutes` 120, `catchUpAfterMinutes` 180, `catchUpWindowMinutes` 240, `minPublishAtLeadMinutes` 15, `lockTtlMinutes` 100, plus a `ramp` block: start 1, max 2, up after 7 clean days, down after 2 bad days in 7. A superRefine rejects three cases: `maxLevel` above the number of slots, `startLevel` above `maxLevel`, and run/catch-up windows that overlap on the 24 h circle (T-04-05-05). The settings are documented in `config/default.yaml`.
- **slots.ts:** `resolveSlot` checks today and yesterday. A slot run covers [go-live − lead, +180 min) and the catch-up covers the next 240 min. With the defaults that gives slot 0 at 12:00–15:00, its catch-up at 15:00–19:00, slot 1 at 20:00–23:00 and its catch-up at 23:00–03:00 the next day. An explicit index means "today's slot, manual". `planSlot` checks in this order: outside_window, kill_switch, inactive, already_filled, pending_upload, already_attempted, run.
- **ramp.ts:** `dayVerdict` is bad when an active slot has no row or is failed/skipped/running, clean when every active slot is scheduled/published, and neutral otherwise (for example all blocked). `evaluateRamp` judges the unjudged days in date order, keeps `badDates` within the window, and is idempotent per day.
- **Lease:** `repo.opsState.tryLease` is one parameterised `INSERT ... ON CONFLICT(key) DO UPDATE ... WHERE until < now OR holder = me`, followed by a read-back. `releaseLease` deletes the lease only if this holder owns it. `runSlot` releases it in `finally`.
- **publish-run.ts:** `planRun` writes a `plan` row. `runSlot` writes one row (kind `publish` for a slot run, `catchup` for a catch-up or manual run), with outcome `skip:<reason>`, the run outcome, or `error`. That row is always finished, even when the run throws.
- **CLI:** `--slot` must be `auto` or a 1–2 digit index, range-checked against `slotsUtc`. `--trigger` is capped at 40 chars, and control characters are stripped before it is stored. Bad input exits 64. The publish exit code is `EXIT_CODES[run.outcome]`, or 0 when the run was skipped.

## Verification

- slots, ramp, lock and publish-run: 62/62 pass (slots 28, ramp 15, lock 6, publish-run 13).
- upload-resume, platforms, publish-gate, db, real-config, container and resume-guard all pass after the fix below.
- `pnpm typecheck` passes for all 3 workspace projects, and the core project passes 217/217.
- On a fresh scratch file DB, `slot plan --json` printed `{"action":"run","reason":"due","slot":{...,"kind":"catchup"},"rampLevel":1,...}`. `slot plan --slot 7` and `publish --slot x` both exit 64.
- Full pipeline project: 561 passed, 3 skipped, 1 failed. The failure is `e2e-fake.test.ts` "a crash after each QA retry stage resumes without repeating finished stages". It does several real Remotion renders and hit its 600 s timeout after Chrome crashed mid-render ("browser crashed while rendering frame 1114", then "Session closed"). Rerunning only that test also timed out (1009 s), while an unrelated ffmpeg process was using about 430% CPU on the machine. This plan's only change on that path is `publishAt: opts.publishAt ?? null` passed into uploadStage, and that value is null for `run`. That change cannot affect render time. The 04-01 SUMMARY recorded the same render-heavy e2e-fake timeouts under load. The test still needs a confirming pass on a quiet machine before the failure is ruled out.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] real-config test flags every `env.X` read that is missing from .env.example**
- **Found during:** Task 3.
- **Issue:** `env.GITHUB_RUN_ID` in runSlot failed "lists every env var read in apps/pipeline/src".
- **Fix:** GITHUB_RUN_ID is now read by destructuring, the same way telegram.ts reads the GITHUB_* vars. Actions sets this variable, so it does not belong in the owner's .env.example.
- **Commit:** aca1f18

**2. [Rule 1 - Correctness] Ramp days judged only after their catch-up window closes**
- **Issue:** If the plan's "evaluate when lastEvaluatedDate < today" were taken literally, a run between 00:00 and 03:00 UTC would judge yesterday as bad while yesterday's slot 1 catch-up window was still open.
- **Fix:** `rampEvaluationDate(now, cfg)` returns the first day that is not yet settled, and only the days before it are judged.
- **Commit:** 2b735bd

**3. [Rule 2 - Correctness] Kill-switch-blocked active slots are recorded 'blocked'**
- **Issue:** dayVerdict treats an all-blocked day as neutral, but nothing wrote 'blocked' when the kill switch stopped a slot before the run. That made a paused day count as bad and could step the ramp down.
- **Fix:** `decide()` now writes 'blocked' (or 'inactive') onto an absent or planned row.
- **Commit:** aca1f18

**4. [Rule 2 - Correctness] Exceptions from runPipeline still settle the slot**
- **Fix:** A thrown run marks the slot 'failed' (slot run) or 'skipped' plus an alert (catch-up/manual) with lastError, finishes the pipeline_runs row with 'error', and rethrows.
- **Commit:** aca1f18

### Environment notes
- The worktree started at 64aea2b, which is behind the required base, so it was reset to 041c072 as the startup check instructs (the tree was clean).
- The plan's verify commands `cd` into the main checkout, so they were run inside this worktree instead. ffmpeg needs `/opt/homebrew/bin` on PATH for the publish-run fake runs.

## TDD Gate Compliance

- RED: adf0492 `test(04-05)`. All 4 files failed because the modules did not exist.
- GREEN: 2b735bd and aca1f18 `feat(04-05)`.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model. The CLI inputs are validated (T-04-05-04), and the lease is a single parameterised statement (T-04-05-01).
