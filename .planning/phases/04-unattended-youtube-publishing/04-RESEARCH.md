# Phase 4: Unattended YouTube Publishing - Research

**Researched:** 2026-12-14
**Domain:** GitHub Actions scheduling, YouTube Data API v3 idempotent publishing and reconciliation, Telegram alerts, libSQL/Turso ops state
**Confidence:** HIGH for the existing-code inventory and GitHub Actions facts. MEDIUM for YouTube reconcile behaviour: private items in the uploads playlist and the delay before a new upload appears are not documented, so they must be verified live.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Duplicate safety and reconciliation (PUB-05)
- **D-01:** **Reconcile with YouTube first.** This replaces the Phase 3 CR-02 rule ("never reconcile, always needs_attention") for upload rows that are `uploading` or `interrupted`. The next run, or the retry workflow, looks the job up on the channel:
  - **Found:** record the row as `posted` with its remote id and URL, mark the job published, and send the success alert.
  - **Clearly missing (see D-04):** re-upload, subject to D-05.
  - **The check itself fails** (API error, auth): set the job to `needs_attention` and alert. Never re-upload blind.
- **D-02:** **Match key = job id as a hidden video tag** (in `snippet.tags`, and optionally a short code at the end of the description). The check lists the channel's most recent uploads (uploads playlist) and looks for that tag. Never match on the title.
- **D-03:** **WR-14 is fixed here.** Upload outcomes are classified:
  - Only definitive rejections count as `failed`: HTTP 4xx before the body is accepted, a privacy refusal, or `ReauthRequiredError`.
  - These become `interrupted` and go through the D-01 check: timeouts, ECONNRESET, 5xx on the final resumable response, and a DB failure while writing `posted`.
  - The `posted` write moves out of the publish `try`.
  - This closes the pending 03-HUMAN-UAT item 3.
- **D-04:** **"Clearly missing" is decided cautiously.** The tag must be absent in two checks taken at least about 10 min apart, and the first check must be at least 30 min after the interrupted attempt. Until both conditions hold, defer to the next run without re-uploading.
- **D-05:** **At most 1 automatic re-upload per job.** If the re-upload also fails or is interrupted, the job goes to `needs_attention` and an alert is sent. `attempts` on the uploads row enforces this.
- **D-06:** Each platform's state is saved before and after every API call (pending → uploading → posted / failed / interrupted). This was already in place and is kept.

#### Schedule, ramp and visibility (OPS-01, OPS-02)
- **D-07:** **Slots target a US audience:** about **14:00 UTC** and about **22:00 UTC** go-live times, configurable. Cron triggers are off the hour (for example :17). Concurrency group: one run at a time, no cancel-in-progress. The run uses the existing Docker image, as the render benchmark does.
- **D-08:** **Upload private with `publishAt`.** Each slot's run starts about 2 h before its go-live time, renders, and uploads with `status.publishAt` set to the slot. Runner lateness then never shifts the publish time, and there is slack to reconcile. When visibility is `public`, `publishAt` makes the video public at the slot. When it is `private` or `unlisted`, no publishAt is set and the configured privacy applies.
- **D-09:** **Ramp:** start at 1/day, using the first slot only. Step up to 2/day after **7 consecutive clean days** (configurable). A clean day means every scheduled video was published or scheduled with no needs_attention or failed job. Any bad day resets the counter.
- **D-10:** **Step down:** at 2/day, drop back to 1/day after **2 bad days within 7**, and reset the counter. Every ramp change sends an alert.
- **D-11:** **Missed slot:** one catch-up cron about 3 h after each slot's run. It acts only if that slot has nothing published or scheduled yet, and it publishes as soon as it is ready instead of waiting for the slot time. If the catch-up also fails, skip the slot and alert. No backlog accumulates.
- **D-12:** **Visibility config:** `private | unlisted | public`, default **private**.
  - The unlisted read-back test (STATE blocker since Phase 1) runs first.
  - The owner flips the config to public by hand after watching a few scheduled private runs.
  - Phase 4 never switches to public automatically.
  - Privacy read-back stays logged.

