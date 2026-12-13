---
phase: 03-visual-differentiation-and-qa-gate
plan: 16
subsystem: orchestrator
tags: [resume, idempotency, qa-gate, gap-closure, CR-03, WR-12, WR-02, IN-08]
requires:
  - 03-14 (jobs.resumeAttempts, jobs.runMode, bumpResumeAttempts, needs_attention / interrupted statuses)
  - 03-15 (uploadStage 'interrupted' handling, JOB_STATUS_FOR_UPLOAD interrupted -> needs_attention)
provides:
  - MAX_AUTO_RESUMES cap with retirement and a fresh job in the same run
  - run-mode guard (runModeFor, canResumeUnder, JobNotResumableError)
  - in-run settlement of every post-render error (settleAfterThrow)
  - QA_LOGIC_VERSION in the qa stage inputSha
affects:
  - apps/pipeline/src/orchestrator/run.ts (openJob, runPipeline post-render section)
  - 03-18 (owner-gated live 0004 migration: once live, legacy null-mode stranded jobs are swept by a publishing run)
tech-stack:
  added: []
  patterns:
    - "Post-render try/catch keyed by a postRenderStage variable; SimulatedCrash is the only error that escapes"
    - "Job retirement and thrown-error settlement are both decided by the youtube upload row (posted / uploading|interrupted / other)"
key-files:
  created:
    - apps/pipeline/test/resume-guard.test.ts
  modified:
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/src/orchestrator/switches.ts
    - apps/pipeline/src/stages/qa.ts
decisions:
  - "A runQa exception ends the job 'failed' (stage qa), not 'qa_failed': it is a gate error, not a QA verdict; nothing is cached (documented deviation from the review's qa_error artifact idea)"
  - "Post-render failures count against qa.maxQaFailuresPerTopic together with qa_failed jobs; parked topics get reject reason 'failure_parked'"
  - "Explicit --job is owner-driven: never capped and never bumps resumeAttempts, but is refused (JobNotResumableError, no state write) for a foreign run mode"
  - "Non-publishing runs (dry_run, fake_publisher) may resume any job; publish runs resume only 'publish' jobs; publish_fake_content runs resume 'publish' and their own mode only while allowFakeContent is on; null (pre-0004) is never resumed by a publishing run"
metrics:
  duration: 35min
  completed: 2026-12-13
---

# Phase 03 Plan 16: Resume cap, run-mode guard and in-run post-render settlement Summary

A job that keeps failing after render can no longer stop the channel: every post-render error is settled in the same run (published / needs_attention / failed + alert), automatic resumes are capped at 2 before the job is retired and a fresh job made, a real publishing run never resumes dry-run, fake-publisher or legacy jobs, and cached QA passes are tied to `QA_LOGIC_VERSION`.

## What was built

### Task 1: resume cap and run-mode guard (CR-03 cap, WR-02, WR-12)
- `switches.ts`: `runModeFor(config, env, dryRunFlag)` (dry_run, then fake_publisher, then publish_fake_content, else publish) and `canResumeUnder(jobMode, runMode, allowFakeContent)`.
- `run.ts`:
  - `MAX_AUTO_RESUMES = 2` and `JobNotResumableError`.
  - `settleTopicAfterFailure`: only touches a topic still `in_progress` for this job. It counts qa_failed + failed jobs and either parks the topic (`failure_parked`) or hands it back.
  - `retireJob`: decided by the upload row. 'uploading'/'interrupted' sets the row to interrupted, the job to needs_attention and burns the topic. 'posted' sets the job to published and marks the topic used. Anything else sets the job to failed and settles the topic. Every case sends an error alert with stage 'resume' that says "a fresh job starts now"; the needs_attention alert also gives the `job abandon` hint.
  - `openJob(deps, opts, runMode, log)`. With `--job`, a foreign mode is refused before any state write. The automatic path runs a bounded loop (20) that retires foreign-mode or capped jobs and moves on to the next. New jobs record `runMode`.
  - `runPipeline` computes `runMode` after `assertNoFakeContentForPublish`. `runMode`, `jobRunMode` and `resumeAttempts` are now in the resume/new log line.

