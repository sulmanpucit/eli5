# Roadmap: ELI5 Shorts Engine

## Overview

Build a vertical MVP first. Phase 1 delivers a crude but real end-to-end slice (topic -> script -> fact-check -> TTS -> captions -> Remotion render -> private YouTube upload) that runs locally and in Docker. The same phase starts the long-lead approvals: Google OAuth "In production", TikTok developer app and sandbox prep (audit submitted with the Phase 6 consent page), and the Meta app connected to the operator's own accounts. Phases 2 and 3 make every video safe, varied, correctly timed and visually distinct enough to stay monetization-eligible, and the QA gate blocks bad renders. Phase 4 meets the Core Value: unattended, idempotent, scheduled YouTube publishing with alerts. Phase 5 adds the link-in-bio affiliate layer. Phase 6 adds TikTok and Meta last, because it waits on their external approvals.

## Phases

**Phase Numbering:**

- Integer phases (1, 2, 3): Planned milestone work
- Decimal phases (2.1, 2.2): Urgent insertions (marked with INSERTED)

Decimal phases appear between their surrounding integers in numeric order.

- [x] **Phase 1: Walking Skeleton and Long-Lead Setup** - One command takes a topic all the way to a private YouTube upload, locally and in Docker; external approvals are submitted (completed 2026-12-02)
- [x] **Phase 2: Content and Voice Quality** - Safe, deduplicated seed topics and varied simple-words scripts voiced by Chris (fal.ai) over a ducked music bed within 62-88s (completed 2026-12-03)
- [x] **Phase 3: Visual Differentiation and QA Gate** - Diagram scenes, stock footage and themes that vary per video, plus an automated QA gate before publishing (completed 2026-12-09)
- [ ] **Phase 4: Unattended YouTube Publishing** - Scheduled, idempotent daily YouTube publishing with alerts, heartbeat, retries and backups (Core Value)
- [ ] **Phase 5: Affiliate Link Hub** - Link-in-bio hub page and topic-matched affiliate links with disclosures
- [ ] **Phase 6: TikTok and Meta Publishing** - Same videos published to TikTok, Instagram Reels and Facebook Reels once approvals land

## Phase Details

### Phase 1: Walking Skeleton and Long-Lead Setup

**Goal**: The operator can run one command that takes a topic through script, fact-check, voice, captions, render and a private YouTube upload, the same way locally and in Docker. All long-lead platform approvals are submitted.
**Mode:** mvp
**Depends on**: Nothing (first phase)
**Requirements**: FND-01, FND-02, FND-03, FND-04, FND-05, FND-06, FND-07, CONT-03, CONT-04, VID-01, PUB-01, SET-01, SET-02
**Success Criteria** (what must be TRUE):

  1. Operator runs `pnpm eli5 run` with no API keys and gets a 1080x1920 MP4 with word-synced animated captions, produced entirely by fake adapters. Swapping any adapter to a real one is a config change only.
  2. With real keys, the same command produces a video from a real topic. `claude-haiku-5-5` writes the script, `claude-sonnet-5-5` fact-checks it (failing scripts are discarded and another topic is tried), then Edge-TTS voices it and Remotion renders it. The video uploads to YouTube as private/unlisted with `selfDeclaredMadeForKids=false`, and the video ID is recorded in Turso. This works the same from the Docker image (Node 24 + Chrome Headless Shell + fonts) as on the host.
  3. Killing a run mid-pipeline and re-running it resumes from the last completed stage without calling the LLM or TTS again for finished stages.
  4. Flipping the dry-run flag runs everything except the upload, and flipping the kill switch stops all publishing. Each takes one config/secret change.
  5. Operator authorizes YouTube once through the local OAuth helper CLI. The token is stored AES-GCM-encrypted in the DB and refreshes automatically. Following the setup guide, the Google OAuth app is "In production", the TikTok developer app is created with scopes requested and sandbox ready (audit submitted in Phase 6 with SET-03), and the Meta app is created with the operator's own IG/FB accounts connected and a token test passing (no app review needed for own accounts).

**Plans:** 7/7 plans complete
Plans:
**Wave 1**