#### Alerts and heartbeat (OPS-03, OPS-04)
- **D-13:** **Telegram only**, sent with a plain `fetch` to `sendMessage` (HTML parse mode). It implements the existing `Notifier` port. Secrets: `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. If they are unset, alerts fall back to the console notifier and are logged. Discord is not built.
- **D-14:** **Every event is sent:**
  - each video scheduled or published: link, topic, duration, cost, and the publish time if scheduled
  - each failure: stage, reason, and the Actions run link
  - needs_attention
  - ramp changes
  - token-health failure
  - heartbeat
  - Volume is about 2–4 messages a day.
- **D-15:** **Heartbeat: a separate cron workflow** runs every few hours. It reads Turso and alerts if either of these is true:
  - no video has been published or scheduled in the last 24 h
  - the last pipeline run is older than expected

  Repeat alerts are throttled to at most one every 6 h. It has no external dead-man service.

#### Retry, tokens, backups and metadata (OPS-05..OPS-08)
- **D-16:** **Retry from the artifact:**
  - The rendered MP4 (plus cover and props) is uploaded as an Actions artifact and kept 14 days.
  - A `workflow_dispatch` "retry upload" workflow takes a job id, downloads that artifact, and runs the same check-first upload path (D-01..D-05) without re-rendering.
  - Scheduled runs also pick up rendered-but-failed or interrupted jobs from the last 48 h, once, before rendering anything new.
- **D-17:** **Daily token health check** runs a few hours before the first slot:
  - refresh the YouTube access token
  - call `channels.list mine=true`
  - save any rotated refresh token encrypted in Turso, using the existing token store
  - alert immediately on failure so the owner can re-auth before the slot
- **D-18:** **Nightly DB backup:** dump Turso to SQL, gzip it, and upload it as a private Actions artifact kept **30 days**. Restore steps go in `docs/SETUP.md`.
- **D-19:** **Metadata log:** a `video_log` table, or an equivalent view, in Turso with these fields:
  - topic, hook type, template/structure, voice, theme/style
  - duration and fact-check score
  - cost estimate
  - post IDs, URL and visibility/publishAt

  Read it with the CLI `pnpm eli5 log [--last N] [--json]`. The Telegram success message carries the short form. No CSV export.

#### Platform flags and AI disclosure (PUB-06, PUB-07) — set by Claude, owner agreed
- **D-20:** Per-platform `enabled` flags go in config: YouTube on, TikTok/Instagram/Facebook off. A disabled platform is skipped, never blocks, and is logged.
- **D-21:** AI disclosure comes from config per platform. YouTube `containsSyntheticMedia: true` is the default. The value sent is stored on the upload row and logged.

### Claude's Discretion
- Workflow file layout: one workflow with several crons versus separate workflows for publish, catch-up, heartbeat, token-health and backup.
- The exact cron minutes, and how a run decides which slot it serves.
- The shape of the ramp-state storage (a table versus values derived from the jobs and uploads history).
- The Telegram message formatting.
- The video_log schema: a new table versus a view over jobs, job_stages, variations and uploads.
- Plan split. The roadmap targets 3 plans: (1) publish state machine + reconcile; (2) scheduled workflow, ramp, notifications and heartbeat; (3) retry workflow, token refresh, backups and metadata log.

### Folded from STATE
- 01-REVIEW items deferred to Phase 4: CR-01, CR-03, WR-01 and WR-02. Most were addressed in Phase 3 plans 03-14..03-17. The planner verifies what remains, especially CR-03 (absolute job dirs across Mac, Docker and Actions, which matters for retry from the artifact) and WR-02 (a lock, which the Actions concurrency group plus a DB guard covers).
- The Edge-TTS flakiness blocker: the default voice is now fal.ai Chris, with Edge as fallback. The planner confirms the TTS fallback chain is adequate for unattended runs.

### Deferred Ideas (OUT OF SCOPE)
- Discord notifier: not needed now. Telegram only.
- An external dead-man switch (for example healthchecks.io) to catch a total Actions outage: not selected.
- CSV export of the metadata log: not selected.
- A render-ahead buffer of 1 video: rejected in favor of one catch-up run.
- Automatic switch to public: the owner flips visibility by hand.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| PUB-05 | State pending→uploading→posted/failed saved around each call; a retry checks the platform first and never re-posts | §Inventory (uploadStage already persists before/after); Pattern 1 (outcome classification), Pattern 2 (reconcile via uploads playlist + `videos.list`), Pattern 3 (D-04 timing columns); Pitfalls 1–4 |
| PUB-06 | AI-disclosure flags set per platform from config; what was sent is logged | `containsSyntheticMedia` already sent and logged (`youtube.ts` `sent`). Missing: persisting it on the upload row (new `sentJson`/`aiDisclosure` column), Pattern 6 |
| PUB-07 | Each platform enabled/disabled independently | Missing. Pattern 6: `publishing.platforms` map; an enabled platform with no adapter raises ConfigError at startup |
| OPS-01 | Scheduled workflow, private repo, off-the-hour cron, one run at a time | Pattern 7 (workflow layout); GitHub `schedule` and `concurrency` facts (delays at the top of the hour, `queue: max`); Pitfalls 5–7 |
| OPS-02 | Ramp 1/day→2/day after N clean days | Pattern 8 (the `slots` table plus `ops_state` ramp record, pure `evaluateRamp()`) |
| OPS-03 | Telegram message per published link and per failure with its stage | Pattern 5 (Telegram notifier through `fetch`, HTML escaping, 4096-char cap, fall back to console) |
| OPS-04 | Heartbeat alert if nothing published in 24 h | Pattern 9 (separate cron, reads `uploads`/`pipeline_runs`, 6 h throttle in `ops_state`) |
| OPS-05 | 14-day MP4 artifacts; retry workflow without re-render | Pattern 10 (artifact `video-<jobId>`, run id recorded in the DB, `download-artifact@v8` with `run-id` + `github-token`, `upload retry` CLI) |
| OPS-06 | Per-video metadata log | Pattern 11 (new `video_log` table written at the metadata step and updated after upload). LLM usage and fact-check counts are not persisted today, so they must be added |
| OPS-07 | Scheduled OAuth refresh, alert on failure | Pattern 12 (`token check` CLI reusing `withClients`, forced refresh, `channels.list mine=true`) |
| OPS-08 | Nightly DB export as artifact | Pattern 13 (in-process SQL dump through `@libsql/client`, gzip, 30-day artifact; restore with `turso db create --from-dump`) |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- Node.js 24 LTS + TypeScript 6.0.x (not 7). `tsx` runs the CLI. Vitest 5 tests, with all HTTP mocked.
- State lives in Turso through `@libsql/client` + drizzle. Migrations are additive drizzle-kit migrations, and `pnpm eli5 db migrate` is guarded.
- Telegram goes through **plain `fetch`** to `sendMessage` (`parse_mode: HTML`). Do not use `grammy`, `node-telegram-bot-api` or `discord.js`.
- YouTube uses `@googleapis/youtube` (per-API package) + `google-auth-library`, not the `googleapis` monolith.
- Use `p-retry` for every network call and respect `Retry-After`. Use `pino` structured logs.
- Budget is close to $0. GitHub Actions on a private repo gets 2,000 min/month on GitHub Free.
- No human steps in the daily loop. Only setup (OAuth, secrets) is manual.
- Never put secrets in logs, DB rows or errors (the existing T-01-09/T-01-22 sanitizers). Secrets reach Docker at runtime only.
- GSD workflow: edits happen inside `/gsd-execute-phase`.
- Owner memory: verify rendered output before showing it, and never silently drop features.

## Summary

Phases 1–3 left a solid single-platform publish path: `uploadStage` persists `uploading` before and `posted` after `videos.insert`, a kill switch is read twice, dry run works, and resume is capped by run mode. Phase 4 has to do three things. **(1) Replace the fail-closed "interrupted → needs_attention" rule** with check-first reconciliation. A new job-id tag goes on every upload, outcomes get an error classification, D-04 timing columns are added, and at most one automatic re-upload is allowed. **(2) Wrap the CLI in operations:** slot/ramp state, a Telegram notifier, heartbeat, token health, a DB dump, a video log, plus five GitHub workflows. **(3) Fix the cross-machine resume problem (CR-03).** On Actions every run starts on a fresh runner, so the job dir from the previous run never exists. Today a resumed job silently re-runs paid LLM/TTS stages and produces a different script.

The most important finding is the CR-03 issue just described. It decides the architecture. After render, **the MP4 artifact plus DB rows are the only durable state**. Retry and "pick up interrupted jobs" must download the artifact on the runner host (`gh`/`download-artifact`, outside the container), then call a new `upload retry` CLI path that takes a video file and metadata from the DB. It never goes through `runPipeline`/`findRunning`. Before render, a job whose dir is missing must be retired (topic handed back), not resumed.

Second, YouTube does not document whether the owner's private or scheduled uploads appear in `playlistItems.list` on the uploads playlist, or how quickly. D-04's 30-min + 10-min double-check absorbs the delay, but a live verification task is required (Wave 0 / checkpoint). Third, GitHub's default concurrency `queue: single` **cancels** a pending run when another queues. Use `queue: max` (current docs). Note that actionlint 1.7.12 on this machine rejects the `queue` key.

**Primary recommendation:** Put all Phase 4 schema in one migration (0005) in Plan 1, together with the reconcile state machine and a `publishUpload()` entry point that works from `{jobId, videoPath, coverPath}` alone. Plans 2 (schedule/ramp/Telegram/heartbeat) and 3 (retry/token/backup/log) then build on that entry point.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Slot timing, cron, concurrency, artifact upload/download | CI orchestration (GitHub Actions YAML + host bash) | CLI (slot resolution) | Only the runner host has `gh`/artifact access. The container has no GitHub token and no unzip |
| Which slot a run serves, ramp level, catch-up decision | Pipeline CLI (pure functions + DB) | — | Must be unit-testable with an injected clock. YAML only passes the trigger |
| Publish state machine, reconcile, error classification | Pipeline (`stages/upload.ts`) | YouTube adapter (`listRecentUploads`, `classifyPublishError`) | The state machine stays platform-agnostic, and the adapter owns the API specifics |
| Durable state (slots, runs, ramp, video_log, uploads) | Database (Turso) | — | Runners are ephemeral, so Turso writes are durable mid-run |
| Alerts | Notifier adapter (Telegram via fetch) | Console fallback | Port already exists |
| Token health | Pipeline CLI + token store | YouTube adapter | Reuses `withClients` refresh-and-save |
| Backup | Pipeline CLI (dump) | Actions artifact | No Turso platform token needed |

## Existing Code Inventory (what exists vs. what is missing)

Verified by reading the files in this session [VERIFIED: codebase].

| Area | Exists | Missing for Phase 4 |
|------|--------|---------------------|
| `apps/pipeline/src/stages/upload.ts` | Posted short-circuit and thumbnail retry; `uploading`/`interrupted` → alert + `interrupted` (CR-02 fail-closed); dry run, kill switch ×2; `uploading` + `attempts+1` persisted before publish; `posted` written **inside** the publish `try` (WR-14 bug); thumbnail outside the try | Reconcile branch (D-01), outcome classification (D-03), `posted` write moved out of the try, D-04 timing, D-05 cap, platform parameter, `publishAt`, disclosure persisted |
| `adapters/publish/youtube.ts` | `videos.insert` (snippet+status, `containsSyntheticMedia`, `selfDeclaredMadeForKids:false`, `notifySubscribers`), privacy read-back, `setThumbnail` with processing poll, `sanitizeGoogleError`, `googleStatusReason`, `withClients` (token refresh + save, awaited) | Job-id tag + description marker, `publishAt`, `listRecentUploads()` (channels → uploads playlist → videos.list), `classifyPublishError()`, a `checkHealth()` for the token job. `publish()` duplicates the `withClients` logic and could be refactored to use it |
| `packages/core/src/ports/publisher.ts` | `Publisher { platform: 'youtube'; publish; setThumbnail? }` | `PlatformId` union, `findExisting?(jobId, sinceIso)`, `publishAt` in input, a `PublishOutcomeError` with `kind: 'rejected' | 'unknown'` |
| `ports/notifier.ts` + `adapters/notify/console.ts` | `alert({level, stage, message, jobId?})` | Telegram adapter, composite (console always + Telegram), optional structured fields (`kind`, `url`, `runUrl`) |
| `container.ts` | Notifier hard-wired to console (line 58) | Pick Telegram when both env vars are set |
| `db/schema.ts` | `jobs`, `job_stages(meta JSON)`, `job_variations(structure, hookStyle, analogyWorld, style JSON, musicTrackId)`, `uploads(attempts, privacyRequested/Reported, thumbnail)`, `oauth_tokens` | `uploads`: `attemptStartedAt`, `reconcileCheckedAt`, `reconcileMissingCount`, `publishAt`, `sentJson`. New tables `slots`, `pipeline_runs`, `ops_state` (kv), `video_log`. `jobs`: `artifactRunId`/`artifactName`. New job status `upload_pending` (TS enum only: drizzle sqlite `text({enum})` adds no CHECK constraint [ASSUMED], so the migration only adds columns/tables) |
| Migrations | 0000–0004, journal at idx 4 | 0005 (one migration, Plan 1) |
| `orchestrator/run.ts` | `openJob` (resume cap 2, run-mode guard), `retireJob`, `settleAfterThrow` (posted→published, uploading/interrupted→needs_attention), metadata built at line 550 and not persisted, `JOB_STATUS_FOR_UPLOAD` | Retire a resumable job whose `dir` is missing (CR-03). Route `interrupted` to `upload_pending` instead of `needs_attention`. Persist metadata + video_log. Record `GITHUB_RUN_ID` as `artifactRunId` |
| `orchestrator/switches.ts` | `isDryRun`, `isKillSwitchOn` (env at call time, fail closed), `assertNoFakeContentForPublish`, `runModeFor`, `canResumeUnder` | `isPlatformEnabled(config, platform)` |
| `cli.ts` | run, db migrate/status, job abandon, seeds check, voice-sample, music scan, stock search, bench, oauth youtube | `publish --slot auto` (or extend `run`), `slot plan --json`, `upload pending --json`, `upload retry --job <id> --video <path> [--cover <path>]`, `token check`, `heartbeat`, `db dump --out`, `log [--last N] [--json]` |
| `db/abandon.ts` | Refuses `uploading`/`posted`, raw libSQL, accepts `needs_attention` | Accept `upload_pending`. Refuse while a reconcile check is in progress (row `uploading`) |
| Config | `publisher.youtube.{provider, privacy, containsSyntheticMedia, categoryId, notifySubscribers, accountId}`, `publishing.enabled`, `ELI5_YOUTUBE_PRIVACY` env | `publishing.platforms`, `schedule.{slotsUtc, leadMinutes, catchUpAfterMinutes, ramp.{start, max, stepUpAfterCleanDays, stepDownBadDays, stepDownWindowDays}}`, `reconcile.{firstCheckAfterMin:30, recheckAfterMin:10, maxAutoReuploads:1, lookbackHours:48, playlistPages}`, `heartbeat.{silenceHours:24, throttleHours:6, maxRunGapHours}`, `llm.pricing`. CI overlay `config/actions.yaml` (committed, no secrets) |
| Workflows | `render-benchmark.yml` (Docker buildx gha cache, `docker cp` out, `upload-artifact@v7`, `actions/checkout@v7`, `persist-credentials:false`) | `publish.yml`, `retry-upload.yml`, `heartbeat.yml`, `token-health.yml`, `backup.yml` |
| Cost data | TTS `estimatedCostUsd` in tts stage meta; Anthropic `usage` only **debug-logged** (`anthropic.ts:81`), not returned | `usage` on `LlmResult`, stored in script/factcheck stage meta, priced from config |
| Fact-check score | Factcheck stage meta = `res.result` (provider/model/promptVersion only) | Store `{claims, passing, attempt}` in stage meta. Score = passing/claims + revision attempt |
| OAuth scopes | `youtube.upload` + `youtube.readonly` required and checked (`YOUTUBE_SCOPES`, `grantedYoutubeScopes`) | Nothing. `readonly` covers `channels.list`/`playlistItems.list`/`videos.list` |
| Actions secrets | None present (`gh secret list` returned empty; repo `sulmanpucit/eli5` is PRIVATE, default branch `main`) | Owner must run SETUP step 11 + Telegram step 8 (human checkpoint) |

**Folded STATE items, status:**
- CR-01 (upload never retried): partially fixed in 03-16 (settled in-run). Phase 4 closes it with `upload_pending` + retry from artifact.
- **CR-03 (absolute job dirs): still OPEN** and critical on Actions. See Pitfall 1.
- WR-01: closed by D-01/D-03.
- **WR-02 (lock):** Actions runs are serialized by the shared concurrency group. A host run against Turso at the same time is still possible. Recommend a lease row in `ops_state` (`pipeline_lock`, compare-and-set with expiry), taken by every publishing command. This is cheap and closes it.
- Edge-TTS flakiness: `config/real.example.yaml` uses `tts.provider: fal` (Chris) with "no other voice is ever used for a published video" (D-03 of Phase 2). A fal failure after retries makes the slot `failed` + alert, and the D-11 catch-up gives a second attempt 3 h later. This is adequate. Do not add an Edge fallback for published videos, because the voice must stay consistent.

## Standard Stack

No new runtime packages are needed. Everything is either an existing dependency or `fetch`/`node:zlib`.

### Core (all already installed, versions from `apps/pipeline/package.json`) [VERIFIED: codebase]
| Library | Version | Purpose in Phase 4 |
|---------|---------|--------------------|
| `@googleapis/youtube` | 40.0.2 | `channels.list`, `playlistItems.list`, `videos.list`, `videos.insert` with `publishAt` + tags |
| `google-auth-library` | 11.3.2 | Forced refresh for the token health job (`getAccessToken()` emits `tokens`) |
| `@libsql/client` | 0.18.0 | Ops tables + in-process SQL dump (`sqlite_schema` + `SELECT *`) |
| `drizzle-orm` / `drizzle-kit` | 0.45.4 / 0.31.11 | Schema + migration 0005 |
| `p-retry` | 8.0.1 | Retry Telegram (`retry_after`), list calls. Never retry `videos.insert` |
| `pino` | 10.4.0 | Logs |
| `zod` | 4.5.4 | New config sections |
| `vitest` | 5.0.5 | Tests |

### GitHub Actions (versions as used in `render-benchmark.yml` + docs)
| Action | Version | Purpose |
|--------|---------|---------|
| `actions/checkout` | v7 | [VERIFIED: codebase] |
| `docker/setup-buildx-action` / `docker/build-push-action` | v4 / v7 | Image build with `type=gha` cache [VERIFIED: codebase] |
| `actions/upload-artifact` | v7 | `retention-days: 14` (video) / `30` (backup) [VERIFIED: codebase] |
| `actions/download-artifact` | v8 | `run-id` + `github-token` for a different run [CITED: github.com/actions/download-artifact] |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| In-process SQL dump | `turso db shell <db> .dump` | Needs the Turso CLI installed on the runner + a platform API token (another secret). In-process needs only the existing `TURSO_*` secrets |
| `playlistItems.list` on the uploads playlist | `search.list forMine=true` | search has its own 100/day bucket and index lag. It also does not return tags, so `videos.list` is needed anyway |
| Separate workflows | One workflow, many crons | One file is easier to keep in sync, but heartbeat/backup must not share the `pipeline` concurrency group (they would queue behind a 20-min render). Use separate files |
| `queue: max` | Default `queue: single` | single **cancels** a pending run when another queues (e.g. retry dispatch + catch-up) |

**Installation:** none.

## Package Legitimacy Audit

No external packages are installed in this phase. All functionality uses existing dependencies (`@googleapis/youtube`, `google-auth-library`, `@libsql/client`, `drizzle-orm`, `p-retry`, `pino`, `zod`) or Node built-ins (`fetch`, `node:zlib`). slopcheck was not run because there was nothing to check.

| Package | Registry | Age | Downloads | Source Repo | slopcheck | Disposition |
|---------|----------|-----|-----------|-------------|-----------|-------------|
| (none new) | — | — | — | — | — | — |

**Packages removed due to slopcheck [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Architecture Patterns

### System Architecture Diagram

```
 cron :17 (slot run, ~2h before go-live) ─┐
 cron catch-up (+3h)                      ├─► publish.yml  [concurrency: pipeline, queue: max]
 workflow_dispatch (manual)               ┘        │
                                                   ▼
                          (container) eli5 slot plan --json ──► Turso: ops_state(ramp), slots, uploads
                                                   │  {slot, action: run|skip, pending:[{jobId, runId}]}
                     ┌──────── skip (slot inactive at ramp / already scheduled) ──► exit 0
                     ▼
     (host) for each pending job: download-artifact video-<jobId> (run-id from DB)
                     │
                     ▼
     (container) eli5 publish --slot N   (takes pipeline lock)
        1. upload pending: reconcile each (listRecentUploads → tag match)
               found → posted ─┐   missing×2 (D-04) & attempts<2 → re-upload ─┐   check error → needs_attention
        2. slot already filled? → done                                        │
        3. runPipeline → render → QA → metadata+video_log → uploadStage(publishAt=slot) ──┐
                     │                                                                     ▼
                     │                                     uploads row: uploading → posted | failed | interrupted
                     ▼                                                                     │
     (host) docker cp final mp4/cover → upload-artifact video-<jobId> (14 d, if: always())  │
                                                                                           ▼
                                          Notifier: Telegram sendMessage (console fallback) ◄─ every outcome

 heartbeat.yml (every 6h) ──► eli5 heartbeat ──► reads uploads/pipeline_runs ──► Telegram (throttle 6h)
 token-health.yml (daily ~10:xx UTC) ──► eli5 token check ──► refresh + channels.list mine ──► alert on fail
 backup.yml (nightly ~03:xx UTC) ──► eli5 db dump --out state.sql.gz ──► upload-artifact (30 d)
 retry-upload.yml (dispatch job_id) ──► download-artifact ──► eli5 upload retry --job <id> --video …