### Task 2: post-render errors are terminal; QA logic version (CR-03, IN-08)
- `qa.ts`: `export const QA_LOGIC_VERSION = 2`, with a comment on when to bump it.
- `run.ts`:
  - The qa inputSha is now `sha256Json({ video, qa: config.qa, logic: QA_LOGIC_VERSION })`.
  - One try/catch runs from the cover stage through the final status write. `postRenderStage` holds the current step: cover, mix, qa, render.r2, mix.r2, qa.r2, qa_failed, metadata, upload or settle.
  - A `SimulatedCrash` is rethrown. Any other error goes to `settleAfterThrow`, which writes a message of the form `post-render error in <stage>: <message>` (message only, max 1000 chars) and decides the outcome from the upload row:
    - posted: published, plus a warn alert
    - uploading/interrupted: needs_attention, row set to interrupted, topic burned, error alert with the abandon hint
    - anything else: failed, topic handed back or parked, error alert at the stage
  - The runPipeline JSDoc is updated.

## Tests
`apps/pipeline/test/resume-guard.test.ts` (19 tests):
- switches unit tests
- CR-03 cap:
  - retire after 2 automatic resumes and publish a fresh job
  - an 'uploading' row leads to needs_attention
  - topic handed back, or parked at the cap
  - `--job` is not capped
- WR-12 guard:
  - runMode is recorded
  - dry-run jobs are retired by a publishing run
  - legacy null-mode jobs are retired
  - an explicit `--job` is refused with state unchanged
  - a fake-publisher run still resumes a dry-run job
- CR-03 thrown errors:
  - a QA gate that throws on every call ends failed in-run and the next run is fresh
  - a mix throw hands the topic back, then parks it
  - a throw while the row is 'uploading' leads to needs_attention with a single publish
  - a throw after 'posted' leads to published with no re-post
  - SimulatedCrash after mix still rejects
- IN-08: the inputSha includes the logic version, and a pre-IN-08 cached pass is re-checked

Full suite after Task 2: 674 passed, 2 skipped, 1 failed (`abandon.test.ts > WR-13: on a 0003-era DB with a rendered job, abandon exits 0 and db status reports safeToMigrate`), a 60 s timeout under full-suite load. That is a CLI subprocess test from 03-17 that this plan does not touch, and it passes on its own (abandon.test.ts 16/16). After Task 1 the full suite was green (668 passed, 2 skipped). The known `duration-loop` flake did not appear. `pnpm typecheck` passes.

## Deviations from Plan

### Plan-sanctioned design choice
- A runQa exception ends 'failed' (stage qa), not 'qa_failed'. The plan explicitly allowed this instead of the review's "qa_error artifact" suggestion.

### Other notes
- TDD order: `switches.ts` was written just before the RED test commit but committed with the GREEN commit, so the 3 switches unit tests and 2 behaviour tests (explicit `--job` uncapped; fake-publisher resumes a dry-run job, which was existing behaviour) already passed at RED. The other 8 Task 1 tests failed at RED as required.
- The cap topic hand-back test spies `repo.topics.markNew` instead of reading the topic status. The fresh job made in the same run can reclaim the handed-back topic and mark it used, so reading the status would be order-dependent.
- No existing test needed a `jobId` edit for the cap: the full suite passed after Task 1 (668 passed, 2 skipped).

## Known Stubs
None.

## Threat Flags
None. No new network endpoints, auth paths or schema changes. T-03-16-01..07 are mitigated as planned.

## TDD Gate Compliance
- Task 1: `2fab75e` test(...) RED, then `6bd49f6` fix(...) GREEN
- Task 2: `9daf2bf` test(...) RED (6 failing), then `5088200` fix(...) GREEN

## Commits
- 2fab75e test(03-16): resume cap and run-mode guard (CR-03, WR-12)
- 6bd49f6 fix(03-16): cap automatic resumes and refuse foreign-mode jobs (CR-03, WR-12)
- 9daf2bf test(03-16): post-render throws are terminal and alerted; QA logic version (CR-03, IN-08)
- 5088200 fix(03-16): settle post-render errors in-run; version the QA inputSha (CR-03, IN-08)

## Self-Check: PASSED