- [x] 01-01-PLAN.md — Skeleton foundation: workspace + full pinned dependency install, core schemas and ports (incl. StockMediaSource/MusicSource stubs), 3-5 word caption paging, RED e2e test (FND-01, FND-02, VID-01)

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 01-02-PLAN.md — Skeleton GREEN: Remotion composition, render stage, config/container/AdapterDeps, fake adapters, CLI; `pnpm eli5 run` produces an MP4 with no keys (FND-01, FND-02, VID-01)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 01-03-PLAN.md — Durable runs: libSQL/Turso state + migrations, ~100 seeds, checkpoint/resume, dry-run and fail-closed kill switch (FND-03, FND-04, FND-06)

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 01-04-PLAN.md — Real content: fact-check topic loop (D-09..D-12), Anthropic haiku writer + sonnet verifier, Edge-TTS word timings (CONT-03, CONT-04)
- [x] 01-05-PLAN.md — YouTube: AES-GCM token store, loopback/PKCE OAuth helper, private upload with read-back (FND-05, SET-02, PUB-01)

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 01-06-PLAN.md — Docker image + smoke script (fake and real modes), setup guide incl. GitHub secrets, .env.example, real-mode config (FND-07, SET-01)

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 01-07-PLAN.md — Operator live verification: accounts + OAuth, real private/unlisted uploads (host + Docker), TikTok/Meta prep (checkpoints)

**Research flag**: Test early whether YouTube forces uploads from unverified apps to private (do an unlisted test upload). Take a first measurement of render time inside Docker.

### Phase 2: Content and Voice Quality

**Goal**: Every video starts from a fresh, safe seed topic and a structurally varied script, is voiced reliably by the channel voice (Chris via fal.ai) over a ducked music bed, and lands inside the 62-88s window.
**Mode:** mvp
**Depends on**: Phase 1
**Requirements**: CONT-01, CONT-02, CONT-05, CONT-06, AUD-01, AUD-02, AUD-03, AUD-04, AUD-05
**Success Criteria** (what must be TRUE):

  1. Topics come from the owner-edited seed file (no LLM topic bank), rotate across categories and never repeat, whether exact or near-duplicate. Topics about medical, legal or financial advice, politics, NSFW or tragedy are rejected before any script is written (curiosity about how the body works is allowed).
  2. Consecutive scripts differ visibly in hook style, structure order and analogy world, and the same combination never repeats within the last 5 videos. Each video gets a title (the question), description and hashtags that fit each platform's limits.
  3. Every published voiceover is ElevenLabs v4 Chris via fal.ai. On failure the call is retried a bounded number of times, then the slot is skipped and the operator alerted (Edge TTS is dev/test only). Word timings come from the fal.ai response, asserted 1:1 against the script words, in `@remotion/captions` format (no whisper.cpp).
  4. Every final voiceover measures 62-88s. Scripts outside that range are tightened or extended and re-voiced automatically, with a bounded number of attempts.
  5. One channel voice (Chris) is used for every video (no rotation), and a YouTube Audio Library music bed plays under the voice with audible ducking; the final mix measures -14 LUFS / -1.5 dBTP.

**Plans:** 5/5 plans complete
Plans:
**Wave 1**

- [x] 02-01-PLAN.md — New script recipe: beat schema, jargon lint + readability, variation picker (CONT-06), writer revisions with previous script, stage input hashing (WR-04/05/06), requirement/roadmap rewording

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 02-02-PLAN.md — Fresh, safe topics: seed category rotation, near-duplicate skip, safety prefilter + classifier, low-topic alerts, `seeds check` + owner seed rewording (CONT-01, CONT-02)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 02-03-PLAN.md — Chris via fal.ai with 1:1 word timings, sentence caption paging, speed-up, 62-88 s duration loop, TTS-failure skip + owner speed approval (AUD-01, AUD-02, AUD-03, AUD-05)

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 02-04-PLAN.md — YouTube Audio Library music bed, ducked mix mastered to -14 LUFS with limiter, final metadata + owner track download (AUD-04, CONT-05)

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 02-05-PLAN.md — Docker smoke, one real private video after owner go, owner listen and sign-off (all Phase 2 requirements)

**Research flag**: Owner approves the sped-up Chris sample (factor and engine) before the word targets are locked.

### Phase 3: Visual Differentiation and QA Gate