```

### Recommended Project Structure (new files only)
```
apps/pipeline/src/
├── adapters/notify/telegram.ts      # fetch sendMessage, HTML escape, 4096 cap, retry_after
├── adapters/notify/composite.ts     # console always + telegram; never throws
├── ops/slots.ts                     # resolveSlot(now, cfg), slot rows, catch-up rule (pure + repo)
├── ops/ramp.ts                      # evaluateRamp(history, state, cfg) pure
├── ops/heartbeat.ts                 # checkHeartbeat(now, repo, cfg) → alert | null
├── ops/token-health.ts              # forced refresh + channels.list
├── ops/dump.ts                      # SQL dump via libSQL client
├── ops/lock.ts                      # ops_state lease (WR-02)
├── ops/video-log.ts                 # build/update row, format for CLI + Telegram short form
├── stages/upload.ts                 # extended state machine (reconcile, classify)
└── stages/publish-upload.ts         # publishUpload({jobId, videoPath, coverPath}) used by run AND retry
.github/workflows/{publish,retry-upload,heartbeat,token-health,backup}.yml
scripts/ci/run-eli5.sh               # docker run wrapper: -e NAME passthrough, named container, exit code
config/actions.yaml                  # committed CI overlay (real providers, no secrets)
```

### Pattern 1: Outcome classification (D-03)
**What:** `videos.insert` errors are sorted into `rejected` (definitive) and `unknown`.
- `rejected`: `ReauthRequiredError`; HTTP 400/401/403/404 from the API with a structured `error.errors[].reason` (e.g. `invalidTitle`, `invalidTags`, `uploadLimitExceeded`, `quotaExceeded`, `forbidden`); the local "privacyStatus undefined" refusal.
- `unknown`: no HTTP status (ETIMEDOUT, ECONNRESET, socket hang up, AbortError), any 5xx, 408, 429 on the **final** chunk, an insert that returns no id, and a DB failure while writing `posted`.

When in doubt, classify as `unknown`. The cost of a wrong `unknown` is one reconcile check. The cost of a wrong `rejected` is a possible duplicate.
```ts
// Shape only. googleStatusReason() already exists in youtube.ts.
export function classifyPublishError(err: unknown): 'rejected' | 'unknown' {
  if (err instanceof ReauthRequiredError) return 'rejected';
  const { status, reason } = googleStatusReason(err);
  if (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429 && reason !== null) return 'rejected';
  return 'unknown';
}
```
The adapter must classify **before** `sanitizeGoogleError` drops the status. Return a typed `PublishError { kind, message }`.

Then in `uploadStage`:
```ts
let res: PublishResult;
try { res = await publisher.publish(input); }
catch (e) { /* kind rejected → 'failed'; unknown → 'interrupted' + attemptStartedAt kept */ }
try { return await repo.uploads.set(..., { status: 'posted', ... }); }   // outside publish try
catch (e) { /* best effort set 'interrupted'; rethrow → settle → upload_pending */ }
```

### Pattern 2: Reconcile lookup (D-01, D-02)
1. `channels.list({ part:['contentDetails'], mine:true })` → `contentDetails.relatedPlaylists.uploads` (cache it in `ops_state`). Cost: 1 unit [CITED: developers.google.com/youtube/v3/determine_quota_cost].
2. `playlistItems.list({ part:['contentDetails','snippet'], playlistId, maxResults: 50 })`. Max 50 per page [CITED: playlistItems/list]. One page covers about 25 days at 2/day, so one page is enough, plus an optional second page via `pageToken`.
3. `videos.list({ part:['snippet','status'], id: [≤50 ids] })` and match `snippet.tags` containing `eli5job-<jobId>` **or** the description marker. `playlistItems` does not return tags.
4. Found → `posted` with id, url, `privacyReported`, `publishAt` from `status.publishAt`.

**Unverified (must test live):** whether a private or scheduled video appears in the owner's uploads playlist, and how fast [ASSUMED]. The docs pages fetched do not say. If it does not, use `search.list({ forMine:true, type:'video', order:'date' })`, which has its own 100/day bucket [CITED: determine_quota_cost].

Tag rules: tags over 100 chars, single-char tags and duplicates are silently dropped [CITED: developers.google.com/youtube/v3/docs/videos]. The total budget is 500 chars (`LIMITS.youtube.tagsChars`) [VERIFIED: codebase]. **Put the job-id tag first** so `buildYouTubeMetadata`'s cap never drops it. Also append a one-line marker such as `ref: eli5job-<jobId>` to the description (counts toward the 5000-byte cap).

### Pattern 3: D-04 / D-05 timing state on the upload row
Add the columns `attemptStartedAt`, `reconcileFirstMissingAt`, `reconcileCheckedAt`. Decision function (pure, unit-tested with a clock):
```
found                                   → posted
check threw                             → needs_attention (job), alert
now - attemptStartedAt < 30 min         → defer (no write except checkedAt)
no firstMissingAt                       → set firstMissingAt=now, defer
now - firstMissingAt < 10 min           → defer
attempts >= 1 + maxAutoReuploads (2)    → needs_attention, alert
else                                    → re-upload (attempts+1, new attemptStartedAt, firstMissingAt=null)
```
A deferred job stays `upload_pending`. The catch-up run (+3 h) or the next slot run satisfies both delays naturally. Pending jobs older than `lookbackHours` (48) become `needs_attention` + alert (D-16 "once").

### Pattern 4: `publishAt` (D-08)
`status.publishAt` "can be set only if the video's privacy status is private and the video has never been published". If privacyStatus is omitted, the default is **public** [CITED: developers.google.com/youtube/v3/docs/videos]. So:
- config `public` + slot in the future (≥ 15 min ahead) → send `privacyStatus:'private', publishAt: slotIso`. Record `privacyRequested:'public'`, `publishAt`, and `scheduled` in the alert.
- config `public` + catch-up (slot already past) → send `privacyStatus:'public'` with no publishAt (D-11 "publish as soon as ready").
- config `private`/`unlisted` → that privacy, no publishAt.

The existing read-back warning (`privacyReported !== privacyStatus`) must compare with the **sent** status (`private` for scheduled videos), or it warns on every scheduled upload.

### Pattern 5: Telegram notifier (D-13)
`POST https://api.telegram.org/bot<token>/sendMessage` with JSON `{chat_id, text, parse_mode:'HTML', link_preview_options:{is_disabled:true}}`. Text must be 1–4096 chars after entity parsing. In HTML mode only `&lt; &gt; &amp; &quot;` named entities are recognised [CITED: core.telegram.org/bots/api, formatting options via search]. Escape every interpolated value (topic text, error messages). Truncate before sending. On 429, honour `parameters.retry_after` [ASSUMED: the field was not found in the fetched excerpt].

