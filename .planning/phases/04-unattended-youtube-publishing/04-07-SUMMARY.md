---
phase: 04-unattended-youtube-publishing
plan: 07
subsystem: ops / observability
tags: [OPS-06, OPS-03, D-14, D-19, video_log, cost, telegram, cli]
requires: ["04-01 (video_log table)", "04-02 (NotifyEvent kind/url/publishAt, Telegram escaping)", "04-06 (setArtifact / GITHUB_RUN_ID)"]
provides:
  - "LlmResult.usage (Anthropic adapter returns msg.usage as {inputTokens, outputTokens})"
  - "llm.pricing config (anthropic; haiku 0.1/0.5, sonnet 2/10 USD per MTok defaults)"
  - "llmStageMeta (topic-loop): usage stored under job_stages.meta.usage for script.* and factcheck.* stages"
  - "TopicLoopResult 'passed'.factCheckStats {claims, passing, attempt}"
  - "ops/video-log.ts: estimateCost, buildVideoLogRow, formatShort, formatUsd, notifyPosted, parseLogLast, runLogCommand"
  - "repo.videoLog.upsert/get/listRecent (VideoLogEntry with uploads[]), repo.stages.listForJob"
  - "CLI: pnpm eli5 log [--last N] [--json]"
affects: ["04-08 upload retry (reads the video_log row + artifact)", "04-09 heartbeat (can read costs)", "04-11 live run (first real cost numbers)"]
tech-stack:
  added: []
  patterns: ["durable record written before the external call", "never-throw notification helper", "pure formatter shared by CLI and alert"]
key-files:
  created:
    - apps/pipeline/src/ops/video-log.ts
    - apps/pipeline/test/video-log.test.ts
  modified:
    - packages/core/src/ports/llm.ts
    - packages/core/src/schemas/config/llm.ts
    - apps/pipeline/src/adapters/llm/anthropic.ts
    - apps/pipeline/src/orchestrator/topic-loop.ts
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/src/db/repo.ts
    - apps/pipeline/src/stages/upload.ts
    - apps/pipeline/src/cli.ts
    - apps/pipeline/test/anthropic.test.ts
decisions:
  - "Usage is stored under job_stages.meta.usage through llmStageMeta(); passing the raw LlmResult as StageMeta (as before) silently dropped any field other than provider/model/promptVersion"
  - "The passing fact-check counts live in a new factCheckStats field; the existing factCheck (full FactCheck) field is kept unchanged"
  - "factcheckAttempt = 0-based index of the passing fact-check among the topic's fact-checks (first draft, fact revisions and length revisions all count)"
  - "video_log.videoSha256 is the uploaded file's sha256 (the final mix artifact's videoSha256: mix.r2 after a QA retry, else mix), not the sha of mix.json"
  - "Voice and TTS provider come from the winning take (loop.tts), not the config"
  - "The Telegram success alert carries the URL as event.url only (formatShort includeUrl:false) so the link is not printed twice; the CLI form keeps the URL line"
  - "Costs are stored to 6 dp; displayed as 2 dp at 10 cents and over, else 4 dp (a haiku script costs fractions of a cent)"
metrics:
  duration: ~40 min
  completed: 2026-12-14
  tasks: 2
  files: 11
---

# Phase 4 Plan 07: Per-video log, cost estimate and success alert Summary

Every video that reaches the metadata step now leaves a `video_log` row in Turso before the upload starts. The row holds the topic, hook style, structure, analogy world, voice, TTS provider, style JSON, duration, fact-check counts, an estimated cost (LLM tokens × configured price + TTS estimate), title, description, tags, the uploaded video's sha256 and the Actions run id. `pnpm eli5 log [--last N] [--json]` lists those rows, newest first, with their upload rows. Each posted upload, whether a fresh publish or a reconcile-found video, sends one Telegram message built from the same short form: `Published|Scheduled HH:MM UTC — <question>`, then `<s>s · $<cost> · fact-check p/c`, plus the link and the go-live time.

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 | LLM usage capture, fact-check counts, cost estimate, video_log written before upload | befe08d |
| 2 | `pnpm eli5 log` and the short-form success alert on both posted paths | f9e3eaa |

## What was built

- **Usage:** the Anthropic adapter returns `usage: {inputTokens, outputTokens}` from `msg.usage`. `llmStageMeta(res)` in topic-loop.ts writes it to `job_stages.meta.usage` for every `script.*` stage (including `.lintN`, `.revN` and `.lenN`) and every `factcheck.*` stage. The fake LLM reports no usage, so fake runs cost $0.
- **Pricing:** `llm.pricing` in the anthropic config is a record keyed by model id, defaulting to haiku-5-5 at 0.1/0.5 and sonnet-5-5 at 2/10 USD per MTok. The JSDoc says it is an estimate only (D-19).
- **estimateCost:** sums every stage row that has `meta.usage`, multiplied by its model's price, plus `meta.estimatedCostUsd` from every `tts.*` row. Every attempt counts, because each one was paid for. A model with no price contributes 0 and is listed in `unpriced`. The full breakdown is stored in `costBreakdownJson`.
- **run.ts:** right after `setArtifact` and `buildMetadata`, and before `beforeUpload`/`uploadStage`, the run builds the row and calls `repo.videoLog.upsert(row)`. This is inside a try/catch that only logs a warning (T-04-07-02).
- **repo:** `videoLog.upsert` updates on jobId and keeps the original createdAt. `videoLog.get`. `videoLog.listRecent(n)` returns the newest rows, each with an `uploads[]` array (platform, status, remoteId, url, privacyReported, publishAt, sentJson), which is empty when the job has no upload. `stages.listForJob`.
- **Alerts:** `notifyPosted(deps, jobId, uploadRow, title)` sends `{level:'info', stage:'upload', kind:'scheduled'|'published', url, publishAt, message: formatShort(...)}`. It never throws. If the video_log read fails, it falls back to a title-only message. It replaces the old basic text on both the fresh-publish path and the reconcile-found path in upload.ts.
- **CLI:** `log [--last N] [--json]` validates `--last` (1..200, default 10, otherwise exit 64) before loading config. It opens the DB only, with no adapters or paid calls, and prints either a JSON array or one short-form block per row (with a `job <id>` line), separated by blank lines.

