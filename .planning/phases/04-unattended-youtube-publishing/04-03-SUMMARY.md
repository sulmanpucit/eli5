---
phase: 04-unattended-youtube-publishing
plan: 03
subsystem: publishing / youtube adapter
tags: [reconcile, youtube, PUB-05, D-01, D-02, D-03, D-08]
requires: [04-01 (PublishError, FoundUpload, Publisher.findExisting?, PublishInput.publishAt)]
provides:
  - jobTag / withJobTag / withJobMarker / JOB_TAG_PREFIX / JOB_MARKER_RESERVE_BYTES (packages/core)
  - classifyPublishError + exported googleStatusReason (youtube adapter)
  - YoutubePublisher (Publisher + findExisting + listRecentUploads), RecentUpload type
  - scheduled uploads (public + publishAt -> private + status.publishAt)
  - CLI `youtube find --job <id>` and `youtube recent [--last N]` (read-only)
affects: [04-04 (publishAt passed by the slot logic), 04-08 (upload retry), 04-11 (live lookup check)]
tech-stack:
  added: []
  patterns: [classify raw error before sanitizing, p-retry only on read-only list calls, job tag + description marker as two lookup keys]
key-files:
  created:
    - apps/pipeline/src/youtube-find.ts
    - apps/pipeline/test/publish-classify.test.ts
  modified:
    - packages/core/src/metadata/limits.ts
    - packages/core/test/metadata.test.ts
    - apps/pipeline/src/adapters/publish/youtube.ts
    - apps/pipeline/src/cli.ts
    - apps/pipeline/test/youtube.test.ts
decisions:
  - "Tag budget counts a comma between tags and quotes around a tag that contains a space (YouTube's own counting), which is stricter than the old sum of lengths"
  - "withJobMarker is idempotent and cuts the description if needed so the marker always survives the 5000-byte cap; buildYouTubeMetadata reserves 48 bytes so that cut never happens in practice"
  - "A public config with a publishAt that does not parse as a date is refused as PublishError('rejected') instead of going public immediately"
  - "List calls abort the retry on invalid_grant and on definitive 4xx (not 408/429); only 5xx, 408, 429 and network errors are retried (2 retries)"
  - "findExisting scans the newest 100 uploads; the uploads playlist id is not cached (1 extra quota unit per lookup)"
metrics:
  duration: ~25 min
  completed: 2026-12-14
  tasks: 2
---

# Phase 4 Plan 03: Reconcile against the real channel Summary

Every real YouTube upload now carries `eli5job-<jobId>` as its first tag and ends its description with `ref: eli5job-<jobId>`. The real publisher implements `findExisting` (channels.list mine, then the uploads playlist, then videos.list, matching only the tag or the marker, never the title). Insert failures are classified `rejected` or `unknown` on the raw error before it is sanitized (D-03). A public config with a `publishAt` uploads as private + `status.publishAt` (D-08). Two read-only CLI diagnostics let the owner check what the lookup sees.

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 | Job tag and marker in core, classifyPublishError, PublishError from publish(), scheduled inserts, publish() inside withClients | 67f4523 |
| 2 | listRecentUploads / findExisting via the uploads playlist, `youtube find` / `youtube recent` CLI | 86e50f9 |

## Details

- `classifyPublishError`: ReauthRequiredError or raw invalid_grant gives `rejected`. An HTTP 4xx other than 408/429 that has a structured reason gives `rejected`. Everything else gives `unknown`, including no status, ECONNRESET, timeouts, 5xx, 408, 429 and a 4xx with no reason. An existing `PublishError` keeps its kind.
- `publish()`: the undefined-privacy refusal is `PublishError('rejected', 'refusing to upload: ...')`. A missing id is `PublishError('unknown', ...)`. ReauthRequiredError is rethrown as it is. `videos.insert` is never retried, and tests assert exactly one insert call for each failure. The read-back warning compares against the privacy that was actually sent (Pitfall 3). `sent` now carries `publishAt` and `tagsCount`, and the result carries `publishAt`.
- `publish()` now runs inside `withClients`, so the token refresh/save logic exists only once. The IN-04 awaited-saves test still passes.
- CLI: `--job` is checked against `^j_\d{14}_[0-9a-f]{6}$`, and `--last` must be an integer from 1 to 100. Both checks run before config is loaded, and a bad value exits 64. A fake or disabled `publisher.youtube` gives a ConfigError message ("publisher.youtube.provider is fake; set it to youtube" or "publisher.youtube is not enabled"). The CLI code treats `deps.publishers.youtube` as possibly undefined, so it still compiles once 04-04 makes `Publishers` partial.

## Verification

- `pnpm typecheck`: passes (3 workspace projects).
- `vitest --project core packages/core/test/metadata.test.ts`: 18/18 pass.
- `vitest --project pipeline youtube.test.ts publish-classify.test.ts reconcile.test.ts`: 79/79 pass.
- `tsx apps/pipeline/src/cli.ts youtube find --job not-a-job` exits 64. `youtube find` with no `--job` and `youtube recent --last 0` also exit 64. `youtube recent` with the default fake publisher (on a scratch DB) prints the ConfigError message.
- The full suite was not run (the orchestrator runs it after merge).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Correctness] An invalid publishAt is refused**
- **Found during:** Task 1.
- **Issue:** If `publishAt` were not a valid timestamp, it would have been sent to YouTube as private + an unparseable `publishAt`, and the result would be ambiguous.
- **Fix:** It is now `PublishError('rejected')`, and no insert happens.
- **Commit:** 67f4523

**2. [Rule 2 - Correctness] List retries stop on definitive 4xx**
- **Issue:** Retrying a 403 or 404 on a list call only wastes quota.
- **Fix:** `listWithRetry` aborts on invalid_grant and on 4xx other than 408/429. The plan only asked for invalid_grant to abort.
- **Commit:** 86e50f9

The plan was otherwise followed as written. STATE.md and ROADMAP.md were not touched (the orchestrator owns them).

## Notes for later plans

- 04-04 should pass `publishAt` only for a future slot. When the slot has already passed (catch-up), it should pass null so a public config goes public right away (research Pattern 4). The adapter itself does not compare `publishAt` with the clock.
- 04-11 live check: run `pnpm eli5 youtube recent` right after a private upload to confirm private and scheduled videos show up in the uploads playlist (assumption A1). If they do not, the fallback is `search.list forMine`.

## Threat Flags

None beyond the plan's threat model. The list calls are read-only, every error is passed through `sanitizeGoogleError`, and logs carry only `{jobId, scanned, found}`.

## Self-Check: PASSED

- apps/pipeline/src/youtube-find.ts and apps/pipeline/test/publish-classify.test.ts exist.
- Commits 67f4523 and 86e50f9 are present on the worktree branch.
