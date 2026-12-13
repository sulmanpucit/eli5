---
gsd_state_version: 1.0
milestone: v1.0
milestone_name: milestone
status: executing
stopped_at: Completed 03-18-PLAN.md
last_updated: "2026-12-13T19:46:59.888Z"
last_activity: 2026-12-13
progress:
  total_phases: 6
  completed_phases: 2
  total_plans: 30
  completed_plans: 30
  percent: 33
---

# Project State

## Project Reference

See: .planning/PROJECT.md (updated 2026-10-29)

**Core value:** Every day, without human involvement, at least one accurate, original, monetization-eligible ELI5 video gets published reliably. Generate -> verify -> render -> upload to YouTube must work.
**Current focus:** Phase 03 — visual-differentiation-and-qa-gate

## Current Position

Phase: 03 (visual-differentiation-and-qa-gate) — EXECUTING (gap closure 03-14..03-18)
Plan: 18 of 18 complete
Status: Gap closure plans executed — next: phase verification
Last activity: 2026-12-13 -- Completed 03-16 (CR-03 resume cap + in-run post-render settlement, WR-12 run-mode guard, IN-08 QA logic version)

Progress: [██░░░░░░░░] 17% (1 of 6 phases)

## Performance Metrics

**Velocity:**

- Total plans completed: 12
- Average duration: -
- Total execution time: 0.0 hours

**By Phase:**

| Phase | Plans | Total | Avg/Plan |
|-------|-------|-------|----------|
| 1 | 7 | - | - |
| 02 | 5 | - | - |

**Recent Trend:**

- Last 5 plans: -
- Trend: -

*Updated after each plan completion*
| Phase 01 P01 | 10min | 2 tasks | 37 files |
| Phase 01 P02 | 12 min | 3 tasks | 35 files |
| Phase 01 P03 | 16 min | 3 tasks | 35 files |
| Phase 01 P04 | 25 min | 3 tasks | 23 files |
| Phase 01 P05 | 8 min | 3 tasks | 14 files |
| Phase 01 P06 | 20 min | 2 tasks | 10 files |
| Phase 02 P01 | 21min | 3 tasks | 55 files |
| Phase 02 P02 | 61min | 3 tasks | 41 files |
| Phase 02 P03 | multi-session | 3 tasks | 41 files |
| Phase 02 P04 | multi-session | 3 tasks | 40 files |
| Phase 02 P05 | multi-session | 2 tasks | 5 files |
| Phase 03 P11 | 30min | 2 tasks | 3 files |
| Phase 03 P12 | 20 min | 3 tasks | 14 files |
| Phase 03 P13 | 20min | 1 tasks | 4 files |
| Phase 03 P14 | 27 min | 2 tasks | 8 files |
| Phase 03 P15 | 15 min | 1 tasks | 3 files |
| Phase 03 P17 | 15 min | 2 tasks | 4 files |
| Phase 03 P16 | 35min | 2 tasks | 4 files |

## Accumulated Context

### Decisions

Decisions are logged in PROJECT.md Key Decisions table.
Recent decisions affecting current work:

- [Roadmap]: Vertical MVP. Phase 1 delivers a crude end-to-end slice through a private YouTube upload, locally and in Docker.
- [Roadmap]: Long-lead paperwork (Google OAuth "In production", TikTok audit, Meta review) starts in Phase 1.
- [Roadmap]: TikTok/Meta comes last (Phase 6) because it is gated on external approvals. YouTube publishing with idempotency comes first (Phase 4).
- [Phase 01]: msedge-tts install script denied via allowBuilds; only esbuild runs install scripts
- [Phase 01]: RenderProps.audioFile schema rejects URLs, absolute paths and '..' (T-01-03)
- [Phase 01]: AppConfig nested defaults use zod 4 .prefault() so sub-schema defaults apply from {}
- [Phase 01]: Root eli5 script runs tsx apps/pipeline/src/cli.ts directly (pnpm --filter exec collapsed exit codes to 1)
- [Phase 01]: Webpack resolve.extensionAlias maps .js to .ts for @eli5/core in render bundle and Remotion Studio
- [Phase 01]: Kill switch is read from process.env at call time, checked twice per upload, and any unparseable value means ON
- [Phase 01]: Non-upload stage errors leave the job running so the next run resumes it; upload failures mark the job failed
- [Phase 01]: LlmOutputError/TtsError live in @eli5/core; verifier errors are checkpointed as failed checks, writer errors reject the topic
- [Phase 01]: Default Edge voice en-US-AndrewMultilingualNeural; Anthropic writer claude-haiku-5-5 (low), verifier claude-sonnet-5-5 (high)
- [Phase 01 / 2026-12-01]: Owner rejected the Phase 1 gradient+captions look after the first private upload. Direction approved: original flat-vector, mascot-led ("Pip") animated scenes, word-synced, palette/caption/layout varied per video (research: .planning/research/video-quality/, prototype branch worktree-agent-afe41b2d4a54b7cd9).
- [Phase 01 / 2026-12-01]: Narration = simple words (grade ~2-4 vocabulary, banned-jargon list, everyday analogies) in an adult/teen curious tone, NOT addressed to children; channel stays "not made for kids" (D-02 kept).
- [Phase 01 / 2026-12-01]: Sequencing: finish Phase 1 (unlisted test deferred), then script rewrite + animated-scene build come next, before anything else. Uploads stay private until the new look ships.
- [Phase 01 / 2026-12-02]: Voice = ElevenLabs Eleven v4 voice "Chris" (owner also tried Eric and Daniel, came back to Chris; Daniel too slow, 89-94 s) via fal.ai (endpoint elevenlabs/tts/eleven-v4, env FAL_KEY, timestamps:true returns character-level timings that fold 1:1 into words; ~$0.08/1k chars, about $0.09/video; fal model page licenseType commercial). Edge stays as free fallback. Prototype B (AI images + overlays) dropped by owner; Prototype A (3D) is the visual direction.
- [Phase 01 / 2026-12-02]: Background music = instrumental beds generated with fal.ai elevenlabs/music/v2 (force_instrumental, licenseType commercial, ~$0.60/min billed per started minute). Owner picked the 'gentle electronic' style (soft synth plucks, mellow lo-fi beat, ~100 BPM). Mix: music ~17 dB under the voice (pre-duck), sidechain ducking under speech, 0.8 s fade-in / 3 s fade-out, final loudnorm -14 LUFS / -1.5 dBTP. Plan a rotating library of ~10 beds in this style.
- [Phase 01]: Plan 01-05: YouTube title trimmed to 92 chars so ' #Shorts' always survives the 100-char limit
- [Phase 01]: Plan 01-05: privacy mismatch on read-back is a warn, not a failure (video already exists)
- [Phase 01]: Docker image installs and runs as non-root node (pnpm 12 writes 0600 workspace state); Chrome baked into /app/node_modules/.remotion
- [Phase 01]: ELI5_CONFIG_FILE replaces config/local.yaml as the overlay; Docker real mode ships it via the eli5-smoke-config named volume
- [Phase 02]: Plan 02-01: lint.<key> runs before every fact-check; lint errors left after pipeline.maxLintRevisions (2) reject the topic with 'lint: <codes>'
- [Phase 02]: Plan 02-01: jargon.yaml is the single word-list source for script.md, factcheck.md and lintScript; prompts render per call and promptVersion hashes the rendered text
- [Phase 02]: Plan 02-01: runStage inputSha (sha256Json of the upstream script) re-runs cached lint/factcheck when the script changes (WR-04)
- [Phase 02]: Plan 02-02: owner kept seeds.json as is (keep-all); life-025 kid-directed seed may fail lint and burn one attempt
- [Phase 02]: Plan 02-02: candidate gating stages topic.cN/dedupe.cN/safety.cN run before variation.tN; safety fails closed
- [Phase 02 / 2026-12-02]: Plan 02-03: owner chose Chris speed after listening to samples in ~/Desktop/TinyBigQuestions-speed-samples/: audio.speed engine atempo, factor 1.06, nudgeBand 0.02 (duration nudge allowed). No rubberband needed (D-05).
- [Phase 02 / 2026-12-02]: Plan 02-04: 8 YouTube Audio Library tracks (no attribution) committed; repo must stay private or music/ leaves git
- [Phase 02 / 2026-12-02]: Plan 02-04: default.yaml keeps music.provider fake; real runs use library (-14 LUFS master, alimiter -2 dBFS)
- [Phase 02]: Plan 02-05: Phase 2 live run published private t_xFJm4DOO8 (sci-002), -14.7 LUFS, 68.9 s, about 0.25 USD; owner verdict pending
- [Phase 03]: CR-01 (03-11): dead_air clamps silences to the last caption end; drift end check always decides, even below minOnsets
- [Phase 03]: WR-05: real publisher + any fake content provider refuses to start (ConfigError before openJob) unless pipeline.allowFakeContent / ELI5_ALLOW_FAKE_CONTENT=1
- [Phase 03]: stock.provider off is the keyless real-run setting: cutaways skipped quietly (D-10)
- [Phase 03]: 'rendered' is a non-terminal job status: auto-resumed and blocks pending migrations like 'running' (WR-01)
- [Phase 03]: 03-14: Migration 0004 (generated, additive) adds jobs.resumeAttempts/runMode; legacy rows get runMode NULL (fail closed for publishing resumes)
- [Phase 03]: 03-14: needs_attention is a terminal job status and run outcome (exit 4); upload status interrupted; findRunning unchanged
- [Phase 03]: 03-15: CR-02 closed fail-closed: an 'uploading'/'interrupted' upload row is never re-posted; job ends needs_attention + error alert, topic burned; no YouTube reconciliation, no --force-republish
- [Phase 03]: 03-17: pnpm eli5 job abandon <id> uses raw libSQL + pre-0004 columns (never migrates), refuses uploading/posted uploads; unblocks the migration guard without --force (WR-13)
- [Phase 03]: 03-16: automatic resumes capped at MAX_AUTO_RESUMES=2; the 3rd pick-up retires the job (settled by its upload row) and the same run starts a fresh job; explicit --job is never capped
- [Phase 03]: 03-16: publishing runs never resume dry_run, fake_publisher or legacy (null runMode) jobs: auto path retires them, --job refuses with JobNotResumableError before any state write
- [Phase 03]: 03-16: every non-SimulatedCrash error after render is settled in-run (posted->published, uploading/interrupted->needs_attention, else failed + alert); a runQa exception is 'failed', not 'qa_failed'
- [Phase 03]: 03-16: post-render failures count with qa_failed against qa.maxQaFailuresPerTopic (park reason failure_parked); QA_LOGIC_VERSION (2) is in the qa inputSha