**Goal**: Each rendered video looks original: diagram scenes, relevant stock footage, and varied themes and caption styles. No video reaches a platform without passing an automated QA gate.
**Mode:** mvp
**Depends on**: Phase 1 (can run in parallel with Phase 2 once the render-props schema is fixed)
**Requirements**: VID-02, VID-03, VID-04, VID-05, VID-06
**Success Criteria** (what must be TRUE):

  1. Scripts can call for at least 4 diagram scene types (labeled diagram, process flow, comparison, scale/zoom), and these render as Remotion motion graphics in the final video.
  2. Script-selected cutaway beats (0-2 per video) show relevant free Pexels/Pixabay footage in a framed "real world" card (never a full-bleed background), and attribution is recorded for every clip used. (Reworded per Phase 3 D-07.)
  3. Caption style, color theme and layout change between consecutive videos, drawn from the configured pool. Each video gets a cover/thumbnail frame.
  4. A render that fails any QA check blocks the upload and alerts the operator. The checks are: duration outside 62-88s (ffprobe), bad loudness, black or frozen frames, caption-audio drift, and wrong resolution.

**Plans:** 18/18 plans complete
Plans:
**Wave 1**

- [x] 03-01-PLAN.md — Writer plans the scenes: diagram data, 0-2 cutaway beats with stockQuery, cast emoji; lint enforces diagram numbers match narration (D-04) and cutaway rules (VID-02, VID-03)
- [x] 03-02-PLAN.md — QA gate between mix and upload (all D-18 checks, one free retry, block + alert + qa_failed, topic parked after 2 QA failures), the single migration 0003 for all Phase 3 tables/columns with running-job guards on openDb and `db migrate`, and the [BLOCKING] owner-approved live Turso migration (VID-06)

**Wave 2** *(blocked on Wave 1 completion, including the 03-02 live-migration checkpoint)*

- [x] 03-03-PLAN.md — Beats on a timeline: owner package check and install, beat ranges from caption indices, RenderProps v2 + WR-10, StyleSeed contract with DEFAULT_STYLE, emoji icon resolution, gl/jpeg/concurrency render config, per-beat Sequence skeleton (VID-02)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 03-04-PLAN.md — The spike look: ported 3D/2D kit, lite-3D island scenes with stickers, 2D labeled diagram with mini-Pip, error fallback, stroke captions, non-flat still test (VID-02)
- [x] 03-05-PLAN.md — Stock sources: Pexels/Pixabay/fake adapters, ranking, 24 h cache, guarded download, `pnpm eli5 stock search`, owner API keys (VID-03)

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 03-06-PLAN.md — All 4 diagram templates from beat data, 3D variants, Pip moods by role, PaperWipe transitions, stills of every scene type (VID-02)
- [x] 03-07-PLAN.md — Per-video style: config/style.yaml pools, contrast rule at load, seeded no-repeat topic-matched pick recorded per job, caption styles, settings, Pip props, camera presets (VID-04)
- [x] 03-08-PLAN.md — Cover card via renderStill on the shared bundle, YouTube thumbnail after processing (403 -> unsupported, never fatal) (VID-05)

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 03-09-PLAN.md — Stock stage with transcode and attribution rows, framed Cutaway card, description footage credits, fallback to the animated scene (VID-03)

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 03-10-PLAN.md — `pnpm eli5 bench` on a real-run fixture, Docker smoke, render-benchmark workflow + one real runner run, owner review of a verified full sample (all Phase 3 requirements)

**Wave 7 (gap closure, sequential: 03-11 → 03-12 → 03-13)** *(from 03-VERIFICATION CR-01 and 03-REVIEW WR-01/WR-05)*

- [x] 03-11-PLAN.md — CR-01: dead_air clamped to the speech window, drift end check always run, mid-video voice dropout regression test; VID-06 back to Complete (VID-06)
- [x] 03-12-PLAN.md — WR-05: real publisher refuses fake content providers unless allowFakeContent, stock.provider off, stock in startup log and docker-smoke guard (VID-06)
- [x] 03-13-PLAN.md — WR-01: 'rendered' jobs resumed by findRunning and blocked by the migration guard (VID-06)

**Wave 8 (gap closure: 03-14 → {03-15, 03-17} → 03-16 → 03-18)** *(from 03-VERIFICATION re-verification CR-02, CR-03 and 03-REVIEW WR-12/WR-13/IN-08)*

