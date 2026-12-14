# Requirements: ELI5 Shorts Engine

**Defined:** 2026-10-29
**Core Value:** Every day, without human involvement, at least one accurate, original, monetization-eligible ELI5 video gets published reliably. Generate → verify → render → upload to YouTube must work.

"Operator" = the channel owner (the user). "Viewer" = audience on a platform.

## v1 Requirements

### Foundation (FND)

- [x] **FND-01**: Operator can run the full pipeline locally with one CLI command (`pnpm eli5 run`; `pnpm pipeline` is a reserved pnpm 11+ command) using fake adapters and no API keys
- [x] **FND-02**: Every external service (topic source, LLM, TTS, stock media, music, uploaders, notifier) sits behind an interface and the implementation is chosen in config
- [x] **FND-03**: Each pipeline stage checkpoints its output so a failed run can resume from the last completed stage without redoing paid steps
- [x] **FND-04**: Pipeline state (topics, jobs, per-platform post status, metadata log) lives in Turso (libSQL), with a local `file:` DB for dev/tests
- [x] **FND-05**: OAuth tokens are stored AES-GCM-encrypted in the state DB and refreshed or rotated automatically
- [x] **FND-06**: Operator can switch on dry-run mode (everything except upload) and a kill switch (halts all publishing) with one config/secret flip
- [x] **FND-07**: Pipeline runs in a Docker image (Node 24, Chrome Headless Shell, fonts) that works the same locally, in GitHub Actions and on a VPS

### Content (CONT)

- [x] **CONT-01**: Pipeline picks the next unused topic from the committed, owner-edited seed file (`seeds/seeds.json`), rotating categories, and never repeats a used topic (exact or near-duplicate)
- [x] **CONT-02**: Topics touching medical/legal/financial advice, politics, NSFW or tragedy are rejected before any script is written (curiosity about how the body works is allowed)
- [x] **CONT-03**: LLM (`claude-haiku-5-5` by default) writes an original structured script: hook, simple explanation, analogy, diagram-scene cues, closing line
- [x] **CONT-04**: A different, stronger model (`claude-sonnet-5-5` by default) fact-checks every claim; scripts below the accuracy/safety threshold are discarded and another topic is tried (bounded retries)
- [x] **CONT-05**: Pipeline generates per-platform metadata: title (the question), description (summary, music credit when required, AI-voice line, 3-5 hashtags) within each platform's limits
- [x] **CONT-06**: Scripts vary in hook style, structure order and analogy world; the same combination never repeats within the last 5 videos

### Voice & Audio (AUD)

- [x] **AUD-01**: Voiceover is ElevenLabs v4 voice Chris via fal.ai; on failure, bounded retry, then the slot is skipped and the operator alerted (Edge TTS is dev/test only)
- [x] **AUD-02**: Word-level timings come from the fal.ai response (character timings folded into words), asserted 1:1 against the script and normalized to `@remotion/captions` format; no whisper.cpp fallback
- [x] **AUD-03**: Final audio duration is enforced to 62-88s (target 70-78s); out-of-range scripts are tightened/extended, re-checked and re-voiced (bounded)
- [x] **AUD-04**: A YouTube Audio Library music bed is mixed under the voice (about 17 dB under, sidechain ducking, fades); the final mix is -14 LUFS / -1.5 dBTP with a gentle limiter
- [x] **AUD-05**: One configured channel voice (Chris) is used for every video; a voice pool is possible in config but there is no rotation

### Video & Visuals (VID)

- [x] **VID-01**: Remotion renders a 1080×1920 H.264 MP4 with word-by-word animated captions synced to the voice
- [x] **VID-02**: Scripts can call for at least 4 diagram scene types (e.g. labeled diagram, process flow, comparison, scale/zoom), rendered as Remotion motion graphics
- [x] **VID-03**: Relevant free stock footage (Pexels/Pixabay) is fetched for script-selected cutaway beats (0-2 per video, shown as framed "real world" cutaway cards, never full-bleed backgrounds), with attribution logged (reworded 2026-12-05 per Phase 3 D-07)
- [x] **VID-04**: Caption styles, color themes and layout vary per video from a configured pool
- [x] **VID-05**: A cover/thumbnail frame is generated per video and attached where the platform supports it
- [x] **VID-06**: Automated QA gate checks each rendered MP4 (duration 62–88s via ffprobe, loudness, black/frozen frames, caption-audio sync, resolution) before publishing; failures block upload and alert

