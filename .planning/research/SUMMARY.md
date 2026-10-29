# Research Summary — ELI5 Shorts Engine

**Synthesized from:** STACK.md, FEATURES.md, ARCHITECTURE.md, PITFALLS.md (+ PROJECT.md)
**Date:** 2026-10-29
**Overall confidence:** MEDIUM-HIGH

## Executive Summary

This is a batch pipeline, not a web app: one TypeScript CLI that runs checkpointed stages (topic → safety filter → script → fact-check → TTS + word timings → captions → visual plan → stock fetch → Remotion render → QA gate → per-platform publish). Every external service sits behind a port/adapter so providers can be swapped through config. It runs as a Docker image on a private-repo GitHub Actions cron, and the same image can move to a VPS later.

The standard faceless pipeline (topic → LLM script → TTS → stock clip → karaoke captions → auto-post) is what YouTube's July 2025 "inauthentic content" policy (judged per channel across roughly the last 30 uploads) and TikTok/Meta originality rules now demonetize. So **diagram scenes, a variation engine and a claim-level fact-check are core v1 scope, not polish.**

The main risks are silent failures:
- The YouTube OAuth app is left in "Testing", so the refresh token dies on day 8.
- A lost upload response gets retried and the video is posted twice.
- Edge-TTS (unofficial endpoint) breaks.
- A hallucinated fact is auto-published.
- The scheduled run is dropped or disabled.

Mitigations: write state before each upload and check the platform before any retry (write-ahead state + reconcile-before-retry), a TTS fallback chain, a stronger-model verifier, a kill switch, and a heartbeat alert. The TikTok audit and Meta app review take a long time, so their applications start in Phase 1.

## Key Decisions

### D1 — State store: Turso (libSQL) via `@libsql/client` + `drizzle-orm`
Local dev and tests use a `file:` URL. Chosen over a git `state` branch because:
- **Idempotency:** each platform's post ID is saved durably in one atomic round trip. A git write is commit, rebase, push, retry, which reopens the duplicate-post window.
- **Tokens:** an `oauth_tokens` table encrypted with AES-GCM (one key in GitHub Secrets) handles rotating TikTok/IG/Google refresh tokens. The git option would need a repo PAT with secrets-write access just to save rotated tokens.
- **Cost and safety:** the free tier is far more than this needs, there are no rebase conflicts, and concurrent runs are safe.
- **Mitigation:** a nightly state export to an Actions artifact gives a backup.
- **Fallback:** the git branch is documented as a fallback only.

