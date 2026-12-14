---
phase: 04-unattended-youtube-publishing
plan: 01
subsystem: publishing / state
tags: [reconcile, upload, migration, PUB-05, WR-14, CR-01, WR-01]
requires: []
provides:
  - migration 0005 (all Phase 4 tables and columns)
  - decideReconcile() pure decision function
  - reconcile-first uploadStage (UploadInterruptedError, UploadNeedsAttentionError)
  - upload_pending job status / run outcome (exit 5)
  - PublishError, PlatformId, FoundUpload, Publisher.findExisting?
  - reconcile config (ELI5_RECONCILE_AUTO_REUPLOAD)
affects: [04-02..04-11 (schema), youtube adapter (must implement findExisting + PublishError), 04-08 upload retry]
tech-stack:
  added: []
  patterns: [pure decision function with injected clock, check-first reconcile before publish gates]
key-files:
  created:
    - apps/pipeline/src/ops/reconcile.ts
    - packages/core/src/schemas/config/ops.ts
    - apps/pipeline/drizzle/0005_phase4_ops.sql
    - apps/pipeline/drizzle/meta/0005_snapshot.json
    - apps/pipeline/test/reconcile.test.ts
  modified:
    - apps/pipeline/src/stages/upload.ts
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/src/db/schema.ts
    - apps/pipeline/src/db/repo.ts
    - apps/pipeline/src/db/abandon.ts
    - apps/pipeline/src/exit-codes.ts
    - apps/pipeline/src/config.ts
    - apps/pipeline/src/adapters/publish/fake.ts
    - packages/core/src/errors.ts
    - packages/core/src/ports/publisher.ts
    - packages/core/src/schemas/job.ts
    - packages/core/src/schemas/config/index.ts
    - config/default.yaml
    - .env.example
    - apps/pipeline/test/upload-resume.test.ts
    - apps/pipeline/test/db.test.ts
    - apps/pipeline/test/abandon.test.ts
    - apps/pipeline/test/publish-gate.test.ts
    - apps/pipeline/test/resume-guard.test.ts
decisions:
  - "reconcile.autoReupload ships false (D-01/D-05 staged rollout); clearly-missing -> needs_attention until the owner enables it in 04-11"
  - "A 'reupload' decision under dry run or the kill switch keeps the row 'interrupted' (job upload_pending, topic burned) instead of writing skipped_dry_run / blocked_kill_switch"
  - "A publisher without findExisting is a failed lookup (fail closed -> needs_attention)"
  - "Plain Errors from publish() are 'unknown' (interrupted); only PublishError('rejected'), ReauthRequiredError and the adapter's 'refusing to upload' pre-flight error are 'failed'"
metrics:
  duration: ~45 min
  completed: 2026-12-14
  tasks: 3
---

# Phase 4 Plan 01: Reconcile-first upload state machine and migration 0005 Summary

When an upload is interrupted, the next run now looks the video up on the platform before doing anything else. If the video is found, the upload is recorded as posted. If it is not yet clearly missing, the job waits as `upload_pending` (exit 5). If it is clearly missing, the pipeline re-uploads at most once, but only while `reconcile.autoReupload` is on, and that switch is off by default. If the lookup fails, or the re-upload cap is reached, the job ends `needs_attention` and the owner gets an alert. Ambiguous publish errors are no longer recorded as `failed` (WR-14). All Phase 4 storage is in one additive drizzle-kit migration, 0005.

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 | Failing reconcile tests (RED) and a fake publisher that can be found or fail | 7f1d5fa |
| 2 | Phase 4 schema, migration 0005, reconcile config, upload_pending outcome | 51638e7 |
| 3 | Reconcile-first uploadStage, upload_pending settlement, WR-14 fix, abandon, exit 5 (GREEN) | b8784ce |

## Migration 0005 on a fresh local DB

Run against `file:<scratchpad>/mig/state.db`, with `ELI5_NO_DOTENV=1`:

```
db migrate -> {"migrated":true}
db status  -> {"pending":[],"runningJobs":[],"safeToMigrate":true}
.tables    -> __drizzle_migrations job_stages job_variations jobs oauth_tokens ops_state pipeline_runs
              slots stock_clips stock_search_cache topic_pairs topics uploads video_log
```