**Never let the token reach logs.** The URL contains it, and `fetch` errors (`TypeError: fetch failed`, `cause`) can include the URL. Log `{status, description}` only. `alert()` must never throw: on failure, log to console and continue. Composite = console (always) + Telegram (when both env vars are set).

Message formats (short form):
- `✅ Scheduled 14:00 UTC — <topic>\n68.9s · $0.24 · fact-check 7/7\nhttps://youtu.be/…`
- `❌ <stage> failed — <reason>\nJob j_… · <run link>`
- Run link = `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`, passed into the container with `-e`.

### Pattern 6: Platform flags and disclosure (PUB-06/07)
Config `publishing.platforms: { youtube: true, tiktok: false, instagram: false, facebook: false }`. An enabled platform with no adapter → `ConfigError` at container build ("tiktok enabled but no publisher until Phase 6"). This fails closed. Disabled platforms are logged once per run, `{platform, skipped:'disabled'}`. Widen `Publisher.platform` to a `PlatformId` union and `Publishers` to `Partial<Record<PlatformId, Publisher>>`. The upload loop iterates enabled platforms (YouTube only today), which resolves audit INT-2/INT-3 without building Phase 6. Store `sentJson` (the existing `res.sent`: privacy, containsSyntheticMedia, selfDeclaredMadeForKids, publishAt, categoryId) on the upload row.

