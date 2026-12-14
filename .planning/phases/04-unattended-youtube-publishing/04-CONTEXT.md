# Phase 4: Unattended YouTube Publishing - Context

**Gathered:** 2026-12-14
**Status:** Ready for planning

<domain>
## Phase Boundary

Every day, with no human involved, a scheduled GitHub Actions pipeline publishes the configured number of videos (1/day ramping to 2/day) to YouTube. It never double-posts, the operator hears about every success and failure on Telegram, and supporting jobs cover heartbeat, retry-from-artifact, token health, nightly DB backups and a per-video metadata log.

Requirements: PUB-05, PUB-06, PUB-07, OPS-01..OPS-08. YouTube only; TikTok and Meta uploaders are Phase 6. Per-platform enable flags exist now so they can be added later.

</domain>

<decisions>
## Implementation Decisions

### Duplicate safety and reconciliation (PUB-05)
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

### Schedule, ramp and visibility (OPS-01, OPS-02)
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

### Alerts and heartbeat (OPS-03, OPS-04)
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

### Retry, tokens, backups and metadata (OPS-05..OPS-08)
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

### Platform flags and AI disclosure (PUB-06, PUB-07) — set by Claude, owner agreed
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

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Scope and requirements
- `.planning/ROADMAP.md` § Phase 4: goal, success criteria 1–5, plan targets, and the research flag (confirm YouTube visibility)
- `.planning/REQUIREMENTS.md`: PUB-05, PUB-06, PUB-07, OPS-01..OPS-08
- `.planning/STATE.md`: blockers (the unlisted privacy test, Edge flakiness, deferred 01-REVIEW items) and the deferred notifications setup
- `.planning/PROJECT.md` § Key Decisions

### Prior phase decisions this phase changes or builds on
- `.planning/phases/03-visual-differentiation-and-qa-gate/03-REVIEW.md`: CR-02 (the fail-closed interrupted upload, now superseded by D-01) and WR-14 (fixed by D-03)
- `.planning/phases/03-visual-differentiation-and-qa-gate/03-HUMAN-UAT.md`: item 3 (WR-14) is resolved by D-03; item 2 (first real upload with a cover) is still pending
- `.planning/phases/03-visual-differentiation-and-qa-gate/03-BENCHMARK.md`: a 3.2 min render on an Actions runner, which confirms Actions minutes are enough
- `.planning/phases/01-walking-skeleton-and-long-lead-setup/01-REVIEW.md`: CR-01, CR-03, WR-01 and WR-02

### Research and setup
- `.planning/research/STACK.md`, `.planning/research/PITFALLS.md` and `.planning/research/ARCHITECTURE.md`: YouTube quota and upload facts, Telegram via fetch, Turso durability, and runner limits
- `docs/SETUP.md`: OAuth "In production", secrets, and the deferred Telegram step 8. Add the Telegram bot setup and the backup restore steps here.

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `apps/pipeline/src/stages/upload.ts`: the upload stage state machine (pending/uploading/posted/failed/interrupted). Extend it with the reconcile branch and the error classification.
- `apps/pipeline/src/adapters/publish/youtube.ts`: the YouTube publisher (insert, privacy read-back, thumbnail, sanitizeGoogleError). It needs tags, publishAt, a recent-uploads lookup and outcome classification.
- `apps/pipeline/src/db/youtube-helper.ts`, `apps/pipeline/src/security/token-store.ts`, `crypto.ts`: OAuth client and encrypted token storage for the token health job.
- `packages/core/src/ports/notifier.ts` and `apps/pipeline/src/adapters/notify/console.ts`: the Notifier port. Add a Telegram adapter beside the console one.
- `apps/pipeline/src/orchestrator/run.ts` (MAX_AUTO_RESUMES, retireJob, settleAfterThrow) and `switches.ts` (kill switch, dry run, publish gate).
- `apps/pipeline/src/db/schema.ts`: the `uploads` table (attempts, privacyRequested/Reported, thumbnail), `jobs` (runMode, resumeAttempts), `job_variations` (style) and `oauth_tokens`.
- `.github/workflows/render-benchmark.yml`: the pattern for building the Docker image and running it on an Actions runner.
- `apps/pipeline/src/cli.ts`: the CLI where `log`, `retry-upload`, `token check` and `heartbeat` subcommands would go.

### Established Patterns
- Fail closed everywhere: the kill switch, a real publisher combined with fake content refusing to start, migrations blocked while a job is running.
- Config is `config/default.yaml` plus a Zod schema, with env overrides (`ELI5_*`).
- Exit codes: qa_failed=3, needs_attention=4. Workflows can branch on them.
- Migrations are additive drizzle migrations. `pnpm eli5 db migrate` is guarded.

### Integration Points
- New GitHub workflows: daily publish (slot plus catch-up), heartbeat, token-health, nightly backup, and retry-upload (dispatch).
- The Turso secrets and all provider keys must be added as Actions secrets. The daily config overlay is set through `ELI5_CONFIG_FILE`.

</code_context>

<specifics>
## Specific Ideas

- Upload early as private with `publishAt`, so the publish time doesn't depend on runner timing.
- When "clearly missing" is uncertain, defer instead of re-uploading. A missed slot is better than a duplicate Short, because duplicates risk the YPP repetitive-content policy.
- The owner wants about 2–4 Telegram messages a day: each published link plus any failures.

</specifics>

<deferred>
## Deferred Ideas

- Discord notifier: not needed now. Telegram only.
- An external dead-man switch (for example healthchecks.io) to catch a total Actions outage: not selected.
- CSV export of the metadata log: not selected.
- A render-ahead buffer of 1 video: rejected in favor of one catch-up run.
- Automatic switch to public: the owner flips visibility by hand.

</deferred>

---

*Phase: 04-unattended-youtube-publishing*
*Context gathered: 2026-12-14*
