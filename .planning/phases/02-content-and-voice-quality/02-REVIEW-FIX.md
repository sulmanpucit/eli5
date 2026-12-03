---
phase: 02-content-and-voice-quality
fixed_at: 2026-12-03T12:58:00Z
review_path: .planning/phases/02-content-and-voice-quality/02-REVIEW.md
iteration: 1
findings_in_scope: 12
fixed: 12
skipped: 0
status: all_fixed
---

# Phase 2: Code Review Fix Report

**Fixed at:** 2026-12-03T12:58:00Z
**Source review:** .planning/phases/02-content-and-voice-quality/02-REVIEW.md
**Iteration:** 1

**Summary:**
- Findings in scope: 12 (2 critical, 10 warning; the 8 info findings are out of scope)
- Fixed: 12
- Skipped: 0

**Verification:** `pnpm typecheck` is clean. `pnpm test` (with fake providers forced through env overrides) passed 36 files / 348 tests, with 2 skipped (the live fal and edge tests). No paid API was called. The Docker smoke was not run.

## Fixed Issues

### CR-01: A missing or unreadable music track stalls the pipeline permanently

**Files modified:** `apps/pipeline/src/adapters/music/library.ts`, `apps/pipeline/src/stages/mix.ts`, `apps/pipeline/src/orchestrator/run.ts`, `apps/pipeline/test/music.test.ts`, `apps/pipeline/test/mix.test.ts`
**Commit:** 8e74437
**Applied fix:**
- `pick()` only offers manifest entries whose file exists.
- `runPipeline` catches a `chooseTrack` failure (missing or invalid manifest, probe error). It mixes voice-only and sends a warn alert.
- `mixVideo` falls back to a voice-only master with a warn alert when measuring or mixing the bed throws.
- Tests cover a missing-file pick and a broken-track fallback.
- Not done: the optional per-job resume-attempt cap. It needs a `jobs.attempts` migration, so it was left as a follow-up.
**Status:** fixed: requires human verification (failure-handling logic)

### CR-02: A writer `LlmOutputError` (e.g. `max_tokens`) permanently rejects a valid seed

**Files modified:** `packages/core/src/schemas/config/llm.ts`, `apps/pipeline/src/adapters/llm/anthropic.ts`, `apps/pipeline/src/orchestrator/topic-loop.ts`, `apps/pipeline/test/anthropic.test.ts`, `apps/pipeline/test/topic-loop.test.ts`
**Commit:** 04ef2d0
**Applied fix:**
- The shared `maxTokens` (8000) is replaced by per-role budgets: `writerMaxTokens` 16000, `verifierMaxTokens` 16000 and `classifierMaxTokens` 4000. Each call sends its role's budget.
- A writer error that is not a refusal (`max_tokens`, `parse_error`, etc.) hands the topic back with `markNew` instead of rejecting it. It is still listed in the run's rejected/alert counts.
- A writer `refusal` still rejects the topic.
- Note: the old `llm.maxTokens` key is gone. Zod strips unknown keys, so an old config still loads, but the value is ignored.
**Status:** fixed: requires human verification (logic)

### WR-01: The loudness master stops after 2 passes, measures before the AAC encode and never validates

**Files modified:** `apps/pipeline/src/audio/ffmpeg.ts`, `apps/pipeline/src/stages/mix.ts`, `apps/pipeline/test/mix.test.ts`
**Commit:** b12a0a1
**Applied fix:**
- Every pass now limits, muxes to AAC and measures the encoded MP4, which is the file that ships.
- The gain step uses the measured loudness-per-dB slope (secant; the first step assumes 0.9) to make up for limiter loss.
- The loop stops when the result is within `lufsTolerance / 2` or at `MAX_MASTER_PASSES`.
- `withinTarget` is returned. `mixVideo` sends a warn alert when a voiced master is out of band.
- Tests assert -14 ±0.5 LUFS on the final file.
**Status:** fixed: requires human verification (should be confirmed against a real Chris narration)

### WR-02: The final audio is mono and the stereo bed is downmixed

**Files modified:** `apps/pipeline/src/audio/ffmpeg.ts`, `apps/pipeline/test/mix.test.ts`
**Commit:** a9d0303
**Applied fix:**
- Voice and bed chains get `aformat=channel_layouts=stereo`, and silent voice uses a stereo `anullsrc`.
- Premaster, master and the AAC mux all set `-ac 2`.
- `probe()` now reports `channels`, and the tests assert stereo AAC.

### WR-03: The hook text is drawn twice on the first frames