- [x] 03-14-PLAN.md — Migration 0004 (jobs.resumeAttempts, jobs.runMode), terminal needs_attention job status, 'interrupted' upload status, needs_attention outcome (exit 4) (VID-06)
- [x] 03-15-PLAN.md — CR-02: a resumed 'uploading'/'interrupted' upload is never re-posted; job ends needs_attention + alert, topic burned (VID-06)
- [x] 03-17-PLAN.md — WR-13: `pnpm eli5 job abandon <id>` (raw SQL, works with pending migrations, refuses uploading/posted) (VID-06)
- [x] 03-16-PLAN.md — CR-03: resume cap (2) with retirement + alert + fresh job, run-mode guard (no dry-run/fake/legacy job resumed by a real run), post-render throws settled in-run, QA_LOGIC_VERSION in QA inputSha (IN-08) (VID-06)
- [x] 03-18-PLAN.md — [BLOCKING] owner-approved live Turso apply of 0004 (VID-06)

**Research flag**: Measure render time on a 2-vCPU runner, and decide how diagram scenes are described in the script schema.

### Phase 4: Unattended YouTube Publishing

**Goal**: Every day, with no human involved, the scheduled pipeline publishes the configured number of videos to YouTube. It never double-posts, and the operator is told about every success and failure. (Core Value)
**Mode:** mvp
**Depends on**: Phase 2, Phase 3
**Requirements**: PUB-05, PUB-06, PUB-07, OPS-01, OPS-02, OPS-03, OPS-04, OPS-05, OPS-06, OPS-07, OPS-08
**Success Criteria** (what must be TRUE):

  1. A GitHub Actions cron in the private repo (off-the-hour, one run at a time) publishes YouTube Shorts every day without operator action. It starts at 1 video/day and steps up to 2/day automatically after the configured number of successful days.
  2. If a run is killed mid-upload and retried, the retry reconciles with YouTube first and never creates a duplicate. Each platform's state (pending -> uploading -> posted/failed) is saved before and after every API call. Platforms can be enabled or disabled individually in config. AI-disclosure flags are sent according to config and logged.
  3. The operator gets a Telegram/Discord message with the link for each published video and the stage of every failure. A heartbeat alert fires if nothing has been published in 24h.
  4. A retry workflow re-uploads a failed platform post from the 14-day MP4 artifact without re-rendering.
  5. A scheduled job refreshes OAuth tokens before they expire and alerts if a refresh fails. The state DB is exported nightly as a backup artifact. Each video's metadata log shows topic, hook, template, voice, theme, duration, fact-check score, cost and post IDs.