### Pattern 7: Workflows (OPS-01)
- `publish.yml`: `schedule` with 4 crons: slot runs `17 12 * * *` and `17 20 * * *` (2 h before 14:00/22:00), catch-ups `17 15 * * *` and `17 23 * * *`, plus `workflow_dispatch`. Use `concurrency: { group: pipeline, cancel-in-progress: false, queue: max }`, `timeout-minutes: 90`, `permissions: { contents: read, actions: read }`. Pass `--trigger "${{ github.event.schedule }}"` to the CLI. `github.event.schedule` holds the cron string that fired [CITED: docs.github.com workflow-syntax]. The CLI also resolves the slot from the clock as a fallback, so delayed runs still map correctly.
- `retry-upload.yml`: `workflow_dispatch` input `job_id`, the **same** concurrency group `pipeline`.
- `heartbeat.yml` (`47 */6 * * *`), `token-health.yml` (`23 10 * * *`), `backup.yml` (`37 3 * * *`): their own groups. They do not need Chrome, but reuse the image for simplicity, or use `setup-node` + `pnpm install` (no Docker). Recommend the image with the gha cache for parity.
- Container env: pass secrets as `-e NAME` (name only, value from step `env:`). Never write an env file to disk. Set `ELI5_KILL_SWITCH` from an Actions **variable** (`vars.ELI5_KILL_SWITCH`, default `0`) and `ELI5_YOUTUBE_PRIVACY` from `vars`, so the owner flips them with `gh variable set` without a commit. `ELI5_CONFIG_FILE=config/actions.yaml`. `ELI5_RENDER_GL=swangle`.
- The schedule supports `timezone:` (IANA) [CITED: docs.github.com workflow-syntax]. Keep UTC as D-07 specifies.

### Pattern 8: Slots and ramp (OPS-02)
Table `slots(slotDate TEXT, slotIndex INT, goLiveAt, status: planned|running|scheduled|published|failed|skipped|inactive, jobId, attempts, updatedAt, PK(slotDate, slotIndex))`. `ops_state(key PK, value JSON, updatedAt)` holds `ramp {level, cleanStreak, rampChangedAt}`, `heartbeat {lastAlertAt}`, `uploadsPlaylistId`, `pipeline_lock {holder, until}`.

At the first run of each UTC day, `evaluateRamp()` looks at the previous days' active slots (clean = every active slot `scheduled|published`):
- level 1, streak ≥ 7 → level 2 + alert
- level 2, ≥ 2 bad days in the last 7 → level 1, streak 0, alert

Slot 1 runs while at level 1 → `inactive`, exit 0 before any paid call. A catch-up acts only if its slot is `failed`/`planned` (never ran). A second failure → `skipped` + alert.

### Pattern 9: Heartbeat (OPS-04)
`eli5 heartbeat` alerts if (a) no `uploads.status='posted'` with `updatedAt` in the last 24 h (scheduled counts as posted) **while** ramp level ≥ 1 and the kill switch is off, or (b) the newest `pipeline_runs.startedAt` is older than `maxRunGapHours` (e.g. 14 h). Throttle with `ops_state.heartbeat.lastAlertAt` (6 h). The heartbeat itself writes a `pipeline_runs` row of kind `heartbeat`, which must not count for (b). Limitation (accepted, D-15): if Actions is wholly down, no heartbeat runs either.

### Pattern 10: Artifacts and retry (OPS-05, D-16)
- After `eli5 publish`, the host step (`if: always()`) runs `docker cp eli5-run:/app/runs/<jobId>/video.mp4 …` (and `video.r2.mp4` if it was the final one, `cover.jpg`, `props.json`) and uploads the artifact `video-<jobId>` with `retention-days: 14`. The job id comes from the RunSummary (the last stdout line). Write it to `$GITHUB_OUTPUT`.
- The CLI records `jobs.artifactRunId = GITHUB_RUN_ID` and `artifactName` when render completes, plus the final MP4 `sha256` (already in the `mix`/`mix.r2` stage row).
- Retry: `download-artifact@v8` with `name: video-<jobId>`, `run-id: <artifactRunId>`, `github-token: ${{ github.token }}` and `permissions: actions: read`. The README example mentions a PAT for cross-repo use. For the same repo, `GITHUB_TOKEN` with `actions: read` should suffice [ASSUMED]. Then `eli5 upload retry --job <id> --video <abs path> --cover <abs path>`: verify the sha256 against the DB, load the metadata from `video_log`, run the D-01..D-05 path, and settle the job.
- Use `gh` on the host (preinstalled on ubuntu-latest [ASSUMED]) for the scheduled "pending" pickup loop: `gh run download <runId> -n video-<jobId> -D runs/<jobId>`.

### Pattern 11: video_log (OPS-06)
A new table, not a view. Stage artifacts live in the job dir, which is gone after the runner exits, and stage meta is ad hoc JSON. Columns: `jobId PK, topicId, question, category, hookStyle, structure, analogyWorld, voice, ttsProvider, styleJson/paletteId/settingId, durationMs, factcheckClaims, factcheckPassing, factcheckAttempt, costUsd, costBreakdownJson, title, description, tagsJson, videoSha256, artifactRunId, createdAt, updatedAt`. Post fields come from `uploads` (join, per platform). The row is written at the metadata step (before upload). **This is also what `upload retry` needs** (title/description/tags) after the job dir is gone. `pnpm eli5 log --last N --json` joins `video_log` with `uploads`.

### Pattern 12: Token health (OPS-07)
Reuse `withClients` (refresh + merge + save, awaited). Force a refresh by setting credentials with `expiry_date: 0` / no `access_token`, then `channels.list({part:['id'], mine:true})`. Success: log `{accountId, refreshed:true}`. `invalid_grant` → `ReauthRequiredError` → alert "Re-run `pnpm eli5 oauth youtube` on the host before 12:17 UTC". A missing `TOKEN_ENC_KEY`, no stored token, or a key-version mismatch → alert. Exit code non-zero so the workflow shows red. Google refresh tokens in "In production" apps do not expire on a 7-day clock, but they can be revoked or lapse after long non-use [ASSUMED: long-standing Google policy, see CLAUDE.md].

