---
phase: 02-content-and-voice-quality
plan: 03
subsystem: voice
tags: [tts, fal, elevenlabs, chris, captions, ffmpeg, atempo, duration, checkpoint]

requires:
  - phase: 02-content-and-voice-quality
    plan: 02
    provides: candidate gating (topic.cN/dedupe.cN/safety.cN) before variation.tN, topic loop with lint/factcheck
provides:
  - foldCharTimings / alignCaptionsToScript / scaleCaptions (core; 1:1 word timings, 220/220 on the real Chris take)
  - sentence caption paging (D-22) used by CaptionPage
  - fal queue TTS adapter (ElevenLabs v4 Chris): submit, poll, result, size-capped https *.fal.media download
  - TtsError kinds (auth, content_policy, transient, timings, download) with key/URL redaction
  - checkDuration (core): ok / tempo nudge within band / length-revision word target
  - audio/ffmpeg.ts: probe (incl. sampleRate), ffmpegHasFilter, tempoFilter, timeStretch (execFile, atomic)
  - stages tts.tN.vK -> speed.tN.vK [-> .n1 nudge] inside the topic loop; one length revision, else length_out_of_range
  - TTS failure (non content_policy) fails the job at tts, hands the topic back, sends an error alert (D-03)
  - tts stage meta stores chars, estimated cost and fal requestId (D-04)
  - `pnpm eli5 voice-sample` (offline speed samples)
  - owner-approved speed config: atempo, factor 1.06, nudgeBand 0.02
affects: [02-04 music/metadata, 03 animated scenes (captions + sped narration), run cost reporting]

tech-stack:
  added: []
  patterns:
    - "Character timings folded into words and asserted 1:1 against script words; any mismatch is a TtsError(timings), never a silent drop"
    - "Speed-up is a separate cached stage; captions are scaled by the same factor so audio and captions never drift"
    - "Per-take directories (takes/tN.vK/) and keyed sped files so a later take cannot overwrite an earlier one"

key-files:
  created:
    - packages/core/src/captions/fold.ts
    - packages/core/src/captions/align.ts
    - packages/core/src/captions/pages.ts
    - packages/core/src/script/duration.ts
    - packages/core/test/fold.test.ts
    - packages/core/test/align.test.ts
    - packages/core/test/caption-pages.test.ts
    - packages/core/test/duration.test.ts
    - packages/core/test/fixtures/chris-timestamps.json
    - packages/core/test/fixtures/chris-sky-blue-text.json
    - apps/pipeline/src/adapters/tts/fal.ts
    - apps/pipeline/src/audio/ffmpeg.ts
    - apps/pipeline/src/stages/speed.ts
    - apps/pipeline/src/voice-sample.ts
    - apps/pipeline/test/fal.test.ts
    - apps/pipeline/test/fal-live.test.ts
    - apps/pipeline/test/speed.test.ts
    - apps/pipeline/test/duration-loop.test.ts
  modified:
    - packages/core/src/errors.ts
    - packages/core/src/index.ts
    - packages/core/src/ports/tts.ts
    - packages/core/src/schemas/config/tts.ts
    - apps/video/src/captions/CaptionPage.tsx
    - apps/pipeline/src/adapters/tts/index.ts
    - apps/pipeline/src/adapters/tts/fake.ts
    - apps/pipeline/src/stages/tts.ts
    - apps/pipeline/src/stages/props.ts
    - apps/pipeline/src/orchestrator/topic-loop.ts
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/src/cli.ts
    - apps/pipeline/test/helpers/ffprobe.ts
    - apps/pipeline/test/checkpoint.test.ts
    - apps/pipeline/test/container.test.ts
    - apps/pipeline/test/e2e-fake.test.ts
    - apps/pipeline/test/topic-loop.test.ts
    - apps/pipeline/test/real-config.test.ts
    - packages/core/test/schemas.test.ts
    - config/default.yaml
    - config/real.example.yaml
    - .env.example
    - docs/SETUP.md