### Other resolutions
- **Node 24 LTS**, TypeScript 6.0.x, Remotion 4.0.539 with all `@remotion/*` packages pinned to the same version.
- **Instagram token:** the Facebook-Login Page token (doesn't expire, and FB Reels needs a Page anyway).
- **TTS chain:** Edge-TTS (`msedge-tts`) → Azure Speech F0 (same voices) → alert. ElevenLabs is the paid upgrade. **No OpenAI TTS** (shuts down 2027-01-06).
- **Caption timing:** from the voice provider's word timings, with whisper.cpp (`@remotion/install-whisper-cpp`) as the fallback. Everything is normalized to the `@remotion/captions` `Caption[]` format.
- **Fact-check independence:** a different model, because `temperature` is gone from the API. `claude-haiku-5-5` writes; `claude-sonnet-5-5` verifies individual claims.

## Corrections to PROJECT.md assumptions

| Area | Assumption | Correction |
|---|---|---|
| Topic source | Reddit API | Self-service Reddit API keys ended 2025-11-11. The default is an LLM topic bank plus a committed seed list; Reddit becomes an optional adapter. |
| LLM | Haiku 4.5 | Haiku 4.5 is legacy; use `claude-haiku-5-5`, with the model id in config. |
| TTS | OpenAI TTS as an upgrade | Deprecated; use ElevenLabs or Azure instead. |
| Length | 61–90s | Hard window of **62–88s** (FB Reels cap is 90s, TikTok Rewards needs >60s). Measure after TTS and again with ffprobe after render. |
| Hosting | Public URL may be needed | Meta (resumable) and TikTok (FILE_UPLOAD) accept the file directly. Keep the MP4 as a 14-day Actions artifact for retries. |
| YouTube OAuth | — | Set the consent screen to **"In production"** before creating the refresh token, or it expires after 7 days. |
| Repo | — | Must be **private**: public repos get the schedule auto-disabled after 60 days and expose logs. |
| Kids flag | — | Always send `selfDeclaredMadeForKids=false`. |
| Monetization | Diagrams nice-to-have | Diagrams and variation are core (YPP inauthentic-content policy). |
| AI disclosure | — | Configurable `containsSyntheticMedia` / `is_aigc` / `is_ai_generated`; log what was sent. |
| Affiliate links | In descriptions | Not clickable on Shorts/TikTok/IG captions; use a link-in-bio hub. |
| YouTube quota | Constraint | Not a constraint (~100 uploads/day bucket). Docs conflict on unverified uploads being forced private; test early with an unlisted upload. |

## Suggested Phases (8)

1. **Foundation, state, long-lead paperwork:**
   - pnpm workspace, zod schemas, ports and fake adapters, Turso store, notifier, Docker + CI skeleton, kill switch, dry-run mode
   - switch the Google OAuth app to Production; submit the TikTok audit and Meta app review
2. **Content engine:** topic bank, dedupe, safety filter, structured script, claim-level fact-check, metadata.
3. **Voice and captions:** TTS fallback chain, word timings with the whisper fallback, a duration loop that enforces 62–88s, a canary check.
4. **Render and visual differentiation** (can run in parallel with Phase 3 once the render-props schema is fixed): Remotion composition, at least 4 diagram types, variation engine, stock footage, QA gate, CI render smoke test.
5. **YouTube publish, idempotency, scheduled run:** this meets the Core Value. Publisher, encrypted tokens, state machine with reconcile-before-retry, heartbeat, early test upload.
6. **Ops hardening and soak:** token maintenance, retry workflow, kill-mid-upload tests, an adversarial fact-check test set, warm-up from 1/day to 2/day.
7. **TikTok and Meta** (waits on their approvals): consent page, `creator_info`, FILE_UPLOAD, resumable Reels upload.
8. **Monetization hygiene and growth:** link hub, verified sources, a review of 10 videos before applying to YPP, premium voice.

## Research Flags

- **Needs phase research:**
  - Phase 3: whether Edge-TTS works from GitHub runner IPs
  - Phase 4: render time on 2 vCPU; how diagrams are described in the script
  - Phase 5: whether YouTube forces unverified uploads to private
  - Phase 7: TikTok audit UX and AI rules; Meta access level
- **Standard patterns:** Phases 1, 2, 6, 8.

## Confidence

| Area | Confidence |
|---|---|
| Stack | MEDIUM-HIGH |
| Features | MEDIUM |
| Architecture | MEDIUM-HIGH |
| Pitfalls | MEDIUM |

## Gaps / Open Questions

- **TikTok Creator Rewards and AI content:** one unofficial source (LOW confidence) says AI-generated content, including AI voiceover, is excluded. Check TikTok's official terms before enabling TikTok monetization.
- **AI labels:** the research disagrees. Recommendation: turn the label on wherever the API offers it, but hold TikTok `is_aigc` until the check above.
- **YouTube unverified-upload visibility:** the docs conflict; test early.
- **YPP from February 2027:** the bar is 20M Shorts views in 90 days. Affiliate income and TikTok/Meta payouts may matter earlier.
- **Meta access level:** confirm whether Standard Access is enough to publish to your own accounts.
- **Render time:** the estimate of 10–20 min on a private 2-vCPU runner hasn't been measured.
- **Minor, unverified:** Instagram's 5-hashtag cap; whether Facebook Reels has an AI-label field.
