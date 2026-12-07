---
phase: 03-visual-differentiation-and-qa-gate
plan: 02
subsystem: qa
tags: [qa-gate, ffmpeg, captions, drizzle, migration, turso, VID-06, VID-03, VID-04, VID-05]
requires: []
provides:
  - "runQa / QaArtifactSchema / classifyQaFailures (apps/pipeline/src/stages/qa.ts)"
  - "captionCoverage (every-word, renderer paging) and onsetDrift in @eli5/core"
  - "activePage, LAST_PAGE_HOLD_MS, RENDER_CAPTION_PAGING, TITLE_CARD_MS shared from @eli5/core"
  - "ffmpeg QA detectors (black, freeze, silence, loudness/true peak, stream probe), frame grabs and contact sheet"
  - "Migration 0003_remarkable_punisher: stock_clips, stock_search_cache, job_variations.style, uploads.thumbnail, qa_failed status"
  - "Repo methods for stock clips, stock search cache, job style, upload thumbnail, qa_failed counting"
  - "Migration guards: findRunningJobsRaw / hasPendingMigrations used by `db migrate` and openDb"
  - "Read-only `pnpm eli5 db status` command"
  - "qa_failed run outcome, exit code 3"
affects: [03-03, 03-04, 03-05, 03-06, 03-07, 03-08, 03-09, 03-10]
tech-stack:
  added: []
  patterns:
    - "Pure QA math in core, ffmpeg I/O in the pipeline"
    - "QA failure classes: pass / audio (re-mix) / video (re-render + re-mix) / block"
    - "One free retry, written to separate files (video.voice.r2.mp4, video.r2.mp4)"
    - "Fail-closed migration guard naming running job ids"
key-files:
  created:
    - packages/core/src/qa/coverage.ts
    - packages/core/src/qa/drift.ts
    - packages/core/test/qa-coverage.test.ts
    - packages/core/test/qa-drift.test.ts
    - apps/pipeline/src/stages/qa.ts
    - apps/pipeline/src/db/preflight.ts
    - apps/pipeline/drizzle/0003_remarkable_punisher.sql
    - apps/pipeline/drizzle/meta/0003_snapshot.json
    - apps/pipeline/test/qa-detect.test.ts
    - apps/pipeline/test/qa-stage.test.ts
  modified:
    - packages/core/src/captions/pages.ts
    - packages/core/src/schemas/config/index.ts
    - packages/core/src/schemas/job.ts
    - packages/core/src/index.ts
    - apps/video/src/captions/CaptionPage.tsx
    - apps/video/src/TitleCard.tsx
    - apps/pipeline/src/audio/ffmpeg.ts
    - apps/pipeline/src/stages/mix.ts
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/src/exit-codes.ts
    - apps/pipeline/src/db/schema.ts
    - apps/pipeline/src/db/repo.ts
    - apps/pipeline/src/db/client.ts
    - apps/pipeline/src/cli.ts
    - apps/pipeline/drizzle/meta/_journal.json
    - apps/pipeline/test/db.test.ts
    - apps/pipeline/test/e2e-fake.test.ts
    - config/default.yaml
decisions:
  - "Task 5: owner said go on 2026-12-07; 0003 applied to live Turso with {\"migrated\":true}"
  - "Added a read-only `pnpm eli5 db status` because `db migrate` is not a read-only preflight"
  - "onsetDrift anchors on clause-start captions (after .?!,;:), falling back to all words when fewer than 2 anchors"
  - "Assumption for 03-10: a QA-blocked job hands its topic back with markNew; after qa.maxQaFailuresPerTopic (2) qa_failed jobs the topic is parked (rejected, 'qa_parked')"
  - "qa_failed exits with code 3"
metrics:
  duration: "multi-session (Tasks 1-4 earlier; Task 5 + summary 2026-12-07)"
  completed: 2026-12-07
  tasks: 5
  files: 28
---

# Phase 3 Plan 02: QA gate before upload, migration 0003 and live apply Summary

