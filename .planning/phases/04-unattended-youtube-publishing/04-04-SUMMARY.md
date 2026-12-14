---
phase: 04-unattended-youtube-publishing
plan: 04
subsystem: publishing / orchestrator
tags: [PUB-06, PUB-07, CR-03, D-20, D-21, platforms, ai-disclosure, resume]
requires: ["04-01", "04-02"]
provides:
  - "publishing.platforms config (youtube true; tiktok/instagram/facebook false)"
  - "PLATFORM_ORDER, enabledPlatforms, isPlatformEnabled, primaryPlatform (switches.ts)"
  - "createPublishers(config) fail-closed ConfigError for adapter-less or zero enabled platforms"
  - "uploadStage platform option + uploads.sentJson (intended disclosure before publish, sent after)"
  - "CR-03 missing job dir guard in openJob (auto retire, --job refusal) and artifact-aware retireJob"
affects: [04-08 upload retry (artifactRunId path now leads to upload_pending), Phase 6 adapters (Publishers type, secondary-platform loop)]
tech-stack:
  added: []
  patterns: ["fail-closed config validation at container build", "persist intent before the external call, overwrite with actual after"]
key-files:
  created:
    - apps/pipeline/test/platforms.test.ts
  modified:
    - packages/core/src/schemas/config/index.ts
    - config/default.yaml
    - apps/pipeline/src/orchestrator/switches.ts
    - apps/pipeline/src/adapters/publish/index.ts
    - apps/pipeline/src/container.ts
    - apps/pipeline/src/stages/upload.ts
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/test/resume-guard.test.ts
    - apps/pipeline/test/publish-gate.test.ts
decisions:
  - "Publishers keeps youtube typed as required (plus Partial for the other platforms): createPublishers can only succeed with YouTube enabled until Phase 6, and this avoids breaking ~10 test files that spy on deps.publishers.youtube"
  - "The intended aiDisclosure is null for the fake publisher (it has no containsSyntheticMedia setting) instead of a guessed true"
  - "The missing-dir check runs before bumpResumeAttempts, so a foreign job never spends a resume"
  - "Secondary enabled platforms (none possible today) are uploaded after the primary and only logged on error; they never change the job's settlement"
metrics:
  duration: ~20 min
  completed: 2026-12-14
  tasks: 2
  files: 10
---

# Phase 4 Plan 04: Per-platform switches, AI-disclosure record and CR-03 missing-dir guard Summary

Each platform now has its own switch under `publishing.platforms`. YouTube is on, and TikTok, Instagram and Facebook are off. Enabling one of those three, or disabling every platform, stops the container build with a `ConfigError` before any paid call. Every upload row stores the AI-disclosure values in `sentJson`: the intended values before the publish call, then the values actually sent after it. A job started on another machine is never silently resumed. Its stages would otherwise be re-run and paid for again, so it is retired, or sent to `upload_pending` when its video was kept as an artifact. `run --job` on such a job is refused and the error points to `upload retry`.

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 | Per-platform flags with fail-closed validation and the AI-disclosure record | e9ae95e |
| 2 | CR-03 missing job dir guard for automatic and explicit resumes | b644483 |

## What was built

- **Config (D-20):** `PublishingConfigSchema.platforms` is a prefaulted object with youtube true and the rest false. It is documented in `config/default.yaml`, which says the Phase 6 platforms stay false until their adapters exist and points to the kill switch for pausing.
- **switches.ts:** `PLATFORM_ORDER`, `isPlatformEnabled`, `enabledPlatforms`, and `primaryPlatform` (throws `ConfigError` when nothing is enabled).
- **publish/index.ts:** `createPublishers(config, deps)` throws `ConfigError('<p> is enabled in publishing.platforms but has no publisher until Phase 6; set it to false')` for tiktok/instagram/facebook, and `ConfigError('no platform enabled ...; ... kill switch (ELI5_KILL_SWITCH=1) instead')` when YouTube is also off.
- **upload.ts (D-21):** `const PLATFORM` is removed. A new `platform` option (default 'youtube') selects `deps.publishers[platform]`, and a missing publisher throws a plain Error. Step (d) persists `sentJson = {platform, aiDisclosure, privacy, publishAt}`. `aiDisclosure` is `publisher.youtube.containsSyntheticMedia` on the real provider and null otherwise. The posted write overwrites it with `{platform, ...res.sent}`, and the `published` log line carries `platform` and `aiDisclosure`.
- **run.ts (PUB-07):** one `{platforms: {youtube:'enabled', ...}}` line is logged, then one `{platform, skipped:'disabled'}` line per disabled platform. The primary platform is uploaded and settles the job exactly as before. Any other enabled platforms are attempted afterwards and are never part of settlement.
- **run.ts (CR-03):** in the openJob auto loop, a job with a missing dir is retired with "job dir missing on this machine (CR-03: ...)" before `bumpResumeAttempts`. In the `--job` branch, a missing dir gives `JobNotResumableError` naming `pnpm eli5 upload retry --job <id> --video <path>`. `retireJob` gained an artifact branch: a rendered job with no upload row (or a pending one) and an `artifactRunId` becomes `upload_pending` (topic used), and the alert names the artifact and `upload retry`.

## Verification

- `pnpm typecheck`: passes (all 3 workspace projects).
- platforms (8), upload-resume, publish-gate, container, reconcile: 67/67 passed.
- resume-guard (24, including 5 new), upload-resume, checkpoint, abandon, real-config: 75/75 passed.
- The full suite was not run, per the orchestrator's instructions (a concurrent executor is running).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] publish-gate test built a `publishing` literal without `platforms`**
- **Found during:** Task 1 typecheck.
- **Fix:** `{ ...cfg.publishing, enabled: false }` in apps/pipeline/test/publish-gate.test.ts.
- **Commit:** e9ae95e

### Design deviations

**2. `Publishers` is not a plain `Partial<Record<PlatformId, Publisher>>`.** It is `{ youtube: Publisher } & Partial<Record<other platforms, Publisher>>`. Today createPublishers can only return with YouTube built: every other platform fails closed, and having nothing enabled is an error. A fully Partial type would have forced non-null assertions into about 10 test files, including youtube.test.ts, which plan 04-03 is editing concurrently. Phase 6 should relax the type when a second adapter lands.

**3. Test for setting `artifactRunId`.** The repo has no setter yet (04-08 adds the artifact flow), so the resume-guard test writes the column directly through `@libsql/client`.

## TDD Gate Compliance

Both tasks are `tdd="true"`, but each was committed as a single commit with its tests, with no separate RED commit. The new tests exercise behaviour that did not exist before this plan (`platforms` config, `primaryPlatform`, `sentJson`, the missing-dir retirement), so they would have failed against the base.

## Known Stubs

None. The secondary-platform upload loop in run.ts is unreachable until Phase 6 adds an adapter. That is intentional: the plan says not to build Phase 6 settlement.

## Threat Flags

None. No new network endpoints or auth paths. `sentJson` holds only `res.sent`, which is non-secret by the ports/publisher.ts contract, plus config-derived values (T-04-04-04).

## Self-Check: PASSED

- FOUND: apps/pipeline/test/platforms.test.ts
- FOUND: commit e9ae95e
- FOUND: commit b644483