The SQL has 4 CREATE TABLE statements, 5 `ALTER TABLE uploads ADD` statements and 2 `ALTER TABLE jobs ADD` statements. It has no DROP and no `__new_` table rebuild. Turso was not touched; applying it to Turso is gated on the owner in 04-10.

## Verification

- `pnpm typecheck`: passes (all 3 workspace projects).
- reconcile, upload-resume, abandon, resume-guard and publish-gate: 86/86 pass. db and core tests also pass.
- Full `pnpm test`: 2 full runs went at the same time (by mistake), and each showed different 30-300 s timeouts in the render-heavy tests (checkpoint, container, e2e-fake, duration-loop, abandon CLI). Those files pass when run alone (63/63). The one real failure was `real-config` (a new env var missing from `.env.example`), and it is fixed.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Re-upload under dry run or kill switch would have erased the evidence**
- **Found during:** Task 1/3 design.
- **Issue:** If a `reupload` decision fell through to gates (b)/(c), the row would be overwritten with `skipped_dry_run` / `blocked_kill_switch`. The settle step would then hand the topic back, even though the video might be live.
- **Fix:** Under a dry run or the kill switch, a `reupload` decision keeps the row `interrupted` and returns, so the job becomes upload_pending and the topic stays burned. upload-resume tests 4 and 5 cover this.
- **Commit:** b8784ce

**2. [Rule 3 - Blocking] `repo.jobs.create` did not type-check with the new jobs columns**
- **Fix:** `artifactRunId: null` and `artifactName: null` are now set in the JobRow literal (apps/pipeline/src/db/repo.ts).
- **Commit:** b8784ce

**3. [Rule 3 - Blocking] `.env.example` must list every env var**
- **Fix:** Added a documented `ELI5_RECONCILE_AUTO_REUPLOAD=` entry, which the real-config test requires.
- **Commit:** b8784ce

**4. [Rule 1 - Test update] Existing tests asserted the old CR-02 / WR-14 behaviour**
- publish-gate test 7 now uses `PublishError('rejected')` and still expects failed with exit 1. New test 7b checks that a plain Error leads to interrupted, upload_pending and exit 5.
- In resume-guard, a capped 'uploading' job now ends `upload_pending`. When the posted write fails after a publish, the result is `upload_pending` with the remote id kept on the interrupted row, not `needs_attention`.
- `abandonJob`'s refusal text for an 'uploading' row now describes reconcile instead of needs_attention.
- **Commit:** b8784ce

### Recorded design deviation (from the plan)

D-01/D-05 automatic re-upload is fully built and tested (decideReconcile `reupload`, the uploadStage re-publish, upload-resume test 3 and the reconcile unit cases). It ships with `reconcile.autoReupload=false`, which the owner can override with the `ELI5_RECONCILE_AUTO_REUPLOAD` env var. Plan 04-11 decides whether to enable it.

## Notes for later plans

- The YouTube adapter does not implement `findExisting` yet. Until it does, every interrupted real upload ends `needs_attention`, because a missing lookup counts as a failed lookup (fail closed). The adapter also needs to throw `PublishError` so errors are classified.
- An `upload_pending` job is not picked up by `findRunning`. Only `--job <id>` or the 04-08 `upload retry` reconciles it.

## TDD Gate Compliance

- RED: 7f1d5fa `test(04-01)`. Tests failed because decideReconcile, findExisting and upload_pending did not exist.
- GREEN: b8784ce `feat(04-01)`. (51638e7 is the schema/config feat commit between the two.)

## Threat Flags

None. No new network endpoints. The lookup is a port method that runs read-only before the gates. Alerts and lastError carry message strings only and are truncated (T-01-09).

## Self-Check: PASSED

- apps/pipeline/src/ops/reconcile.ts, packages/core/src/schemas/config/ops.ts, apps/pipeline/drizzle/0005_phase4_ops.sql and apps/pipeline/test/reconcile.test.ts all exist.
- Commits 7f1d5fa, 51638e7 and b8784ce are present on the worktree branch.
