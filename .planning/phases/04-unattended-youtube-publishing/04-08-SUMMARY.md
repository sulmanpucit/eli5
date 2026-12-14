---
phase: 04-unattended-youtube-publishing
plan: 08
subsystem: publishing / ops
tags: [OPS-05, PUB-05, D-16, upload-retry, pending-uploads, github-actions]
requires: ["04-01 (reconcile-first uploadStage)", "04-04 (artifact-aware retire)", "04-05 (runSlot, lease)", "04-06 (publish.yml, run-eli5.sh --in)", "04-07 (video_log with videoSha256)"]
provides:
  - "stages/publish-upload.ts: publishUpload, settleUpload, JOB_STATUS_FOR_UPLOAD, UploadRetryRefusedError, collectPendingUploads, RETRYABLE_JOB_STATUSES"
  - "uploadStage option videoAvailable (false -> needs_attention 'rendered video artifact missing'); D-05 cap on 'failed' rows"
  - "repo.jobs.listPendingUploads / listStalePending, repo.slots.findByJob"
  - "CLI: upload pending [--job] [--json], upload retry --job --video [--cover], publish --pending-dir"
  - "PlanReport.pending, SlotRunSummary.pending (PendingResult[]), runSlot option pendingDir"
  - ".github/workflows/retry-upload.yml; publish.yml pending download step"
affects: ["04-09 heartbeat (pending outcomes in pipeline_runs)", "04-11 live run (first real retry)"]
tech-stack:
  added: []
  patterns: ["sha-verified artifact before any API call", "settlement shared between run and retry", "finish pending work under the lease before new work, then re-decide"]
key-files:
  created:
    - apps/pipeline/src/stages/publish-upload.ts
    - apps/pipeline/test/upload-retry.test.ts
    - apps/pipeline/test/helpers/pending.ts
    - .github/workflows/retry-upload.yml
  modified:
    - apps/pipeline/src/stages/upload.ts
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/src/db/repo.ts
    - apps/pipeline/src/ops/publish-run.ts
    - apps/pipeline/src/cli.ts
    - apps/pipeline/test/publish-run.test.ts
    - apps/pipeline/test/workflows.test.ts
    - .github/workflows/publish.yml
    - docs/SETUP.md
decisions:
  - "upload_pending jobs are listed as pending with or without an artifactRunId (they can still be reconciled: found -> posted); 'failed' jobs need artifactRunId because only a re-upload helps them"
  - "A retry whose upload row has not been attempted (none/pending/failed) is a no-op under the dry run or kill switch (via 'blocked', job and topic untouched) instead of uploadStage writing skipped/blocked and handing the burned topic back"
  - "A 'failed' (definitively rejected) row is re-sent without a lookup and without needing reconcile.autoReupload (nothing can be live), capped at 1 + maxAutoReuploads attempts"
  - "runSlot decides once, finishes the pending uploads, then decides again: a freshly uploaded pending video that filled the slot makes the slot 'already_filled' (no render), and a resolved job unblocks a 'pending_upload' catch-up"
  - "A pending video only fills the current slot when its file is present and the slot is runnable; its own earlier slot (still 'running') is set 'failed' with 'published later in slot ...', so no catch-up runs against a published job"
  - "planRun runs for pending uploads (reason pending_uploads) unless the kill switch is on"
  - "retry-upload copies the whole pending/ dir to /app/pending (docker cp needs the destination's parent to exist)"
metrics:
  duration: ~35 min
  completed: 2026-12-14
  tasks: 3
  files: 13
---

# Phase 4 Plan 08: Upload retry from the kept video Summary

A failed or interrupted upload is now finished from the 14-day artifact and the DB, never by rendering it again. `pnpm eli5 upload retry --job <id> --video <mp4>` publishes a rendered video with the title, description and tags from `video_log`. Before any API call it checks the file's sha256 against the one logged before the first upload. It then goes through the same reconcile-first `uploadStage` as a normal run, and settles the job with the same shared code. The owner can do the same from GitHub with one dispatch of `retry-upload.yml`. Every scheduled publish run first finishes the pending uploads from the last 48 h, once each, before it renders anything new.

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 | publishUpload, shared settleUpload, `upload retry` / `upload pending`, artifact-missing and failed-cap rules | cfcf7e4 |
| 2 | Pending pass in runSlot, PlanReport.pending, `publish --pending-dir` | 4c83e55 |
| 3 | retry-upload.yml, pending artifact download in publish.yml, workflow tests, SETUP.md | f47eb2d |

