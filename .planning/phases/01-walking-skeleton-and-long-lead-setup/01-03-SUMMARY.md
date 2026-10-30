---
phase: 01-walking-skeleton-and-long-lead-setup
plan: 03
subsystem: state-resume-publish-gate
tags: [libsql, drizzle, migrations, seeds, checkpoint, resume, dry-run, kill-switch, publisher]
requires: ["01-02"]
provides:
  - "drizzle schema topics/jobs/job_stages/uploads/oauth_tokens + committed migration apps/pipeline/drizzle/0000_goofy_vapor.sql"
  - "openDb({url, authToken}) that always runs the drizzle migrator; `pnpm eli5 db migrate`"
  - "createRepo(db) -> Repo {topics, jobs, stages, uploads, tokens}"
  - "seeds/seeds.json (100 seeds, 25 per category) + seed-file TopicSource (default topics.provider)"
  - "runStage<T>(ctx, stage, schema, fn, {isValid?}) + sha256File + writeJsonAtomic (orchestrator/checkpoint.ts)"
  - "runPipeline(deps, {topicOverride, jobId, dryRun, crashAfter, beforeUpload}) with resume; JobNotFoundError, SimulatedCrash"
  - "isDryRun / isKillSwitchOn (orchestrator/switches.ts)"
  - "uploadStage + UploadFailedError (stages/upload.ts); buildBasicMetadata (stages/metadata.ts)"
  - "PublisherYoutubeConfigSchema (fake only; Plan 05 adds 'youtube'); createPublishers -> {youtube}"
  - "EXIT_CODES moved to apps/pipeline/src/exit-codes.ts"
affects: [01-04, 01-05, 01-06, 01-07]
tech-stack:
  added: []
  patterns:
    - "Stage artifact <jobDir>/<stage>.json + job_stages row (done + sha256) is the checkpoint; media files re-checked through isValid"
    - "uploads row is the publish state machine (not a checkpoint): uploading before the call, posted + remoteId right after"
    - "Kill switch read from process.env at call time, twice per upload, fail closed"
    - "makeTestDeps(): container on a tmp file: DB and tmp runsDir, so tests never touch .data/ or runs/"
key-files:
  created:
    - apps/pipeline/drizzle.config.ts
    - apps/pipeline/drizzle/0000_goofy_vapor.sql
    - apps/pipeline/drizzle/meta/_journal.json
    - apps/pipeline/drizzle/meta/0000_snapshot.json
    - apps/pipeline/src/db/schema.ts
    - apps/pipeline/src/db/client.ts
    - apps/pipeline/src/db/repo.ts
    - apps/pipeline/src/adapters/topics/seed-file.ts
    - apps/pipeline/src/adapters/publish/index.ts
    - apps/pipeline/src/adapters/publish/fake.ts
    - apps/pipeline/src/orchestrator/checkpoint.ts
    - apps/pipeline/src/orchestrator/switches.ts
    - apps/pipeline/src/stages/upload.ts
    - apps/pipeline/src/stages/metadata.ts
    - apps/pipeline/src/exit-codes.ts
    - packages/core/src/schemas/topic.ts
    - packages/core/src/schemas/config/publisher.ts
    - seeds/seeds.json
    - apps/pipeline/test/helpers/deps.ts
    - apps/pipeline/test/db.test.ts
    - apps/pipeline/test/seeds.test.ts
    - apps/pipeline/test/checkpoint.test.ts
    - apps/pipeline/test/publish-gate.test.ts
  modified:
    - packages/core/src/index.ts
    - packages/core/src/schemas/config/index.ts
    - packages/core/src/schemas/config/topics.ts
    - apps/pipeline/src/adapters/deps.ts
    - apps/pipeline/src/adapters/topics/index.ts
    - apps/pipeline/src/container.ts
    - apps/pipeline/src/config.ts
    - apps/pipeline/src/cli.ts
    - apps/pipeline/src/orchestrator/run.ts
    - config/default.yaml
    - apps/pipeline/test/container.test.ts
    - apps/pipeline/test/e2e-fake.test.ts
decisions:
  - "Seeds are interleaved by category in file order (sci-001, tech-001, life-001, hist-001, sci-002, ...) so consecutive runs rotate subjects"
  - "factcheck.t1 stores only the verifier's claims; the pass verdict is recomputed in code on every load, so a cached artifact cannot carry a verdict (D-09)"
  - "The kill switch is read from process.env at call time (not the AdapterDeps env snapshot), so flipping it mid-run blocks the upload"
  - "A stage error other than an upload failure leaves the job 'running' so the next run resumes it. Upload failures mark the job 'failed' (outcome failed, exit 1); `--job <id>` retries the upload"
  - "A job blocked by the kill switch is terminal (status blocked_kill_switch) and its topic is already 'used' (marked after render)"
  - "upsertCliTopic reuses the stored id when a --topic question already exists (the question column is unique)"
  - "ELI5_DRY_RUN accepts '1'/'true'/'0'/'false'; any other value fails config validation (ConfigError) instead of publishing"
metrics:
  duration: ~16 min
  completed: 2026-10-30
  tasks: 3
  files: 35
---

# Phase 1 Plan 03: libSQL state, resume and publish gate Summary