Every run now goes through a QA stage between mix and upload. It checks resolution/codec, duration 62-88 s, loudness -14 ±0.5 LUFS, true peak <= -1.5 dBTP, stereo AAC, black frames, frozen frames, dead air, caption-audio onset drift and every-word caption coverage (the coverage check uses the renderer's own paging rule). A failure with a free fix gets one retry: audio failures re-mix, video/caption failures re-render and then re-mix. Duration and dead-air failures block immediately. A video that still fails is never uploaded. The job ends as qa_failed (exit 3), its artifacts are kept, frame grabs and a contact sheet go to `<jobDir>/qa/`, and an error alert lists the failed checks. One generated drizzle migration (0003) adds every Phase 3 table and column. Every migration path refuses to run while a job is running, and 0003 is now applied to live Turso.

## What was built

**Task 1 (90861cb): shared caption paging rule, pure QA math, QA config**
- `activePage`, `LAST_PAGE_HOLD_MS` and `RENDER_CAPTION_PAGING` now live in `@eli5/core/captions/pages.ts`, and `CaptionPage.tsx` imports them. QA and the renderer therefore use one visibility rule.
- `captionCoverage` reports every script word that never appears on screen. `onsetDrift` reports median, p90 and trend between audio onsets and caption starts.
- `qa` config block (thresholds, `maxQaFailuresPerTopic: 2`) in the schema and `config/default.yaml`.

**Task 2 (6a530b6): ffmpeg detectors, frame grabs, contact sheet**
- Probe streams, blackdetect, freezedetect, silencedetect, loudness/true peak, and onset extraction. Frame grabs at failure timestamps plus a contact-sheet PNG.

**Task 3 (55b63e8): schema, migration 0003, repo methods, guards**
- `0003_remarkable_punisher.sql`: `stock_clips`, `stock_search_cache`, `job_variations.style`, `uploads.thumbnail`. The `qa_failed` status is added to the job schema.
- Repo methods for those tables and columns, plus qa_failed counting per topic.
- `preflight.ts` (`findRunningJobsRaw`, `hasPendingMigrations`/`pendingMigrations`, `MigrationBlockedError`). It guards both `db migrate` and `openDb`, which fail closed and name the running job ids.

**Task 3b (5bbc273): read-only `pnpm eli5 db status`**
- Prints `{pending, runningJobs, safeToMigrate}` without changing anything. Added so Task 5 had a safe preflight.

**Task 4 (7b4c6fa): QA stage in the orchestrator**
- `runQa(` runs between mix and `uploadStage`. `classifyQaFailures` sends each failure down the retry path or the block path. A blocked job hands its topic back (markNew). After 2 qa_failed jobs the topic is parked as rejected/`qa_parked` and an error alert says so. QA retries never make a paid call.

**Task 5 (checkpoint, no code): live migration on Turso, owner gated**
- Decision: the owner replied **"go"** on 2026-12-07.
- Preflight `pnpm eli5 db status` → `{"pending":["0003_remarkable_punisher"],"runningJobs":[],"safeToMigrate":true}`
- `pnpm eli5 db migrate` (no `--force`) → `{"migrated":true}`, exit 0
- Post-check `pnpm eli5 db status` → `{"pending":[],"runningJobs":[],"safeToMigrate":true}`
- Result signal: `{"migrated":true}`. The blocking gate for wave 2+ is cleared.

## Verification

- Post-merge gate on main (orchestrator): typecheck clean; vitest 416 passed / 2 skipped.
- Re-checked in this continuation: the targeted QA/DB suites (qa-coverage, qa-drift, qa-detect, qa-stage, db) gave 5 files and 39 tests passed.
- Must-have greps on main:
  - `runQa(` in run.ts.
  - `activePage` imported by CaptionPage.tsx.
  - `findRunningJobsRaw` in client.ts.
  - Exports `captionCoverage`, `onsetDrift`, `runQa`, `QaArtifactSchema` and `classifyQaFailures` are present.
  - 0003 contains `stock_clips`.
  - `qa_failed: 3` in exit-codes.ts.
  - `qa_parked` park path in run.ts.

## Deviations from Plan

1. **[Rule 1 - Bug] onsetDrift anchoring.** The research formula could not detect a 1.06 tempo error, so onsets are now matched only to clause-start captions (after `.?!,;:`). When there are fewer than 2 anchors it falls back to all words. Calibration on the Phase 2 video: median 37 ms, p90 83 ms, trend -17 ms. With a 1.06 tempo error the median is about 420 ms and the trend about -240 ms.
2. **[Rule 1 - Bug] Coverage fixture.** It uses `script.t3.rev1.lint1.json` (the approved 211-word script), not `script.t3.rev1.json` (220 words).
3. **[Calibration] No tail freeze in the Phase 2 video.** Its background is an animated gradient, so the calibration test asserts there is no freeze before the last caption ends. The test is skipped unless `runs/` or `ELI5_QA_CALIBRATION_JOB_DIR` is present.
4. **[Rule 3 - Blocking] Moved to core.** `TITLE_CARD_MS` and `RENDER_CAPTION_PAGING` now live in core. `apps/video/src/TitleCard.tsx` re-exports `TITLE_CARD_MS`.
5. **[Rule 3 - Blocking] qa_failed outcome.** `qa_failed` was added to `RunOutcomeSchema` and to `EXIT_CODES` (`qa_failed: 3`) in the Task 3 commit.
6. **[Rule 3 - Blocking] Retry output files.** Retry attempts write their own files (`video.voice.r2.mp4`, `video.r2.mp4`) through optional `outFile` inputs. The mix `inputSha` is unchanged.
7. **[Rule 3 - Blocking] Stage-mocked tests.** publish-gate, duration-loop and topic-loop stub `runQa` with a pass.
8. **[Rule 2 - Missing critical] Read-only `pnpm eli5 db status`.** The plan suggested `db migrate` as the preflight, but that command is not read-only.
9. **Dead-air rule.** Silence that runs to EOF counts as tail and is excluded. Lead silence is measured with the drift settings (-35 dB, 0.25 s).
10. **Minor.** The `measureLoudness` regexes changed from `.exec()` to `.match()`. Behaviour is unchanged.

## Assumptions for owner confirmation (03-10)

- A QA-blocked job hands its topic back with `repo.topics.markNew`.
- After `qa.maxQaFailuresPerTopic` (2) qa_failed jobs, the topic is parked as rejected with reason `qa_parked`.

## Observations

- The Phase 2 live mix measured -14.7 LUFS, which is outside the -14 ±0.5 band. A similar real run would take the free re-mix retry (limiter -0.5 dB).

## Requirements status

- VID-06: the gate is implemented and wired. It stays Pending in REQUIREMENTS.md until 03-10's live verification and owner confirmation.
- VID-03 / VID-04 / VID-05: only the persistence landed here. The features come in 03-05/03-07/03-08/03-09, so these stay Pending.

## TDD Gate Compliance

Tasks were committed as single `feat` commits containing tests plus implementation. There are no separate RED `test(...)` commits. The tests cover the behavior bullets and pass.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model. `db status` is read-only and never prints the Turso URL or token.

## Self-Check: PASSED

- FOUND: packages/core/src/qa/coverage.ts, packages/core/src/qa/drift.ts, apps/pipeline/src/stages/qa.ts, apps/pipeline/src/db/preflight.ts, apps/pipeline/drizzle/0003_remarkable_punisher.sql
- FOUND commits: 90861cb, 6a530b6, 55b63e8, 5bbc273, 7b4c6fa
