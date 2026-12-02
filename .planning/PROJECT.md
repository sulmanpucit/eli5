# ELI5 Shorts Engine

## What This Is

A fully automated, cloud-run content pipeline that takes trending questions from r/explainlikeimfive as topic seeds, writes an original "explain like I'm 5" script for each, turns it into a 61–90s vertical video (AI voiceover, animated captions, motion-graphic diagrams, stock background footage) with Remotion, and publishes it to YouTube Shorts, TikTok, Instagram Reels and Facebook Reels. It's built for one solo creator who wants a hands-off faceless channel that earns from platform payouts, affiliate links and, later, sponsorships.

## Core Value

Every day, without human involvement, at least one accurate, original, monetization-eligible ELI5 video gets published reliably. If everything else fails, generate → verify → render → upload to YouTube must work.

## Requirements

### Validated

- [x] Upload to YouTube Shorts via YouTube Data API v3 (private, `selfDeclaredMadeForKids=false`, read-back) — Validated in Phase 1: Walking Skeleton (live uploads from host and Docker)
- [x] Automatic fact-check pass with a second LLM (claude-sonnet-5-5), one revision then topic rejected — Validated in Phase 1 (skeleton level; quality hardening in Phase 2)
- [x] Word-level timed captions synced to the voiceover — Validated in Phase 1 (skeleton level; full-coverage captions required from now on)
- [x] Persist state and per-platform post IDs in Turso, resumable runs — Validated in Phase 1

### Active

- [ ] Pick ELI5-style topics from a pluggable source (LLM topic bank + seed list by default; Reddit adapter optional once API access is approved) and skip ones already used
- [ ] Filter out unsafe/sensitive topics (medical, legal, financial advice, political, NSFW, tragedy)
- [ ] Generate an original 62–88s ELI5 script per topic with an LLM (hook, simple explanation, analogy, close)
- [ ] Automatic fact-check pass: a second LLM call scores accuracy/safety; videos below the threshold are discarded and another topic is tried
- [ ] Pluggable TTS: free Edge-TTS by default → Azure Speech F0 fallback, swappable to ElevenLabs via config
- [ ] Word-level timed, animated captions synced to the voiceover
- [ ] Remotion 1080×1920 composition: captions + motion-graphic/diagram scenes + free stock (Pexels/Pixabay) background footage
- [ ] Generate per-platform metadata: title, description (with affiliate link slot), hashtags
- [ ] Upload to YouTube Shorts via YouTube Data API v3
- [ ] Upload to TikTok via Content Posting API
- [ ] Upload to Instagram Reels + Facebook Reels via Meta Graph API
- [ ] Run unattended on a GitHub Actions schedule, 2 videos/day
- [ ] Persist state (used topics, post history, per-platform post IDs) between runs
- [ ] Notify Telegram/Discord with each published link and any failure
- [ ] Retry/idempotency: a failed platform upload doesn't re-post to platforms that already succeeded

### Out of Scope

- Posting Reddit answers/comments verbatim or "Reddit story" reading — rights/ToS risk and "reused content" demonetization
- Human approval step — user explicitly wants full automation (accuracy is handled by the automated fact-check)
- Running on the user's Mac — user requirement; runs in the cloud
- X/Twitter, Snapchat, Pinterest, LinkedIn in v1 — low payout and/or paid APIs; revisit later
- Admin dashboard/web UI — notifications are enough for v1
- Paid stock footage or AI image generation in v1 — keeps costs near $0
- Sponsorship management tooling — later, once there's an audience
- Analytics-driven topic optimization — v2, after there's baseline data

## Context

- Greenfield; the folder sits in MAMP htdocs, but the project is Node/TypeScript (no PHP)
- Reddit is used only as a source of question *ideas*; scripts are written fresh. Reddit's Data API terms restrict commercial use, so the topic source must be swappable (e.g. other question sources or an LLM-generated topic list)
- None of the social accounts or developer apps exist yet:
  - YouTube Data API: OAuth app; unverified apps have upload quota limits and default to private until verified/audited — check during setup
  - TikTok Content Posting API: until TikTok audits the app, videos can only be posted as private (SELF_ONLY); the audit takes days to weeks
  - Meta (IG/FB): needs Business/Creator IG account linked to a FB Page + app review for publishing permissions
