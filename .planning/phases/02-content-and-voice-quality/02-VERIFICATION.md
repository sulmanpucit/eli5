---
phase: 02-content-and-voice-quality
verified: 2026-12-03T00:00:00Z
status: human_needed
score: 5/5 must-haves verified (code + live run); 1 post-fix human check outstanding
human_verification:
  - test: "Re-run one real private video on HEAD (7b2eb5b) with Chris narration"
    expected: "Final MP4 is stereo AAC, integrated loudness -14 +/- 0.5 LUFS, true peak <= -1.5 dBTP (ffmpeg ebur128 on the shipped file)"
    why_human: "Live run t_xFJm4DOO8 predates WR-01/WR-02/WR-07 (measured -14.7 LUFS, mono, -1.8 dBTP). Fixes are covered by fake-provider tests only and cost a paid run to confirm."
  - test: "Docker smoke (scripts/docker-smoke.sh) after WR-09 change"
    expected: "Passes and rejects fake music/topics in real mode"
    why_human: "Review-fix report says smoke was not re-run after fixes."
  - test: "CR-01/CR-02 failure paths (music missing -> voice-only; writer max_tokens -> markNew)"
    expected: "Pipeline degrades as described"
    why_human: "Unit-tested only, never exercised live."
---

# Phase 02: Content and Voice Quality Verification Report

**Goal:** Every video starts from a fresh, safe seed topic and a structurally varied script, is voiced by Chris via fal.ai over a ducked music bed, and lands in 62-88 s.
**Status:** human_needed (no failed truths)

## Method
Read ROADMAP/REQUIREMENTS/plan summaries/review fix report. Spot-checked code and ran `pnpm typecheck` (clean) and `pnpm test` with all providers forced to fake: **36 files passed, 2 skipped; 348 passed, 2 skipped (live fal/edge)**. No paid API called. No TBD/FIXME/XXX markers in `apps/pipeline/src` or `packages/core/src`; no whisper code in src; no `temperature` in src.

## Success criteria

| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| 1 | Seed-file topics, category rotation, no exact/near repeats, unsafe topics rejected pre-script | VERIFIED | `seeds/seeds.json`, `stages/dedupe.ts`, `stages/safety.ts`, `orchestrator/topic-loop.ts` (22 KB: rotation, near-dup skip, prefilter then classifier; WR-06/WR-08 fixes), `seeds-check.ts`; tests pass. Live run rejected topics via the loop (writer max_tokens, fact-check failure). |
| 2 | Scripts vary in hook/structure/analogy, no combo repeats in last 5; title/description/hashtags within limits | VERIFIED | `stages/variation.ts` reads `variations.recent(VARIATION_HISTORY+1)`; `stages/metadata.ts`, `lint.ts`; live run: A-classic / you_centric / kitchen; title "Why is the ocean salty? #Shorts". |
| 3 | Chris via fal.ai, bounded retry then skip + alert, word timings from fal asserted 1:1, `@remotion/captions` format, no whisper | VERIFIED | `adapters/tts/fal.ts` (p-retry, timeouts WR-05, billing WR-10, 422 content_policy WR-04); config `voice: Chris`; live run 211/211 captions, 1 fal generation; no whisper code. Edge is dev-only. |
| 4 | Voiceover measures 62-88 s; out-of-range re-voiced/tightened, bounded | VERIFIED | `windowMs [62000, 88000]` in config schema; `stages/tts.ts`, `speed.ts` duration loop; live run 68.9 s at atempo 1.06 (owner-approved). |
| 5 | Single voice; Audio Library bed with audible ducking; -14 LUFS / -1.5 dBTP | VERIFIED in code, live measure predates fixes | `audio/ffmpeg.ts` sidechaincompress + 4x-oversampled alimiter, secant gain convergence on the encoded MP4, stereo forced (WR-01/02/07); `music/manifest.json` + 8 owner tracks. Live: bed 12-16 dB above voice-only in gaps (ducking measured), -14.7 LUFS (0.2 LU outside band), -1.8 dBTP, mono -- these defects are what WR-01/02/07 fixed; fixed code not re-measured on real audio. |

## Requirements
CONT-01, CONT-02, CONT-05, CONT-06, AUD-01..AUD-05: all SATISFIED by code + tests above; no orphaned requirements (REQUIREMENTS.md maps exactly these to Phase 2).

## Review findings
02-REVIEW-FIX.md: 12/12 in-scope (CR-01/02, WR-01..10) fixed in commits 8e74437..702fa8c. Not done: optional per-job resume-attempt cap (needs `jobs.attempts` migration) -- follow-up, not a goal blocker. 8 info findings out of scope.

## Gaps
None blocking.

## Warnings
- Loudness/stereo/true-peak fixes unconfirmed on real Chris narration (see human_verification).
- Docker smoke not re-run after WR-09.
- Live run owner approval ("looks good to me") applied to the pre-fix mono -14.7 LUFS render.

_Verifier: Claude (gsd-verifier)_

## Owner decision (2026-12-03)

Owner chose to close Phase 2 now and confirm loudness/stereo on real Chris during the next real private run (no extra paid run). Fake-mode Docker smoke on HEAD passed: stereo AAC, -14.0 LUFS, 71.79 s.