### Pattern 13: DB dump (OPS-08)
`eli5 db dump --out <file.sql.gz>` uses a raw libSQL client:
1. Run `SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'` and emit the DDL, with tables first and indexes after.
2. For each table, emit `SELECT *` rows as `INSERT INTO "t" VALUES(...)`, quoting text (`'` doubled), integers/reals as literals, NULL, and blobs as `X'hex'`.
3. Wrap the output in `BEGIN;…COMMIT;` and gzip it with `node:zlib`.

Include `__drizzle_migrations`. Restore (docs/SETUP.md): `gunzip state.sql.gz && turso db create eli5-restore --from-dump state.sql` [CITED: docs.turso.tech/cli/db/create], or `sqlite3 local.db < state.sql`. The dump contains `oauth_tokens` ciphertext only, which is useless without `TOKEN_ENC_KEY`. The artifact is private to the repo.

### Anti-Patterns to Avoid
- **Resuming a job across runners via `findRunning`**: the job dir is missing, so it silently re-runs paid LLM/TTS and makes a *different* video.
- **Retrying `videos.insert` with p-retry**: every retry after bytes are accepted can duplicate. Retry list calls and Telegram only.
- **Matching on title** (D-02 forbids it).
- **Writing secrets into a `.env` file on the runner** for `--env-file`. Use `-e NAME` passthrough.
- **Putting heartbeat/backup in the `pipeline` concurrency group**: they would queue behind renders and could cancel pending publish runs under `queue: single`.
- **Using `search.list` as the primary reconcile** (index lag, separate bucket).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Token refresh | Manual POST to oauth2 token endpoint | `google-auth-library` `OAuth2Client` + existing `withClients` | Already handles merge/save, `invalid_grant` mapping |
| Artifact download | REST zip download + unzip in container | `actions/download-artifact@v8` / `gh run download` on host | Container has no unzip and no token |
| Serializing runs | Custom DB queue | Actions `concurrency` + `queue: max`, plus a thin DB lease for non-Actions runs | Platform feature |
| Backoff | Custom sleep loops | `p-retry` with `retry_after`/`Retry-After` | Project standard |
| Turso restore | Custom loader | `turso db create --from-dump` / `sqlite3` | Standard tooling |
| Cron timezone math | Own DST logic | UTC slots (D-07) or `timezone:` key | Avoid DST bugs |

**Key insight:** the only genuinely custom logic should be the pure decision functions (classify, reconcile timing, slot resolution, ramp, heartbeat). Everything else is platform plumbing.

## Common Pitfalls

### Pitfall 1: Cross-runner resume re-pays and rewrites (CR-03)
**What goes wrong:** A job left `running`/`rendered` by a killed Actions run is resumed next run. `runStage` finds no artifact files and re-runs script/TTS/render, so you pay twice and get a different script for the same topic.
**How to avoid:** In `openJob`, if `!exists(job.dir)` (or the stored `artifactRunId !== GITHUB_RUN_ID` and no files), call `retireJob`. Post-render jobs with an uploads row in `uploading`/`interrupted`/`failed` go to `upload_pending` (artifact path) instead of `needs_attention`.
**Warning signs:** `tts` stage cost recorded twice for one job id.

### Pitfall 2: Container killed before the artifact is copied out
**What goes wrong:** The runner timeout or cancellation kills the job. `docker cp` + upload never runs, so the retry has no MP4.
**How to avoid:** Set `timeout-minutes` on the *step* that runs the container below the job timeout, and run the copy/upload steps with `if: always()`. Use a fixed container name and no `--rm`. Accept that a hard runner loss means "no artifact" → reconcile still works (it needs no file), and a re-upload is impossible → `needs_attention`.

### Pitfall 3: Scheduled upload looks like a privacy mismatch
Scheduled = sent `private` + `publishAt`. Compare the read-back with the sent value. Show the "scheduled for" time in the alert, not "published".

### Pitfall 4: Job-id tag dropped by the tag cap
`buildYouTubeMetadata` skips tags past 500 chars total. Prepend the job tag, and keep the description marker as a second key.

### Pitfall 5: Default concurrency cancels pending runs
With `queue: single` (default), a new queued run cancels the existing *pending* run [CITED: docs.github.com control-workflow-concurrency]. Use `queue: max`. **actionlint 1.7.12 (installed here) reports `unexpected key "queue"`** [VERIFIED: ran locally]. Configure an actionlint ignore for that message (`-ignore 'unexpected key "queue"'`) instead of dropping the key.

### Pitfall 6: Cron delay/drop at the top of the hour
"The schedule event can be delayed during periods of high loads… High load times include the start of every hour… some queued jobs may be dropped." Scheduled workflows run only on the default branch [CITED: docs.github.com events-that-trigger-workflows]. Use :17/:23/:37/:47 minutes. The 2 h lead + `publishAt` absorbs delay, and catch-up + heartbeat cover drops. The 60-day auto-disable applies to public repos only, and this repo is private [CITED + VERIFIED: `gh repo view` → PRIVATE].

### Pitfall 7: Actions minutes budget
Rough estimate [ASSUMED]: 2 slot runs × ~15 min (Docker build with cache ~3 min + pipeline; Phase 3 benchmark rendered in 3.2 min) + 2 catch-up no-ops × ~3 min + 4 heartbeats × ~2 min + token + backup ≈ 50 min/day ≈ 1,500 min/month, against 2,000 free. That is tight. Per-job minutes are rounded up. Mitigations: make inactive-slot and catch-up no-ops exit before `docker build` by running `slot plan` first, and run heartbeat/token/backup without Docker (setup-node + pnpm cache) if the budget is exceeded. Log minutes in the step summary.

### Pitfall 8: Telegram HTML parse errors drop alerts
An unescaped `<` or `&` in a topic or error → `400 can't parse entities`, and the alert is lost. Escape everything. On a 400, retry once as plain text (no `parse_mode`).

### Pitfall 9: Bind-mount permissions on the runner
The image runs as `node` (uid 1000), and the GitHub runner user is a different uid [ASSUMED]. A writable bind mount `-v $PWD/runs:/app/runs` may fail with EACCES. Follow the benchmark pattern (container-internal dir + `docker cp` out). For retry inputs, `docker cp` the downloaded files **into** a created container, or `chmod -R a+rwX` the host dir before mounting.

### Pitfall 10: Local executor environment
This shell's default `node` is v18.15.0 and `pnpm` via corepack is broken. Node 24.11.1 is at `~/.nvm/versions/node/v24.11.1/bin`. Run tests with `PATH=$HOME/.nvm/versions/node/v24.11.1/bin:$PATH ./node_modules/.bin/vitest run …` [VERIFIED: ran locally; upload-resume.test.ts 6/6 pass in 6 s].

### Pitfall 11: Seed pool runway
100 seeds [VERIFIED: seeds/seeds.json] ≈ 50 days at 2/day. The `lowWater: 20` alert now reaches Telegram, so make sure it is not throttled away.

### Pitfall 12: Parallel plans generating migrations
drizzle-kit journal indexes collide if two plans each run `db:generate`. Put all Phase 4 schema in one 0005 migration in Plan 1.

## Code Examples

### Telegram send (fetch, no library)
```ts
// Source: Telegram Bot API sendMessage (core.telegram.org/bots/api). Pattern, not final code.
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000), parse_mode: 'HTML', link_preview_options: { is_disabled: true } }),
  signal: AbortSignal.timeout(10_000),
});
const body = (await res.json()) as { ok: boolean; description?: string; parameters?: { retry_after?: number } };
```

### Uploads-playlist reconcile (shape)
```ts
// Source: YouTube Data API v3 channels/playlistItems/videos list. 1 unit each.
const ch = await yt.channels.list({ part: ['contentDetails'], mine: true });
const uploads = ch.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
const pl = await yt.playlistItems.list({ part: ['contentDetails'], playlistId: uploads, maxResults: 50 });
const ids = (pl.data.items ?? []).map((i) => i.contentDetails?.videoId).filter(Boolean);
const vids = await yt.videos.list({ part: ['snippet', 'status'], id: ids });
const hit = vids.data.items?.find((v) => v.snippet?.tags?.includes(`eli5job-${jobId}`) || v.snippet?.description?.includes(`eli5job-${jobId}`));
```