Runs now keep their state in libSQL. Each run takes the next unused seed from a committed list of 100 ELI5 questions, stores every stage's output as a sha256-checked artifact so a killed run resumes without calling the LLM or TTS again, and ends at a publish gate. The gate writes 'uploading' before the (fake) YouTube publisher is called and 'posted' right after. Dry-run and a fail-closed kill switch can each stop publishing with one flip.

## Tasks

| # | Task | Commit(s) |
|---|------|-----------|
| 1 | libSQL schema + committed migration, `db migrate`, seeds.json, seed-file TopicSource, async DB-backed container | c9ec28a |
| 2 | runStage checkpoints, resume (`--job`, latest running job) | 9e2fb23 (test, RED), 14d434d (feat, GREEN) |
| 3 | Publish gate: fake publisher, dry-run, kill switch, upload state machine | 7f9cb16 (test, RED), e4e6e85 (feat, GREEN) |

## Verification

- `pnpm vitest run`: 9 files, 69 tests passed (core, db, seeds, checkpoint, publish-gate, container, render, e2e).
- `pnpm typecheck`: clean across core, video and pipeline.
- `DATABASE_URL=file:<tmp>/state.db pnpm eli5 db migrate` prints `{"migrated":true}` twice in a row (idempotent). The DB holds `__drizzle_migrations, job_stages, jobs, oauth_tokens, topics, uploads`.
- CLI smoke runs, each on its own tmp DB: `ELI5_DRY_RUN=1` gives `dry_run_complete`, `ELI5_KILL_SWITCH=1` gives `blocked_kill_switch` and the default gives `published` (fake id `fake_<jobId>`), all exiting 0. `--dry-run` gives `dry_run_complete`, and `--job nope` exits 1 with `JobNotFoundError`.
- The startup log includes `providers.publisher.youtube`, `dryRun` and `killSwitch`.
- Acceptance greps: `create table if not exists` in client.ts = 0; `rename` in checkpoint.ts = 3; `sha256` = 8; `'(topic|script|factcheck).t1'` in run.ts = 6; `crashAfter` in cli.ts = 0; `isKillSwitchOn(` in upload.ts = 2; seeds count = 100.
- No `.data/` or `runs/` directory was created in the repo by tests or smoke runs.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] EXIT_CODES moved out of cli.ts**
- **Found during:** Task 3 (publish-gate test 7 must assert exit code 1)
- **Issue:** cli.ts runs `main()` when imported, so tests cannot import the exit-code table from it.
- **Fix:** New `apps/pipeline/src/exit-codes.ts`, imported by cli.ts and the test. Values unchanged.
- **Commit:** e4e6e85

**2. [Rule 2 - Missing functionality] Extra repo and checkpoint helpers**
- **Found during:** Tasks 1-2
- **Issue:** The interface block had no way to attach the topic to a job created before the topic was picked, and no way for runStage to verify media files referenced by an artifact.
- **Fix:** Added `repo.jobs.setTopic`, `repo.topics.get`, and an optional `{ isValid }` argument to runStage. tts checks that the audio file exists, props checks the staged public audio, and render checks that the mp4 exists and its sha256 matches.
- **Commits:** c9ec28a, 14d434d

**3. [Rule 1 - Bug] `--topic` with an already-stored question would violate the unique question column**
- **Fix:** upsertCliTopic returns the existing row's id when the question already exists (covered in db.test.ts).
- **Commit:** c9ec28a

**4. publish-gate.test.ts mocks renderVideo**
- The gate tests check state and switches, not pixels, so `vi.mock('../src/stages/render.js')` writes a placeholder mp4. Rendering is still covered by render.test.ts, container.test.ts, checkpoint.test.ts (resume test) and e2e-fake.test.ts. This keeps the suite at about 1 minute instead of adding 7 more renders.

## Known Stubs

- The publisher is the fake (by design). Plan 05 adds the 'youtube' variant to `packages/core/src/schemas/config/publisher.ts` and reads `publisher.youtube.privacy` (already mapped from `ELI5_YOUTUBE_PRIVACY`).
- `buildBasicMetadata` is crude Phase 1 metadata, refined by CONT-05 in Phase 2. `channelName` is accepted but unused.
- `pipeline.maxTopicsPerRun` / `maxRevisions` exist in config but are unused until Plan 04's topic loop.
- An upload row left at 'uploading' by a crash in the middle of a publish is retried on resume (possible duplicate). Reconciliation against the remote is Phase 4 work.

## Threat Flags

None beyond the plan's threat model. T-01-07 (sha256 + zod re-parse on resume; kill switch re-read twice and fail closed), T-01-08 (uploading/posted ordering, no re-post), T-01-09 (token only from env; migration errors do not echo the URL; upload lastError is the message only), T-01-10 (SeedFileSchema + banned-topic regex test) and T-01-11 ('<' '>' stripped from title and description) are mitigated and tested.

## TDD Gate Compliance

Task 2: RED 9e2fb23, then GREEN 14d434d. Task 3: RED 7f9cb16, then GREEN e4e6e85. Task 1 was not a TDD task.

## Self-Check: PASSED

- All key files listed above exist on disk.
- Commits c9ec28a, 9e2fb23, 14d434d, 7f9cb16 and e4e6e85 are present in git log.