### Publishing (PUB)

- [x] **PUB-01**: Video uploads to YouTube Shorts via YouTube Data API v3 with `selfDeclaredMadeForKids=false` and configured visibility
- [ ] **PUB-02**: Video uploads to TikTok via Content Posting API (FILE_UPLOAD), respecting `creator_info` constraints; works in SELF_ONLY mode before audit and public after
- [ ] **PUB-03**: Video uploads to Instagram Reels via Meta Graph API resumable upload
- [ ] **PUB-04**: Video uploads to Facebook Page Reels via the Reels publishing API
- [ ] **PUB-05**: Each platform's state moves pending → uploading → posted/failed and is saved before and after each API call; a retry first checks the platform for an existing post and never re-posts to a platform that already succeeded
- [ ] **PUB-06**: AI-disclosure flags (`containsSyntheticMedia`, `is_aigc`, `is_ai_generated`) are set per platform from config, and what was sent is logged
- [ ] **PUB-07**: Each platform can be enabled/disabled independently in config (so TikTok/Meta can wait for approval without blocking YouTube)

### Operations (OPS)

- [ ] **OPS-01**: A GitHub Actions scheduled workflow (private repo, off-the-hour cron, one run at a time) produces and publishes the configured number of videos per day
- [ ] **OPS-02**: Warm-up ramp: starts at 1 video/day and automatically steps up to 2/day after a configured number of successful days
- [ ] **OPS-03**: Operator gets a Telegram/Discord message with each published link per platform and every failure with its stage
- [ ] **OPS-04**: Heartbeat alert fires if nothing was published in the last 24h (catches dropped or disabled schedules)
- [ ] **OPS-05**: Rendered MP4s are kept as Actions artifacts (14 days), and a retry workflow re-attempts failed platform uploads without re-rendering
- [ ] **OPS-06**: Per-video metadata log stores topic, hook type, template, voice, theme, duration, fact-check score, cost estimate and post IDs
- [ ] **OPS-07**: A scheduled job refreshes all OAuth tokens before expiry and alerts if a refresh fails
- [ ] **OPS-08**: State DB is exported nightly as a backup artifact

### Monetization (MON)

- [ ] **MON-01**: A static link-in-bio hub page (GitHub Pages) lists affiliate links and is regenerated from config
- [ ] **MON-02**: Pipeline matches each video's topic to a relevant affiliate product from a configured catalog and adds it to the hub + description ("link in bio" CTA)
- [ ] **MON-03**: Descriptions include required affiliate disclosure text when an affiliate link is used

### Setup (SET)

- [x] **SET-01**: Step-by-step setup guide covers creating accounts/dev apps: Google Cloud OAuth app set to "In production", TikTok developer app + scopes + sandbox (audit submission deferred to Phase 6 with SET-03), Meta app (FB Page + IG Business) connected to own accounts + token test (app review not required for own accounts), Turso, Telegram/Discord bot, GitHub secrets
- [x] **SET-02**: A one-time local OAuth helper CLI lets the operator authorize each platform and stores encrypted tokens in the DB
- [ ] **SET-03**: Minimal hosted consent/privacy page that meets TikTok audit UX requirements (privacy level choice, content disclosure)

## v2 Requirements

### Sources

- **SRC-01**: Reddit r/explainlikeimfive topic adapter (once Reddit API access is approved)
- **SRC-02**: Trending-topic signals (Google Trends etc.) to rank topic bank

### Growth & Analytics

- **ANL-01**: Pull per-video views/retention from platform analytics APIs
- **ANL-02**: Topic/hook/template selection weighted by past performance
- **ANL-03**: A/B test hooks and thumbnails

### Platforms

- **PLT-01**: X, Pinterest, Snapchat Spotlight uploaders
- **PLT-02**: Multi-language versions (translated script + voice)