key-decisions:
  - "Owner chose Chris speed 2026-12-02 after listening to samples: atempo, factor 1.06, nudgeBand 0.02 (D-05); no rubberband needed"
  - "checkDuration aims 1 s inside the 62-88 s window when a nudge can reach it, else uses the band edge if that still lands in the window; accounts for the 1.2 s silent tail"
  - "Single tts stage replaced by tts.tN.vK + speed.tN.vK inside the topic loop; props re-run on speed result change, render on props change"

requirements-completed: [AUD-01, AUD-02, AUD-03, AUD-05]

duration: multi-session (owner checkpoint)
completed: 2026-12-02
---

# Phase 2 Plan 03: Chris Voice, Word Timings and 62-88 s Duration Loop Summary

**ElevenLabs v4 "Chris" via the fal.ai queue API with character timings folded 1:1 into caption words, sentence caption paging, an ffmpeg atempo speed-up (owner-approved 1.06) with matching caption scaling, and a duration loop that nudges tempo within +/-0.02 or does one re-checked length revision before rejecting a topic as length_out_of_range.**

## Tasks

| Task | Name | Commit |
|---|---|---|
| 1 | Chris via fal.ai, 1:1 word timings, sentence caption paging | c1fb3ce |
| 2 | Speed-up, 62-88 s duration loop, TTS-failure skip, voice-sample command | e5caa81 |
| 3 | Owner picks Chris speed (checkpoint:decision): atempo 1.06, nudge 0.02 | 0cd63e3 |

## Owner Decision (Task 3)

The owner listened to the speed samples in `~/Desktop/TinyBigQuestions-speed-samples/` (made offline from the existing Chris take, no paid call) and chose **"atempo-1.06-nudge"**: `audio.speed.engine: atempo`, `factor: 1.06`, `nudgeBand: 0.02`. The values in `config/default.yaml` already matched, so only the comment was updated to record the dated decision. No SETUP.md rubberband note is needed. The decision is logged in STATE.md.

## Verification

- `pnpm typecheck`: clean (3 workspace projects)
- `pnpm test`: 31 files passed, 2 skipped; 294 tests passed, 2 skipped (193 s on a heavily loaded machine; no render-test timeouts, so no `--no-file-parallelism` re-run was needed)
- `pnpm eli5 voice-sample` ran once (exit 0)
- `fal-live.test.ts` is opt-in (`ELI5_LIVE_FAL=1`) and was not run; no paid API calls were made during this plan

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Plan's 89.5 s example contradicted its own formula**
- **Found during:** Task 2
- **Issue:** Bringing 89.5 s into the window needs a factor of about 1.09, outside the +/-0.02 band.
- **Fix:** checkDuration aims 1 s inside the window when the band allows it, otherwise uses the band edge if that still lands in 62-88 s. The test expects 1.08 and <= 88 s and accounts for the 1.2 s silent tail.
- **Commit:** e5caa81

**2. [Rule 1 - Bug] Take 2 could overwrite take 1**
- **Fix:** Per-take dirs `takes/tN.vK/`; sped takes written as `narration.<key>.wav` and the winner copied to `narration.wav`.
- **Commit:** e5caa81

**3. [Rule 2 - Correctness] Cache chaining for speed/props/render**
- **Fix:** props re-run when the speed result changes, render re-runs when props change. A resume test proves that changing the speed factor re-runs only speed (Pitfall 9).
- **Commit:** e5caa81

**4. [Rule 3 - Blocking] Single tts stage replaced**
- **Fix:** `tts.tN.vK` + `speed.tN.vK` run inside the topic loop; checkpoint/container/e2e/topic-loop tests updated.
- **Commit:** e5caa81

**5. [Rule 3 - Blocking] Fixture name collision**
- **Fix:** The sky-blue text fixture is saved as `chris-sky-blue-text.json`. It briefly overwrote `sky-blue-script.json`, which was restored before commit.
- **Commit:** c1fb3ce

**6. [Rule 2 - Missing] probe reports sampleRate**
- **Fix:** `audio/ffmpeg.ts` probe returns sampleRate (needed by the speed stage and tests).
- **Commit:** e5caa81

## Known Stubs

None.

## Next

Plan 02-04 (music beds and metadata).

## Self-Check: PASSED

- c1fb3ce, e5caa81, 0cd63e3 present on main
- Key files (fal.ts, speed.ts, duration.ts, fold.ts, pages.ts) exist