### Concurrency block
```yaml
# Source: docs.github.com control-workflow-concurrency
concurrency:
  group: pipeline
  cancel-in-progress: false
  queue: max
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `videos.insert` 1,600 units | 1 unit, separate 100/day upload bucket (`search.list` also its own bucket) | recent [CITED: determine_quota_cost] | Reconcile calls are trivially cheap |
| Concurrency with only `group`/`cancel-in-progress` | `queue: single|max` | recent [CITED] | Use `max` |
| Cron always UTC | `timezone:` key on schedule | recent [CITED] | Optional; D-07 keeps UTC |
| `download-artifact` v4 | v8 | [CITED] | `run-id` + `github-token` cross-run |

**Deprecated/outdated:** the CR-02 fail-closed "interrupted → needs_attention, no reconcile" rule (superseded by D-01). Discord in SETUP step 8 / step 11 (`DISCORD_WEBHOOK_URL`) is out of scope, so update the docs.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Owner's private/scheduled uploads appear in `playlistItems.list` of the uploads playlist within ~30–40 min | Pattern 2/3 | Reconcile says "missing" for a live video → duplicate. **Mitigation: live verification task before enabling auto re-upload; fallback `search.list forMine`** |
| A2 | `videos.list` returns `snippet.tags` to the owner for private videos | Pattern 2 | Tag match fails. Description marker is the backup key |
| A3 | `publishAt` works for this (unverified) API project and the Short goes public at the slot | Pattern 4 | Scheduled videos stay private. Read-back + D-12 manual flip catch it |
| A4 | `GITHUB_TOKEN` with `actions: read` can download artifacts from another run of the same repo | Pattern 10 | Retry fails. Fall back to `gh run download` with the same token or a fine-grained PAT |
| A5 | `gh` CLI is preinstalled on ubuntu-latest | Pattern 10 | Add a setup step |
| A6 | Telegram 429 carries `parameters.retry_after` | Pattern 5 | Use a fixed backoff instead |
| A7 | Runner uid ≠ 1000 → bind-mount EACCES | Pitfall 9 | None if wrong (mount just works) |
| A8 | ~50 Actions min/day | Pitfall 7 | Exceed 2,000 min → move heartbeat/backup off Docker or go public/VPS |
| A9 | drizzle sqlite `text({enum})` adds no CHECK constraint, so new statuses need no table rebuild | Inventory | A migration would need a table rebuild. Check the generated SQL |
| A10 | Google refresh tokens for "In production" apps don't expire on a short clock | Pattern 12 | Daily health check detects it anyway |

## Open Questions (RESOLVED)

1. **Does the uploads playlist show private/scheduled videos immediately?**
   - What we know: the docs are silent. Phase 1/2 private uploads exist on the channel (e.g. `t_xFJm4DOO8`).
   - What's unclear: whether the owner sees them in `playlistItems.list`, and how long a new upload takes to appear.
   - Recommendation: Plan 1 adds a read-only `pnpm eli5 youtube find --job <id>` (or `--video <id>`) diagnostic. The end-of-phase owner checkpoint runs it against an existing private upload before the first scheduled run. Gate automatic re-upload behind config `reconcile.autoReupload` (default **false**). Until the owner confirms visibility, a "clearly missing" decision goes to `needs_attention` with a "check the channel" alert and never re-uploads.
   - **RESOLVED:** `reconcile.autoReupload` (default false, recorded as a deliberate, owner-gated deviation from D-01/D-05 auto re-upload) and the decision logic are in plan 04-01; the `youtube find` / `youtube recent` diagnostics are in plan 04-03; the variable is set to 0 in plan 04-10; live visibility evidence and the mandatory owner enable/keep-off decision are gated at plan 04-11 (Tasks 2-3).
2. **Does the unlisted read-back test run before Phase 4 ships?**
   - Recommendation: make it an owner checkpoint step (`ELI5_YOUTUBE_PRIVACY=unlisted pnpm eli5 run` on the host). Default visibility stays `private` (D-12). The workflow reads `ELI5_YOUTUBE_PRIVACY` from `vars`, defaulting to `private`.
   - **RESOLVED:** `ELI5_YOUTUBE_PRIVACY` variable read by publish.yml in plan 04-06 (set to private in plan 04-10); the unlisted host read-back test is plan 04-11 Task 2 step A (live evidence gated at 04-11).
3. **Should catch-up/inactive no-ops avoid the Docker build to save minutes?**
   - Recommendation: yes. Add a cheap `plan` job (setup-node + `pnpm install --frozen-lockfile` + `eli5 slot plan --json`, no Chrome) whose output gates the heavy Docker `publish` job.
   - **RESOLVED:** `slot plan --json` is built in plan 04-05; the cheap `plan` job gating the Docker `publish` job is in plan 04-06 (key link `needs.plan.outputs.action == 'run'`); minutes used are measured live in plan 04-11 Task 2 step F.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node 24 (local) | dev/tests | ✓ via nvm (not default) | 24.11.1 | — |
| pnpm (local) | dev | ✗ (corepack broken) | — | `./node_modules/.bin/*` |
| Docker (local) | smoke | ✓ | 29.0.4 | — |
| gh CLI (local) | secrets setup | ✓ logged in as sulmanpucit | 2.81.0 | — |
| actionlint (local) | workflow lint | ✓ | 1.7.12 (rejects `queue`) | ignore rule |
| sqlite3 (local) | restore test | ✓ (android platform-tools build) | — | `turso db create --from-dump` |
| turso CLI (local) | restore docs | ✗ | — | sqlite3 |
| Actions secrets | all workflows | ✗ none set | — | **Owner must set them (human checkpoint)** |
| Telegram bot | OPS-03 | ✗ not created | — | console fallback (D-13) |

**Missing dependencies with no fallback:** Actions secrets (`ANTHROPIC_API_KEY`, `FAL_KEY`, `TOKEN_ENC_KEY`, `GOOGLE_OAUTH_CLIENT_ID/SECRET`, `TURSO_DATABASE_URL/TOKEN`, stock keys if `stock.provider: real`, `TELEGRAM_*`). The repo also must contain the `music/` tracks, so it stays private.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest 5.0.5 (projects: core, pipeline, video) |
| Config file | `/Applications/MAMP/htdocs/eli5/vitest.config.ts` |
| Quick run command | `PATH=$HOME/.nvm/versions/node/v24.11.1/bin:$PATH ./node_modules/.bin/vitest run --project pipeline apps/pipeline/test/<file>.test.ts` |
| Full suite command | `PATH=$HOME/.nvm/versions/node/v24.11.1/bin:$PATH ./node_modules/.bin/vitest run` (slow; audit says >10 min) |
| Workflow lint | `actionlint -ignore 'unexpected key "queue"' .github/workflows/*.yml` |
| Typecheck | `PATH=…v24…:$PATH ./node_modules/.bin/tsc --noEmit -p apps/pipeline/tsconfig.json` |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| PUB-05 | classify: timeout/5xx/no-status → interrupted; 4xx+reason/Reauth → failed | unit | `vitest run --project pipeline apps/pipeline/test/publish-classify.test.ts` | ❌ Wave 0 |
| PUB-05 | `posted` DB write failure → interrupted, never failed | unit | `… apps/pipeline/test/upload-resume.test.ts` (extend) | ✅ extend |
| PUB-05 | reconcile found → posted + published, no insert call | unit (fake publisher with `findExisting`) | `… apps/pipeline/test/reconcile.test.ts` | ❌ Wave 0 |
| PUB-05 | D-04 timing (defer <30 min, defer until 2nd miss ≥10 min, then re-upload once; 2nd failure → needs_attention) | unit (injected clock) | `… reconcile.test.ts` | ❌ Wave 0 |
| PUB-05 | check throws → needs_attention, no insert | unit | `… reconcile.test.ts` | ❌ |
| PUB-05 | job-id tag first in tags + description marker; survives 500-char cap | unit | `vitest run --project core packages/core/test/metadata.test.ts` (extend) | ✅ extend |
| PUB-05 | YouTube adapter listRecentUploads parses channel→playlist→videos with mocked clients | unit | `… apps/pipeline/test/youtube.test.ts` (extend) | ✅ extend |
| PUB-05 | publishAt sent only for public + future slot; read-back compares sent privacy | unit | `… youtube.test.ts` | ✅ extend |
| PUB-06 | `sentJson` incl. containsSyntheticMedia persisted on upload row + logged | unit | `… upload-resume.test.ts` / `youtube.test.ts` | ✅ extend |
| PUB-07 | disabled platform skipped + logged; enabled-without-adapter → ConfigError | unit | `… apps/pipeline/test/platforms.test.ts` | ❌ Wave 0 |
| OPS-01 | workflows: crons off-hour, group `pipeline` shared by publish+retry, `queue: max`, timeouts, minimal permissions, `if: always()` artifact | static (parse YAML with `yaml`) + actionlint | `… apps/pipeline/test/workflows.test.ts` | ❌ Wave 0 |
| OPS-01 | resolveSlot(now, trigger) incl. delayed cron and catch-up mapping | unit | `… apps/pipeline/test/slots.test.ts` | ❌ Wave 0 |
| OPS-01 | CR-03: missing job dir → retired, not resumed (no LLM call) | unit | `… apps/pipeline/test/resume-guard.test.ts` (extend) | ✅ extend |
| OPS-02 | evaluateRamp: 7 clean → 2/day; 2 bad in 7 → 1/day; alert on change | unit | `… apps/pipeline/test/ramp.test.ts` | ❌ Wave 0 |
| OPS-03 | Telegram: HTML escaping, 4096 cap, token never logged, 429 retry_after, failure → console fallback, never throws | unit (mock fetch) | `… apps/pipeline/test/telegram.test.ts` | ❌ Wave 0 |
| OPS-04 | heartbeat: alerts on 24 h silence / stale run; throttled 6 h; scheduled counts | unit | `… apps/pipeline/test/heartbeat.test.ts` | ❌ Wave 0 |
| OPS-05 | `upload retry` with artifact file: sha mismatch refused; uses video_log metadata; check-first | unit/integration (fake publisher, tmp DB) | `… apps/pipeline/test/upload-retry.test.ts` | ❌ Wave 0 |
| OPS-06 | video_log row written at metadata step; costs (LLM usage × pricing + TTS); fact-check counts; `log --json` output | unit | `… apps/pipeline/test/video-log.test.ts` | ❌ Wave 0 |
| OPS-07 | token check: forced refresh saves rotated token; invalid_grant → alert + exit≠0 | unit (mock clients) | `… apps/pipeline/test/token-health.test.ts` | ❌ Wave 0 |
| OPS-08 | dump round-trip: dump tmp DB → load into fresh libSQL → row counts/values equal (quotes, NULL, blobs) | integration | `… apps/pipeline/test/db-dump.test.ts` | ❌ Wave 0 |
| WR-02 | lease: second holder refused while lease valid; expires | unit | `… apps/pipeline/test/lock.test.ts` | ❌ Wave 0 |
| Live | private scheduled run in Actions end to end; reconcile finds a real private upload; unlisted read-back; Telegram received | manual (owner checkpoint) | `gh workflow run publish.yml` + `eli5 youtube find --job <id>` | manual-only (needs real accounts) |

### Sampling Rate
- **Per task commit:** the quick-run test file(s) touched + `tsc --noEmit` for pipeline.
- **Per wave merge:** `vitest run --project pipeline` + `--project core` + actionlint.
- **Phase gate:** full suite green + the owner live checkpoint before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `apps/pipeline/test/publish-classify.test.ts`, `reconcile.test.ts`, `platforms.test.ts`: PUB-05/07
- [ ] `slots.test.ts`, `ramp.test.ts`, `heartbeat.test.ts`, `workflows.test.ts`, `telegram.test.ts`: OPS-01..04
- [ ] `upload-retry.test.ts`, `video-log.test.ts`, `token-health.test.ts`, `db-dump.test.ts`, `lock.test.ts`: OPS-05..08, WR-02
- [ ] Fake publisher gains `findExisting` + configurable throw kinds (`adapters/publish/fake.ts`)
- [ ] Test helper: injectable clock (`now: () => Date`) on Deps or the functions

## Security Domain

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes (OAuth refresh) | google-auth-library; tokens AES-256-GCM in Turso (existing) |
| V3 Session Management | no | — |
| V4 Access Control | yes (workflow permissions) | `permissions:` least privilege (`contents: read`, `actions: read`); private artifacts; secrets only via `-e` |
| V5 Input Validation | yes | zod for config, CLI args (`job_id` regex `^j_\d{14}_[0-9a-f]{6}$` before any shell use), YouTube/Telegram responses |
| V6 Cryptography | yes (existing) | node:crypto AES-GCM (existing `crypto.ts`). No new crypto |
| V7 Error handling/logging | yes | `sanitizeGoogleError`; Telegram token redaction; messages only (T-01-09) |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Workflow input injection (`job_id` in `run:` script) | Tampering/EoP | Pass inputs via `env:` not `${{ }}` inside `run`, validate with regex in CLI |
| Telegram bot token leak via error/URL in logs | Information disclosure | Never log URL/err.cause; log status+description only |
| Duplicate post (YPP repetitive content) | Repudiation/Integrity | D-01..D-05 reconcile, insert never auto-retried, lease |
| Tampered/wrong artifact uploaded on retry | Tampering | sha256 of downloaded MP4 must equal DB `mix` stage sha |
| Backup artifact exposure | Information disclosure | Private repo artifacts, 30-day retention, tokens only as ciphertext |
| Secrets in env file on runner disk | Information disclosure | `-e NAME` passthrough, no `--env-file` in CI |
| Kill switch bypass in CI (env unset → config) | EoP | Workflow sets `ELI5_KILL_SWITCH` explicitly from `vars` (audit warning) |

## Sources

### Primary (HIGH confidence)
- Codebase (read this session): `apps/pipeline/src/{stages/upload.ts, adapters/publish/youtube.ts, orchestrator/run.ts, orchestrator/switches.ts, db/schema.ts, db/repo.ts, db/abandon.ts, cli.ts, container.ts, config.ts}`, `packages/core/src/{ports/*, schemas/config/*, schemas/factcheck.ts, metadata/limits.ts}`, `config/*.yaml`, `Dockerfile`, `.github/workflows/render-benchmark.yml`, `docs/SETUP.md`, `.planning/v1.0-MILESTONE-AUDIT.md`, 01/03 REVIEW
- https://developers.google.com/youtube/v3/docs/videos: publishAt, privacy default, tag drop rules, containsSyntheticMedia
- https://developers.google.com/youtube/v3/determine_quota_cost: list = 1 unit, insert/search own buckets
- https://developers.google.com/youtube/v3/docs/playlistItems/list: maxResults 0–50
- https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows: schedule delays/drops, default branch, 60-day public-only
- https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax: `timezone`, `github.event.schedule`
- https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency: `queue: single|max`
- https://github.com/actions/download-artifact: v8, run-id, github-token
- https://docs.turso.tech/cli/db/shell and /cli/db/create: `.dump`, `--from-dump`

### Secondary (MEDIUM confidence)
- Telegram sendMessage 1–4096 chars, HTML entities (core.telegram.org/bots/api/formatting.md via search)

### Tertiary (LOW confidence)
- Uploads-playlist visibility/latency for private uploads: no source found; live test required

## Metadata

**Confidence breakdown:**
- Existing-code inventory: HIGH (read directly)
- Standard stack: HIGH (no new deps)
- Architecture: MEDIUM-HIGH (the artifact-centric retry is forced by ephemeral runners; the reconcile API path needs a live check)
- Pitfalls: HIGH for Actions/concurrency (docs + local actionlint run), MEDIUM for YouTube latency

**Research date:** 2026-12-14
**Valid until:** 2027-01-13 (GitHub Actions features are moving quickly; re-check `queue` and actionlint support)