### Phase 2 live run

- 2026-12-03, job j_20261203095426_0ee289 (owner said "go"): video **t_xFJm4DOO8** (https://youtu.be/t_xFJm4DOO8), read-back privacyStatus=private, containsSyntheticMedia=true. Topic sci-002 "Why is the ocean salty?" (life-001 rejected on writer max_tokens, hist-001 rejected after 2 failed fact-checks). Duration 68.9 s, integrated -14.7 LUFS (0.2 LU outside the -14 +/- 0.5 band), true peak -1.8 dBTP, fal cost $0.085 (1 generation, Chris), speed 1.06 atempo, 3.06 words/s after speed-up, music track yt-al-003 "Lights" (Patrick Patrikios), captions 211/211 words. Total spend about $0.25. Desktop copy ~/Desktop/TinyBigQuestions-phase2-sci-002.mp4. Owner verdict 2026-12-03: approved ("looks good to me"). Follow-ups (loudness -14.7, mono AAC, writer max_tokens, script repetition/loose claims, double hook on first frame) carried to later phases.

### Pending Todos

- [Phase 2 close / 2026-12-03]: Owner closed Phase 2 with real-voice confirmation deferred. On the next real private run, confirm the review fixes on real Chris: stereo AAC, -14 +/- 0.5 LUFS, true peak <= -1.5 dBTP. Optional follow-up: per-job resume-attempt cap (needs jobs.attempts migration).

- [Phase 2 / 02-05]: Owner approved the live video 2026-12-03. Loudness, mono, writer max_tokens and double hook fixed in review (8e74437..702fa8c). Still open: script near-repeat lines and loose fact-check claims (fact-check strictness).

- [Phase 2 / 02-04]: Music heard under Chris in the live video ("Lights") and approved by owner 2026-12-03; remaining 7 tracks not individually listened to.

### Blockers/Concerns

- [Phase 6]: Blocked by the TikTok app audit and Meta app review. Both must be submitted during Phase 1.
- [Phase 1 -> Phase 4]: Unverified-app privacy still open. Two live uploads requested private and YouTube read back privacyStatus=private, madeForKids=false (vzQbme4Ox7I host, 88PdeGxipSc Docker). The unlisted test was deferred by the owner (2026-12-01) until the new visuals ship; run `ELI5_YOUTUBE_PRIVACY=unlisted pnpm eli5 run` before Phase 4 public publishing. The two private test videos may be deleted in Studio.
- [Phase 2]: Edge-TTS is flaky, not just possibly blocked: 2 of 4 real-provider runs on 2026-12-01 failed with "Stream closed before the synthesis completed (no turn.end)" (host e2e leak run and the first Docker run); the resumed run succeeded. The Azure F0 fallback (TTS chain) is required before unattended daily runs.
- [Phase 3]: Render cost. 2026-12-01 real runs: host macOS 12-core rendered 79.6 s (2,388 frames) in 63 s; Docker (native arm64, 8 CPUs, no GPU) rendered 64.7 s (1,941 frames) in 318 s plus 33 s bundle, about 6 fps for the plain gradient look. Linux headless Chrome without a GPU is about 5x slower; a 2-vCPU Actions runner will be slower still and animated scenes heavier. Benchmark with `--cpus=2` and apply the perf rules in .planning/research/video-quality/architecture.md (jpeg frames, no text-shadow/filters, concurrency) before committing to GitHub Actions.
- [Phase 4]: From 01-REVIEW.md, deferred by owner 2026-12-02: CR-01 (failed/interrupted upload never retried; job set rendered + topic used before upload), CR-03 (absolute job dirs in shared Turso break cross-environment resume Mac/Docker/Actions), WR-01 ('uploading' marker unchecked, no upload retry -> duplicate risk), WR-02 (no lock: two processes can resume and publish the same job). These are Phase 4 success criterion 2.
- [Phase 2]: From 01-REVIEW.md, deferred into the script rewrite: WR-04 (cached stages not chained; stale fact-check can approve a regenerated script), WR-05 (revision call lacks the previous script), WR-06 (no 62-88 s length enforcement; word count trusted from the model). WR-10 (render.fps/captions config ignored by the video) goes with Phase 3.
- [Phase 6]: TikTok Creator Rewards eligibility for AI-voiced content is unverified. Hold `is_aigc` until checked.

## Deferred Items

| Category | Item | Status | Deferred At |
|----------|------|--------|-------------|
| Setup | TikTok developer app + sandbox (SETUP.md step 6) | Deferred by owner: YouTube only for now | Phase 1 / 2026-12-01 |
| Setup | Meta app, IG/FB connection (SETUP.md step 7) | Deferred by owner: YouTube only for now | Phase 1 / 2026-12-01 |
| Setup | Telegram/Discord notifications (SETUP.md step 8) | Deferred by owner | Phase 1 / 2026-12-01 |
| Test | Unlisted YouTube upload privacy test | Deferred until new visuals ship; required before Phase 4 | Phase 1 / 2026-12-01 |

## Session Continuity

Last session: 2026-12-13T19:46:59.879Z
Stopped at: Completed 03-16-PLAN.md
Resume file: None