**Files modified:** `packages/core/src/captions/pages.ts`, `packages/core/test/caption-pages.test.ts`, `apps/video/src/captions/CaptionPage.tsx`, `apps/video/src/Eli5Short.tsx`, `apps/video/src/TitleCard.tsx`
**Commit:** 01d5fe3
**Applied fix:**
- New `captionsHiddenUntilMs(hook, captions, TITLE_CARD_MS)` returns the earlier of the card's end and the end of the hook's spoken words.
- `CaptionPage` draws nothing before that time, so the hook is shown once (on the card).
- A caption page still active at that point appears from then on, so no spoken word is left uncaptioned.
- The title card font now steps 96 → 84 → 72 → 60 px with hook length so a 14-word hook does not overflow.
- Checked with a scratch render: at 1.0 s only the card is shown, and at 2.5 s and 3.6 s only captions.
**Status:** fixed: requires human verification (visual)

### WR-04: fal HTTP 422 is classified as `content_policy`

**Files modified:** `apps/pipeline/src/adapters/tts/fal.ts`, `apps/pipeline/test/fal.test.ts`
**Commit:** 960ffbd
**Applied fix:**
- A 422 counts as `content_policy` only when the body matches content_policy, moderation, content violation, unsafe content or flagged.
- Any other 422 (validation) is `unknown`. That takes the D-03 `tts_failed` path, so the topic is handed back rather than rejected.

### WR-05: fal requests have no timeout

**Files modified:** `packages/core/src/schemas/config/tts.ts`, `apps/pipeline/src/adapters/tts/fal.ts`, `apps/pipeline/test/fal.test.ts`
**Commit:** 93524dc
**Applied fix:**
- New config keys: `requestTimeoutMs` (30 s) and `downloadTimeoutMs` (120 s).
- Every fetch gets `AbortSignal.timeout(...)`. The download signal also aborts a stalled body read.
- A `TimeoutError` maps to `transient` and is retried.
- Tests cover a hung status call and a stalled download body.

### WR-06: The cached safety verdict is checked before the deterministic prefilter

**Files modified:** `apps/pipeline/src/stages/safety.ts`, `apps/pipeline/test/safety.test.ts` (new)
**Commit:** 50020e1
**Applied fix:** `prefilterTopic` now runs first, then the cache, then the classifier. A new test shows that a prefilter match beats a cached `ok`.

### WR-07: `audio.mix.truePeakDb` is never enforced

**Files modified:** `apps/pipeline/src/audio/ffmpeg.ts`, `apps/pipeline/src/stages/mix.ts`, `apps/pipeline/test/mix.test.ts`, `packages/core/src/schemas/config/audio.ts`
**Commit:** 936ed5d
**Applied fix:**
- `truePeakDb` is now the ceiling for the shipped MP4.
- A measured true peak above it lowers the limiter by the overshoot plus 0.2 dB and re-masters. The pass cap rose to 5.
- `withinTarget` includes the peak check, and the warn alert reports LUFS and dBTP.
- A test starts with the limiter at -0.1 dB and checks the result lands at or below -1.5 dBTP and within -14 ±0.5 LUFS.

### WR-08: The seed `exclude` list uses canonical ids

**Files modified:** `apps/pipeline/src/orchestrator/topic-loop.ts`, `apps/pipeline/test/topic-loop.test.ts`
**Commit:** 5f058ee
**Applied fix:**
- `tried` now gets both the source (seed) id and the canonical id.
- The test reproduces the issue during a classifier outage. Before the fix the sky question was classified 3 times; after it, once.

### WR-09: The Docker smoke real-mode guard misses fake music/topics and has no audio assertions

**Files modified:** `scripts/docker-smoke.sh`
**Commit:** 702fa8c
**Applied fix:**
- The real-mode fake-provider guard now also covers `topics` and `music`.
- The MP4 probe asserts `channels == 2`.
- An `ebur128` pass asserts |I + 14| <= 0.5 LUFS and true peak <= -1.0 dBTP, in both fake and real modes.
- The OK lines print the loudness and true peak.
- Checked with `bash -n` and the awk parser on a local file. The full Docker smoke was not run.

### WR-10: fal cost accounting under-reports, and a retried submit can double-charge

**Files modified:** `apps/pipeline/src/adapters/tts/fal.ts`, `apps/pipeline/test/fal.test.ts`, `packages/core/src/schemas/config/tts.ts`
**Commit:** a430281
**Applied fix:**
- `estimatedCostUsd` is multiplied by `generations`.
- The submit POST no longer retries network errors or timeouts (they abort as `transient`), because the request may already have queued a paid generation. HTTP 429/5xx responses are still retried.

---

_Fixed: 2026-12-03T12:58:00Z_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
