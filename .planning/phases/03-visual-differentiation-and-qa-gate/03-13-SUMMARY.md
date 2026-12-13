---
phase: 03-visual-differentiation-and-qa-gate
plan: 13
subsystem: db / orchestrator resume
tags: [gap-closure, WR-01, resume, migration-guard, VID-06]
requires: ["03-12"]
provides:
  - "repo.jobs.findRunning over running + rendered"
  - "findRunningJobsRaw over running + rendered"
affects: [orchestrator/run.ts openJob, db/client.ts openDb, eli5 db migrate]
tech-stack:
  added: []
  patterns: ["non-terminal job set = running + rendered, shared by resume and migration guard"]
key-files:
  created: []
  modified:
    - apps/pipeline/src/db/repo.ts
    - apps/pipeline/src/db/preflight.ts
    - apps/pipeline/test/db.test.ts
    - apps/pipeline/test/e2e-fake.test.ts
decisions:
  - "'rendered' is a non-terminal job status: the next unattended run resumes it automatically, and it blocks pending migrations the same way 'running' does (WR-01)"
metrics:
  duration: ~20min
  completed: 2026-12-13
  tasks: 1
  files: 4
---

# Phase 3 Plan 13: Resume and migration-guard 'rendered' jobs (WR-01) Summary

Before this plan, a job stuck in status 'rendered' was stranded: if a run crashed or threw anywhere after the first render (cover, mix, QA, retries, thumbnail poll), nothing picked the job up again and its topic stayed in_progress forever. Now `repo.jobs.findRunning()` (automatic resume) and `findRunningJobsRaw()` (the openDb / `eli5 db migrate` guard) both treat 'rendered' as in flight, the same as 'running'.

## Tasks

| Task | Name | Commits | Files |
|------|------|---------|-------|
| 1 | Resume and guard 'rendered' jobs (WR-01) | df0b00d (RED), b3655d8 (GREEN) | repo.ts, preflight.ts, db.test.ts, e2e-fake.test.ts |

## What changed

- `repo.ts` `findRunning`: the filter changed from `eq(jobs.status, 'running')` to `inArray(jobs.status, ['running', 'rendered'])`. Results are still ordered by createdAt, newest first.
- `preflight.ts` `findRunningJobsRaw`: the query is now `SELECT id FROM jobs WHERE status IN ('running', 'rendered') ORDER BY createdAt`. The JSDoc is updated to match.
- `db.test.ts` has 3 new tests:
  - A rendered job is resumed, and the newer rendered job is chosen over an older running one.
  - None of the six terminal statuses (published, qa_failed, failed, exhausted, dry_run_complete, blocked_kill_switch) is ever resumed.
  - A 0002-era DB that holds only a 'rendered' job makes `findRunningJobsRaw` return it and makes openDb throw MigrationBlockedError.
  - To support the last test, the `db0002` helper takes a new optional status parameter.
- `run.ts`, the JobStatus union and the status set at run.ts:273 are unchanged, as the plan required.

## Verification

- `pnpm vitest run db.test.ts checkpoint.test.ts`: 34/34 passed.
- `pnpm test` (full parallel run): 627 passed, 2 failed, 2 skipped. Both failures were timeouts under load:
  - `duration-loop.test.ts > slowTakes 99` is the documented 30 s flake.
  - `db.test.ts > eli5 db migrate ... --force` hit its 60 s timeout on the CLI subprocess.
  - Re-running both files in isolation gave 26/26 passed.
- `pnpm typecheck`: exit 0.
- All acceptance greps match. The `status = 'running'` count in preflight.ts is 0.
- No existing test expected a new job after a post-render crash, so the checkpoint, topic-loop, e2e-fake and publish-gate tests needed no changes.

## Deviations from Plan

None. The plan allowed an optional comment update in `e2e-fake.test.ts` (around line 303). I clarified that comment to say that a run without a jobId would now also resume the job. This was a comment-only change.

## Known Stubs

None.

## Self-Check: PASSED

- FOUND: apps/pipeline/src/db/repo.ts, apps/pipeline/src/db/preflight.ts, apps/pipeline/test/db.test.ts
- FOUND: df0b00d, b3655d8