## What was built

- **publishUpload** (`stages/publish-upload.ts`) runs these steps in order:
  - Refuses with `UploadRetryRefusedError` when: the job is not `upload_pending`/`failed`/`needs_attention`, there is no `video_log` row (or it has no title), or the file's sha256 differs from `videoSha256`. A refusal changes nothing.
  - Reads the metadata from video_log.
  - Leaves the job untouched (via `blocked`) when the dry run or kill switch is on and the row has not been attempted yet.
  - Otherwise sets the job to `running`, calls `uploadStage(..., { videoAvailable: videoPath !== null })` and settles with `settleUpload`.
  - If an error is not an upload outcome, the job's previous status is restored and the error is rethrown.
  - Returns `{ outcome, jobId, via: found|uploaded|deferred|blocked|failed, upload }`.
- **settleUpload** replaces the inline settlement in run.ts. `JOB_STATUS_FOR_UPLOAD` moved here as well. The behaviour is unchanged, and every existing run test passes untouched.
- **uploadStage:**
  - `videoAvailable: false`: any path that would call publish (a reupload decision, no row, a pending row or a failed row) marks the row `interrupted` with "rendered video artifact missing", sends an alert, and throws `UploadNeedsAttentionError`. A found video is still recorded as posted.
  - A `failed` row at `attempts >= 1 + maxAutoReuploads` ends needs_attention with an alert (D-05).
- **Repo:**
  - `jobs.listPendingUploads(sinceIso, maxAttempts)`: one parameterised join of jobs, video_log and the youtube upload row.
  - `jobs.listStalePending(beforeIso)`.
  - `slots.findByJob(jobId)`.
- **collectPendingUploads:** moves `upload_pending` jobs older than `reconcile.lookbackHours` to `needs_attention`, with one alert each, then lists the pending jobs. It is used by `slot plan`, `publish` and `upload pending`.
- **runSlot:** the order is lease, decide, finish pending, decide again, then the normal slot logic.
  - For each pending job, it uses `<pendingDir>/<jobId>/video.mp4` (and `cover.jpg`) when present, otherwise null.
  - The first freshly uploaded video fills a runnable slot, using that slot's `publishAt`.
  - A found video updates its original slot to published or scheduled.
  - An error is logged and alerted, and the loop continues.
  - `SlotRunSummary.pending` reports each result.
- **CLI:**
  - `upload pending [--job <id>] [--json]` needs no adapters. With `--job` it prints that job's record whatever its status.
  - `upload retry` validates the id and the `--video` file before loading config (otherwise exit 64). It runs under the pipeline lease and exits with `EXIT_CODES[outcome]`. A refusal exits 1.
  - `publish --pending-dir <dir>` takes a repo-relative or absolute path and is ignored when the dir is missing.
- **Workflows:**
  - `retry-upload.yml` runs these steps in order:
    1. Validate (the regex check, with the input passed via env).
    2. Checkout and Node setup.
    3. Locate: `upload pending --job` (run id must be numeric, name must be `video-$JOB_ID`).
    4. `gh run download`, failing clearly when the artifact has expired.
    5. Image build.
    6. `run-eli5.sh eli5-retry --in pending:/app/pending -- upload retry ...`.
    7. Result written to the step summary.
  - The retry workflow has `permissions: contents read, actions read` and uses the `pipeline` concurrency group with `queue: max`.
  - `publish.yml`:
    - The plan job outputs `pending` (from `jq -c`).
    - A `Download pending videos` step validates each job id and run id, downloads with `GH_TOKEN`, and only warns when an artifact is missing.
    - Publish passes `--in pending:/app/pending --pending-dir /app/pending`.

## Verification