### Quality

- **QLT-01**: Premium voice (ElevenLabs) as default once revenue covers cost
- **QLT-02**: Verified source citations attached to each script
- **QLT-03**: AI-generated images per scene

## Out of Scope

| Feature | Reason |
|---------|--------|
| Verbatim Reddit posts/comments or "Reddit story" videos | Rights/ToS risk; reused-content demonetization |
| Human approval step | User wants full automation; covered by the fact-check + QA gate + kill switch |
| Running on the user's Mac | User requirement; cloud only |
| OpenAI TTS adapter | Shuts down 2027-01-06 |
| Public video hosting (R2/S3) | All platforms accept direct file upload |
| Admin dashboard/web UI | Notifications + logs are enough for v1 |
| Per-video clickable affiliate links in captions | Not clickable on Shorts/TikTok/IG; link-in-bio instead |
| Sponsorship management tooling | Later, once there's an audience |
| Paid stock footage | Budget near $0 |

## Traceability

| Requirement | Phase | Status |
|-------------|-------|--------|
| FND-01 | Phase 1 | Complete |
| FND-02 | Phase 1 | Complete |
| FND-03 | Phase 1 | Complete |
| FND-04 | Phase 1 | Complete |
| FND-05 | Phase 1 | Complete |
| FND-06 | Phase 1 | Complete |
| FND-07 | Phase 1 | Complete |
| CONT-01 | Phase 2 | Complete |
| CONT-02 | Phase 2 | Complete |
| CONT-03 | Phase 1 | Complete |
| CONT-04 | Phase 1 | Complete |
| CONT-05 | Phase 2 | Complete |
| CONT-06 | Phase 2 | Complete |
| AUD-01 | Phase 2 | Complete |
| AUD-02 | Phase 2 | Complete |
| AUD-03 | Phase 2 | Complete |
| AUD-04 | Phase 2 | Complete |
| AUD-05 | Phase 2 | Complete |
| VID-01 | Phase 1 | Complete |
| VID-02 | Phase 3 | Complete |
| VID-03 | Phase 3 | Complete |
| VID-04 | Phase 3 | Complete |
| VID-05 | Phase 3 | Complete |
| VID-06 | Phase 3 | Complete |
| PUB-01 | Phase 1 | Complete |
| PUB-02 | Phase 6 | Pending |
| PUB-03 | Phase 6 | Pending |
| PUB-04 | Phase 6 | Pending |
| PUB-05 | Phase 4 | Pending |
| PUB-06 | Phase 4 | Pending |
| PUB-07 | Phase 4 | Pending |
| OPS-01 | Phase 4 | Pending |
| OPS-02 | Phase 4 | Pending |
| OPS-03 | Phase 4 | Pending |
| OPS-04 | Phase 4 | Pending |
| OPS-05 | Phase 4 | Pending |
| OPS-06 | Phase 4 | Pending |
| OPS-07 | Phase 4 | Pending |
| OPS-08 | Phase 4 | Pending |
| MON-01 | Phase 5 | Pending |
| MON-02 | Phase 5 | Pending |
| MON-03 | Phase 5 | Pending |
| SET-01 | Phase 1 | Complete |
| SET-02 | Phase 1 | Complete |
| SET-03 | Phase 6 | Pending |

**Coverage:**

- v1 requirements: 45 total
- Mapped to phases: 45
- Unmapped: 0

---
*Requirements defined: 2026-10-29*
*Last updated: 2026-12-09 after 03-11 gap closure (VID-06 Complete again: CR-01 dead-air clamp and always-on drift end check, with regression test). Earlier: 2026-12-09 after phase 3 verification (VID-02, VID-04 complete; VID-06 back to Pending until CR-01 dead-air/drift gap is closed; VID-03 waits on stock keys, VID-05 on a live thumbnail set). Earlier: 2026-12-02 after Phase 2 owner decisions (CONT-01/02/05/06 and AUD-01..05 reworded: seeds only, Chris via fal.ai with retry-then-skip, fal timings without whisper, YouTube Audio Library music at -14 LUFS, single voice)*
