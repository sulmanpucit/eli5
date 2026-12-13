---
phase: 03-visual-differentiation-and-qa-gate
plan: 17
subsystem: db
tags: [gap-closure, WR-13, VID-06, migration-guard, owner-cli]
requires:
  - "03-14: needs_attention job status, interrupted upload status, migration 0004 (pending on the live DB)"
  - "03-15: needs_attention jobs that the owner clears after checking the channel"
provides:
  - "abandonJob(target, jobId) + AbandonRefusedError (apps/pipeline/src/db/abandon.ts): raw-SQL, migration-independent"
  - "`pnpm eli5 job abandon <id>` CLI command"
  - "MigrationBlockedError message names `pnpm eli5 job abandon <id>`"
  - "preflight.ts exports withClient and isNoSuchTable"
affects: [03-16, 03-18]
tech-stack:
  added: []
  patterns:
    - "Owner recovery commands use a raw libSQL client and pre-migration columns only, so they work while the migration guard blocks openDb"
    - "Compare-and-set in one libSQL write batch; dependent row update guarded by EXISTS on the first update's result"
key-files:
  created:
    - apps/pipeline/src/db/abandon.ts
    - apps/pipeline/test/abandon.test.ts
  modified:
    - apps/pipeline/src/db/preflight.ts
    - apps/pipeline/src/cli.ts
decisions:
  - "job abandon never opens drizzle or the migrator and touches only pre-0004 columns, so a pending migration plus a stranded job is unblocked without db migrate --force (WR-13)"
  - "Refuses 'uploading' (outcome unknown) and 'posted' YouTube uploads, terminal and unknown jobs; topic handed back only while still in_progress for that job"
  - "The job UPDATE also re-checks (NOT EXISTS) that no uploading/posted YouTube upload appeared since the read, and the topic UPDATE runs only if the job UPDATE applied in the same transaction"
  - "No bulk sweep command: 03-16 retires legacy stranded jobs after 0004; before that, abandon one by one (03-18)"
metrics:
  duration: "15 min"
  completed: 2026-12-13
  tasks: 2
  files: 4
---

# Phase 03 Plan 17: `pnpm eli5 job abandon <id>` unblocks the migration guard (WR-13) Summary

The owner can now clear a stranded job with `pnpm eli5 job abandon <id>`. This covers a running or rendered job, and a needs_attention job once the channel has been checked. The command works on a DB whose migrations are still pending. It sets the job to `failed` with error `abandoned (by owner)`, and hands the topic back (`new`) only if the topic is still `in_progress` for that job. That lifts the deadlock where the migration guard blocked every DB path, including the run that was supposed to resume or retire the stranded job.

## What was built

- **`apps/pipeline/src/db/abandon.ts`** has `abandonJob(target, jobId)` and `AbandonRefusedError`. It uses preflight's `withClient` (raw libSQL client) and never calls `openDb` or the migrator. It refuses when:
  - no job has that id ("no job with id ...");
  - the job is already terminal ("is already <status>; nothing to abandon");
  - the YouTube upload is `uploading` (the message explains the publish outcome is unknown, says to check the channel and wait for the next run's needs_attention, and when `--force` is safe);
  - the YouTube upload is `posted` ("already published on YouTube").

  When none of those apply, it does the write in one `client.batch(..., 'write')`, using `?` parameters only.
- **`preflight.ts`**: `withClient` and `isNoSuchTable` are now exported. The MigrationBlockedError message has gained "; abandon a stranded job with `pnpm eli5 job abandon <id>`". The existing guidance text is unchanged byte for byte.
- **`cli.ts`**: `job abandon <id>` is handled right after config load and before any container or DB open.
  - Exit codes: 0 with a JSON line `{abandoned:true, jobId, previousStatus, topicId, topicHandedBack}`, 1 with `eli5: <reason>` when refused, and 64 when no id is given.
  - USAGE documents the command. The `db migrate` usage text now points to it.

## Verification

- `apps/pipeline/test/abandon.test.ts` has 16 tests:
  - topic hand-back rules (own topic, another job's topic, a used needs_attention topic);
  - refusals for uploading, posted, terminal (published/qa_failed/failed), an unknown id and an injection-shaped id;
  - the WR-13 unblock: on a 0003-era DB, openDb is blocked, abandon succeeds, findRunningJobsRaw returns [], and openDb then applies 0004;
  - the extended error message;
  - CLI spawns: exit 0 with the JSON line, exit 1 for "no job", exit 64 with no id, and `db status` showing safeToMigrate true afterwards with migrations still pending.
- `db.test.ts` guard tests still pass.
- Full suite: 59 files passed, 2 skipped (656 tests passed, 2 skipped). No flaky failures this run.
- `pnpm typecheck` clean.
- Acceptance greps: `export async function abandonJob` matches; `openDb|migrator` count in abandon.ts is 0; `'write'` matches; preflight has both "job abandon" and "finish or abandon these jobs, then run"; cli.ts matches `command === 'job' && sub === 'abandon'`, `abandonJob(config.db` and `job abandon <id>`.
- No live Turso DB was touched. Only tmp `file:` DBs were used, and CLI spawns ran with `ELI5_NO_DOTENV=1`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Closed two race windows in the compare-and-set (T-03-17-02/03)**
- **Found during:** Task 1
- **Issue:** The plan's batch could hand a topic back even when the job UPDATE affected 0 rows, because the topic UPDATE did not depend on it. Separately, a pipeline run could move the upload to `uploading` between the read check and the write.
- **Fix:** The job UPDATE adds `AND NOT EXISTS (uploads youtube in ('uploading','posted'))`. The topic UPDATE adds `AND EXISTS (job now failed with this error and this updatedAt)`, so it only applies when the job write applied in the same transaction.
- **Files modified:** apps/pipeline/src/db/abandon.ts
- **Commit:** c890d77

**2. [Rule 2] Exported `isNoSuchTable` from preflight.ts as well as `withClient`**, so that abandon treats a missing table as "no row" in the same way preflight does.

## TDD Gate Compliance

RED `31fe480` (test) came before GREEN `c890d77` (feat). The module was missing at RED, so the suite failed to load.

## Commits

- 31fe480 test(03-17): job abandon refusals and migration unblock (WR-13)
- c890d77 feat(03-17): abandonJob raw-SQL abandon that works with pending migrations (WR-13)
- a217b92 feat(03-17): pnpm eli5 job abandon <id> (WR-13)

## Known Stubs

None.

## Self-Check: PASSED

- FOUND: apps/pipeline/src/db/abandon.ts, apps/pipeline/test/abandon.test.ts
- FOUND commits: 31fe480, c890d77, a217b92