## Verification

- `pnpm typecheck`: clean on all 3 workspace projects.
- video-log, anthropic, topic-loop: 58/58 (Task 1 run).
- video-log, reconcile, publish-gate: 59/59 (Task 2 run).
- container + upload-resume: 19/19.
- checkpoint.test.ts: in a batch run under load (a stray ffmpeg on the machine), 1 render-heavy test timed out. Run on its own with the final code, it passes 14/14, so this was a load timeout and not a regression.
- video-log.test.ts covers:
  - The cost maths (0.60 + 0.30 + 0.09 = 0.99) and the unpriced model.
  - That every attempt counts.
  - The full e2e row, including a check inside a publish spy that the row exists before publish.
  - That a failed log write does not block the publish.
  - formatShort in its scheduled, published and title-only forms.
  - One alert per fresh publish, scheduled publish and reconcile-found upload.
  - The read-failure fallback.
  - `log --json --last 2` ordering and shape, the text blocks, a row with no upload, createdAt kept on upsert, and `--last` validation.
  - The CLI exit 64 and `[]` on an empty DB.
- Manual check: `ELI5_NO_DOTENV=1 DATABASE_URL=file:<scratch>/s.db tsx apps/pipeline/src/cli.ts log --json` printed `[]` (exit 0), and `log --last 999` exited 64.
- Acceptance greps all match:
  - `usage?:` in ports/llm.ts.
  - `input_tokens` in anthropic.ts outside the debug line.
  - `claude-haiku-5-5` in the pricing default.
  - `videoLog.upsert(` in run.ts.
  - `notifyPosted(` twice in upload.ts.
  - `export function formatShort`.
  - `log [--last N] [--json]` in cli.ts.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Usage would never have reached the stage row**
- **Found during:** Task 1.
- **Issue:** The plan said "keep the script stage meta as the LlmResult (now with usage)". But `markDone` only persists `provider`/`model`/`promptVersion`/`meta`, so a top-level `usage` field would have been dropped silently, and the cost would always have been 0.
- **Fix:** Added `llmStageMeta(res)`, which puts usage under `meta.usage`. It is used for the script and factcheck stages.
- **Commit:** befe08d

**2. [Rule 1 - Type safety] `factCheckStats` instead of changing `factCheck`'s type**
- **Issue:** The 'passed' result already has `factCheck: FactCheck`, which existing code and tests use.
- **Fix:** The counts are carried in a new `factCheckStats: {claims, passing, attempt}` field.
- **Commit:** befe08d

**3. [Rule 1 - UX] The link is not printed twice in Telegram**
- **Issue:** `formatTelegram` already prints `event.url` on its own line. A message that also ended with the URL would show the link twice.
- **Fix:** `formatShort` has an `includeUrl` option. The alert passes `false`, while the CLI and the default keep the URL line. The tests assert that the message equals `formatShort(row, upload, {includeUrl:false})`.
- **Commit:** f9e3eaa

**4. videoSha256 source**
- **Issue:** The plan said "from the 'mix.r2' stage row ... else 'mix'".
- **Fix:** The value stored is the sha256 of the uploaded video file, taken from that final mix artifact's `videoSha256` (the same object that is uploaded). The stage row's own `sha256` is the hash of `mix.json`, and the 04-08 retry path could not verify the downloaded MP4 against it.

### Environment notes
- The worktree started at 64aea2b and was reset to the required base 10bd83f, as the startup check instructs. The tree was clean.
- All commands ran inside the worktree. No paid API calls were made and no real Telegram messages were sent (fake publisher, fake LLM/TTS, spied notifier).

## TDD Gate Compliance

Both tasks are `tdd="true"`. Each was committed as a single `feat` commit together with its tests, so there is no separate RED commit. The new tests exercise behaviour absent at the base (`usage`, `videoLog` repo, `formatShort`, `log` command), so they would have failed there.

## Known Stubs

None. With the fake LLM, `costUsd` is 0 by design (no usage reported), and real runs get real numbers.

## Threat Flags

None beyond the plan's threat model.
- T-04-07-01: formatShort is plain text, and the 04-02 adapter escapes it.
- T-04-07-02: the log write is wrapped in a try/catch, and notifyPosted never throws.
- T-04-07-03: the row holds content metadata, costs, hashes and run ids only.
- The CLI is read-only.

## Self-Check: PASSED

- FOUND: apps/pipeline/src/ops/video-log.ts
- FOUND: apps/pipeline/test/video-log.test.ts
- FOUND: commit befe08d
- FOUND: commit f9e3eaa