**Plans:** 11 plans (the roadmap's 3 themes, split for context budget: publish state machine + reconcile = 04-01, 04-03, 04-04; schedule, ramp, notifications, heartbeat = 04-02, 04-05, 04-06, 04-09; retry, token refresh, backups, metadata log = 04-07, 04-08, 04-09; owner live gates = 04-10, 04-11)
Plans:
**Wave 1**

- [ ] 04-01-PLAN.md — Reconcile-first upload state machine (D-01..D-06, WR-14), upload_pending (exit 5), the single migration 0005 with all Phase 4 schema [BLOCKING local apply] (PUB-05)
- [ ] 04-02-PLAN.md — Telegram notifier (fetch, HTML escaping, redaction, never throws) + composite with console, `notify test`, SETUP step 8 (OPS-03)

**Wave 2** *(blocked on Wave 1 completion)*

- [ ] 04-03-PLAN.md — Real YouTube: job-id tag + description marker, publish-error classification, findExisting via uploads playlist, publishAt, `youtube find` / `youtube recent` (PUB-05)
- [ ] 04-04-PLAN.md — Per-platform enable flags (fail closed), AI-disclosure sentJson, CR-03 missing job dir guard (PUB-06, PUB-07)

**Wave 3** *(blocked on Wave 2 completion)*

- [ ] 04-05-PLAN.md — Slots, ramp 1->2/day and back, catch-up, DB lease (WR-02), `slot plan` / `publish --slot` (OPS-01, OPS-02)

**Wave 4** *(blocked on Wave 3 completion)*

- [ ] 04-06-PLAN.md — publish.yml (off-hour crons, queue max, gating plan job), CI scripts, config/actions.yaml, 14-day video artifact (OPS-01, OPS-05)

**Wave 5** *(blocked on Wave 4 completion)*

- [ ] 04-07-PLAN.md — video_log with cost and fact-check score, `pnpm eli5 log`, short-form Telegram success message (OPS-06, OPS-03)

**Wave 6** *(blocked on Wave 5 completion)*

- [ ] 04-08-PLAN.md — Retry from artifact: publishUpload, `upload retry` / `upload pending`, pending pass in scheduled runs, retry-upload.yml (OPS-05, PUB-05)

**Wave 7** *(blocked on Wave 6 completion)*

- [ ] 04-09-PLAN.md — Heartbeat, daily token health, nightly DB backup workflows + restore docs (OPS-04, OPS-07, OPS-08)

**Wave 8** *(blocked on Wave 7 completion)*

- [ ] 04-10-PLAN.md — [BLOCKING] owner: Telegram bot + Actions secrets, live Turso 0005 apply, safety variables, push (checkpoints)

**Wave 9** *(blocked on Wave 8 completion)*

- [ ] 04-11-PLAN.md — Owner live verification: unlisted read-back, lookup visibility, Actions publish/retry/cron runs, unattended switches (checkpoints)
**Research flag**: Standard patterns. Confirm the YouTube visibility behavior found in Phase 1 before going public.

### Phase 5: Affiliate Link Hub

**Goal**: Each video points viewers to a relevant affiliate product through a link-in-bio hub, with the required disclosures.
**Mode:** mvp
**Depends on**: Phase 4
**Requirements**: MON-01, MON-02, MON-03
**Success Criteria** (what must be TRUE):

  1. A static link-in-bio page on GitHub Pages lists the affiliate links and rebuilds automatically when the config changes.
  2. Each published video's topic is matched to a relevant product from the catalog. That product appears on the hub, and the description carries a "link in bio" call to action.
  3. Every description that uses an affiliate link includes the required disclosure text.

**Plans**: TBD (target 1-2)
**UI hint**: yes
**Research flag**: Standard patterns.

### Phase 6: TikTok and Meta Publishing

**Goal**: The same daily videos are published to TikTok, Instagram Reels and Facebook Reels, with the same idempotency guarantees as YouTube, as each platform's approval lands.
**Mode:** mvp
**Depends on**: Phase 4. Also blocked by the TikTok Direct Post audit (submitted in this phase once the SET-03 consent page exists; app/sandbox prepared in Phase 1).
**Requirements**: PUB-02, PUB-03, PUB-04, SET-03
**Success Criteria** (what must be TRUE):

  1. Videos upload to TikTok via FILE_UPLOAD, respecting `creator_info` constraints. They post as SELF_ONLY before the audit and public once the audit passes, with no code change.
  2. Videos publish to Instagram Reels (Graph API resumable upload) and Facebook Page Reels using the Page token, and their post IDs are recorded in the state DB.
  3. A hosted consent/privacy page meets the TikTok audit UX requirements: privacy-level choice and content disclosure.
  4. A failure on TikTok or Meta never blocks or re-posts the YouTube upload, and the operator gets per-platform links or failures.

**Plans**: TBD (target 2: TikTok uploader and consent page; Meta IG/FB Reels uploader)
**UI hint**: yes
**Research flag**: Needs research on TikTok audit UX and AI-content rules (check Creator Rewards eligibility before setting `is_aigc`), and on whether Meta Standard Access is enough to publish to your own accounts.

## Progress

**Execution Order:**
Phases execute in numeric order: 1 -> 2 -> 3 -> 4 -> 5 -> 6 (Phase 3 can overlap Phase 2).

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Walking Skeleton and Long-Lead Setup | 7/7 | Complete    | 2026-12-02 |
| 2. Content and Voice Quality | 5/5 | Complete    | 2026-12-03 |
| 3. Visual Differentiation and QA Gate | 18/18 | Complete    | 2026-12-14 |
| 4. Unattended YouTube Publishing | 0/11 | Planned | - |
| 5. Affiliate Link Hub | 0/TBD | Not started | - |
| 6. TikTok and Meta Publishing | 0/TBD | Not started | - |