- Monetization constraints: TikTok Creator Rewards requires videos over 1 minute; YouTube's YPP "reused/repetitious content" policy means each video needs original script, voice and visuals; new accounts that post a lot of templated content risk spam flags
- Remotion license is free for individuals/companies with ≤3 people
- Estimated running cost: ~$0 hosting (GitHub Actions free minutes) + ~$0.02–0.05/video in LLM/TTS

## Constraints

- **Budget**: as close to $0 as possible — free hosting, free stock, free TTS by default; paid APIs only where they materially improve quality
- **Hosting**: GitHub Actions on a schedule (not the user's machine); code containerized/portable so it can move to a VPS if Actions minutes run out
- **Tech stack**: Node.js + TypeScript end to end; Remotion for rendering
- **Automation**: zero human steps in the daily loop; only setup (OAuth consent, API approvals) is manual
- **Content**: original scripts only; 62–88s length; 9:16 vertical; diagrams + structural variation required (YPP inauthentic-content policy)
- **Compliance**: respect each platform's API terms, rate limits and AI-content disclosure labels where required
- **Dependencies**: TikTok audit and Meta app review are long-lead external dependencies; YouTube ships first

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Reddit questions as seeds only, original LLM-written scripts | Avoids copyright/ToS issues and reused-content demonetization | — Pending |
| Fully automated, no human review | User preference; mitigated by LLM fact-check + topic skip list | — Pending |
| GitHub Actions cron as runtime | ~$0 hosting, managed secrets, not on user's machine | — Pending |
| Node/TypeScript single stack | Remotion is React/Node; one language for everything | — Pending |
| Pluggable TTS, Edge-TTS default | Free to start; swap to paid without code changes | ⚠️ Revisit (2026-12-02): owner disliked the Edge voice; default becomes ElevenLabs Eleven v4 voice "Chris" via fal.ai (~$0.09/video, word timings included). Edge stays as free fallback. Edge was also flaky (2 of 4 live runs failed). |
| 62–88s video length (hard gate) | TikTok Rewards needs >60s; FB Reels caps at 90s | — Pending |
| 2 videos/day | Growth vs. spam-flag risk on new accounts; fits free Actions minutes | — Pending |
| YouTube first, TikTok/Meta as approvals land | Their audits/reviews are external blockers | — Pending |
| Telegram/Discord notifications | Lightweight visibility without a dashboard | — Pending |
| Default LLM: claude-haiku-5-5 writes, claude-sonnet-5-5 fact-checks; provider swappable | Haiku 4.5 is legacy; different verifier model gives independent check | — Pending |
| State in Turso (libSQL) + encrypted token table | Durable per-platform post IDs for idempotency; rotating OAuth tokens without PATs | — Pending |
| LLM topic bank as default topic source | Reddit API no longer self-service (Nov 2025) | — Pending |

| Visual direction: real-3D animated scenes with mascot "Pip" (Prototype A) | Owner rejected the plain Phase 1 look; AI-image + overlay style rejected | Approved 2026-12-02; render cost needs a VPS/GPU or split render (CPU-only ~1h50m/video) |
| Simple-words, adult-tone narration; channel stays not made for kids | Owner flagged jargon ("molecules") | Approved 2026-12-01 |
| Background music: generated instrumental beds (fal.ai elevenlabs/music/v2), "gentle electronic", ~17 dB under voice with ducking, -14 LUFS master | Makes videos feel finished; own tracks avoid Content ID claims | Approved 2026-12-02 |
| YouTube only for now; TikTok/Meta/notification setup and unlisted test deferred | Owner decision | Deferred 2026-12-01 (TikTok audit is longest lead; schedule before Phase 6) |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-12-02 after Phase 1 completion*
