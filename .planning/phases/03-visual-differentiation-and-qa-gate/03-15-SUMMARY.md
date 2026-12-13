---
phase: 03-visual-differentiation-and-qa-gate
plan: 15
subsystem: upload
tags: [gap-closure, CR-02, VID-06, idempotency, publish-gate]
requires:
  - "03-14: JobStatus needs_attention, UploadStatus interrupted, RunOutcome needs_attention (exit 4)"
provides:
  - "uploadStage short-circuit: an 'uploading'/'interrupted' row is never re-posted on any path"
  - "JOB_STATUS_FOR_UPLOAD interrupted -> needs_attention (terminal, exit 4)"
affects: [03-16, 03-17]
tech-stack:
  added: []
  patterns:
    - "Unknown publish outcome fails closed: mark 'interrupted', alert, burn topic, never call publisher again"
key-files:
  created:
    - apps/pipeline/test/upload-resume.test.ts
  modified:
    - apps/pipeline/src/stages/upload.ts
    - apps/pipeline/src/orchestrator/run.ts
decisions:
  - "CR-02 closed by needs_attention + error alert, not by YouTube reconciliation (fail-closed and testable offline); no --force-republish flag, the owner clears the job with `pnpm eli5 job abandon <id>` (03-17)"
  - "The interrupted check sits before dry-run and kill switch, so neither can overwrite the 'interrupted' evidence or hand the topic back"
  - "attempts is left unchanged when a row is marked 'interrupted'"
metrics:
  duration: "15 min"
  completed: 2026-12-13
  tasks: 1
  files: 3
---

# Phase 03 Plan 15: Interrupted publish is never re-posted (CR-02) Summary

If a run dies after `uploadStage` has saved `'uploading'` but before it saves `'posted'`, the next run (automatic resume, `--job`, dry run or kill switch) no longer calls `publisher.publish` again. Instead it:
- marks the upload row `'interrupted'`, with lastError "interrupted mid-publish (outcome unknown); not re-posted";
- sends an error alert that names the job and the title and says "Check the channel ... `pnpm eli5 job abandon <id>`";
- burns the topic (marks it used);
- ends the job in the terminal status `needs_attention` (exit 4).

The run after that starts a fresh job.

## What was built

- **upload.ts:** new step (a2), placed directly after the `posted` check and before dry-run, kill switch and `'uploading'`. It applies when `existing.status` is `'uploading'` or `'interrupted'`, and does three things:
  - writes `log.error`;
  - sends `notifier.alert({ level: 'error', stage: 'upload', ... })`, built from message strings only (T-01-09);
  - returns `repo.uploads.set(..., { status: 'interrupted', lastError })`, leaving attempts unchanged.

  The JSDoc state-machine line is updated to match.
- **run.ts:**
  - `JOB_STATUS_FOR_UPLOAD` gains `interrupted: 'needs_attention'`.
  - `setStatus` now writes error text for `needs_attention`.
  - A CR-02 comment on the topic branch explains why `'interrupted'` burns the topic. No logic change was needed there, because only `skipped_dry_run` and `blocked_kill_switch` give a topic back.
- **upload-resume.test.ts:** 6 tests under "CR-02: an interrupted publish is never re-posted (03-15)". Each one sets up the same way: a crash after `qa`, then an `'uploading'` row, then a resume. The cases are:
  - automatic resume;
  - the following run gets a fresh job;
  - explicit `--job`;
  - dry run;
  - kill switch;
  - a unit test of `uploadStage` with an existing `'interrupted'` row.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (RED) | 829f265 | test(03-15): interrupted publish must never be re-posted (CR-02) |
| 1 (GREEN) | d56e093 | fix(03-15): interrupted upload ends needs_attention, never re-posts (CR-02) |

## Verification

- `pnpm vitest run upload-resume.test.ts publish-gate.test.ts`: 23/23 passed.
- `pnpm typecheck`: exit 0.
- `pnpm test`: 639 passed, 1 failed, 2 skipped (60 files).
  - **Flaky test:** `duration-loop.test.ts > duration loop (AUD-03, D-08) and voice failures (D-03) > slowTakes 99: every take too long → topic rejected length_out_of_range, next topic tried` hit its timeout (30.5 s) under full-suite load.
  - The same file re-run alone passed 6/6 in 3.2 s. This plan does not touch it.
- Acceptance greps:
  - `status === 'uploading'` is at upload.ts:120, before `isDryRun(config` at :139.
  - `status: 'interrupted'` is present.
  - `interrupted: 'needs_attention'` is in run.ts.
  - The test file contains "CR-02".
- Only fakes and tmp `file:` DBs were used. There was no live Turso and no real upload.

## Deviations from Plan

None. The plan was executed as written. (Test 6 uses `as never` for the minimal PublishMetadata fixture, because only `title` is read on this path.)

## TDD Gate Compliance

RED (`test(03-15)` 829f265) had all 6 tests failing for the expected reason: the resumed job published, or went to dry_run_complete or blocked_kill_switch. GREEN (`fix(03-15)` d56e093) followed and all tests pass.

## Threat Flags

None. T-03-15-01, -02 and -04 are mitigated and tested. T-03-15-03 is accepted as designed.

## Self-Check: PASSED