- `pnpm typecheck`: clean on all 3 workspace projects.
- 11 targeted files, 197/197 passing: upload-retry (14), publish-run (19, 6 new), upload-resume, reconcile, resume-guard, workflows (23, 7 new), publish-gate, video-log, real-config, slots, lock.
- `ELI5_NO_DOTENV=1 tsx apps/pipeline/src/cli.ts upload retry --job bad --video x` exits 64.
- `actionlint -ignore 'unexpected key "queue"' .github/workflows/*.yml` exits 0.
- Acceptance greps all match:
  - `export async function publishUpload` and `sha256File(`.
  - `settleUpload(` in run.ts, and 0 occurrences of `const JOB_STATUS_FOR_UPLOAD` there.
  - `artifact missing` in upload.ts.
  - `upload retry` and `upload pending` in cli.ts.
  - `listPendingUploads` in publish-run.ts.
  - `pending-dir` in cli.ts.
  - `group: pipeline` in retry-upload.yml.
  - `gh run download` in both workflows.
  - `retry-upload.yml` in SETUP.md.
- The full suite was not run (the orchestrator runs it after merge). No workflow was triggered, nothing was pushed, and no paid or Telegram calls were made.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A retry under the dry run or kill switch would have lost the rendered video**
- **Found during:** Task 1.
- **Issue:** For a row with no attempt (none, pending or failed), uploadStage writes `skipped_dry_run` or `blocked_kill_switch`. The settlement would then hand the burned topic back and mark the job dry_run_complete or blocked, so the job would never be listed as pending again.
- **Fix:** publishUpload returns via `blocked` without changing anything. Interrupted rows still get the read-only reconcile, which keeps them interrupted under both switches (04-01 behaviour).
- **Commit:** cfcf7e4

**2. [Rule 1 - Bug] docker cp into a non-existent parent**
- **Found during:** Task 3.
- **Issue:** The plan's `--in "pending/$JOB_ID:/app/pending/$JOB_ID"` fails, because `/app/pending` does not exist in the image and docker cp needs the destination's parent.
- **Fix:** The whole `pending/` dir is copied to `/app/pending`. It holds only this job.
- **Commit:** f47eb2d

**3. [Rule 2 - Correctness] The original slot of a pending video that fills a later slot**
- **Issue:** That slot stays `running` with a job that is now published. planSlot only skips a catch-up while the job is `upload_pending`, so a catch-up could render a second video for it.
- **Fix:** That slot is set to `failed` with "published later in slot ...".
- **Commit:** 4c83e55

**4. [Rule 2 - Correctness] Re-decide after the pending pass**
- **Issue:** Without a second decision, a catch-up that skipped as `pending_upload` would stay skipped even after the pass settled its job, and a slot that a pending video had just filled would render a second video.
- **Fix:** runSlot calls decide again whenever pending jobs existed.
- **Commit:** 4c83e55

**5. [Rule 2 - Robustness] The job is restored on an unexpected error**
- **Issue:** If publishUpload threw a non-upload error after setting the job `running`, the job would be left `running`.
- **Fix:** It now resets the job to its previous status before rethrowing.
- **Commit:** cfcf7e4

### Design notes
- Pending listing: the plan's bullet could be read as requiring `artifactRunId` for upload_pending jobs too. Only `failed` jobs need it here, because an upload_pending job without an artifact can still be found on YouTube. Without a file, a needed re-upload ends needs_attention "artifact missing", as specified. In publish.yml, entries with no run id are skipped with a warning.
- `planRun` does not force a run for pending uploads while the kill switch is on, since nothing could be sent.
- A shared test helper, `test/helpers/pending.ts` (`seedPending`), seeds a rendered job from another machine for both test files.

## TDD Gate Compliance

Tasks 1 and 2 are `tdd="true"`. Each was committed as one `feat` commit together with its tests, with no separate RED commit. The new tests exercise behaviour that does not exist at the base: publishUpload, listPendingUploads, the pending pass and PlanReport.pending.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model:
- T-04-08-01: sha256 is checked before any call.
- T-04-08-02: the input and DB values reach shell steps only through env and are validated by regex. The CLI validates again.
- T-04-08-03: the same uploadStage is used, under the lease, in a shared concurrency group.
- T-04-08-04: covered by the slot fill and original-slot rules.
- T-04-08-05: `github.token` with `actions: read` only.

## Self-Check: PASSED

- FOUND: apps/pipeline/src/stages/publish-upload.ts, apps/pipeline/test/upload-retry.test.ts, apps/pipeline/test/helpers/pending.ts, .github/workflows/retry-upload.yml
- FOUND: commits cfcf7e4, 4c83e55, f47eb2d
