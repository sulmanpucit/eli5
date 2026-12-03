---
phase: 02-content-and-voice-quality
plan: 05
subsystem: live-verification
tags: [live-run, fal, chris, anthropic, youtube, private, loudness, captions, docker, checkpoint]

requires:
  - phase: 02-content-and-voice-quality
    plan: 04
    provides: music library mix at -14 LUFS, new title/description
provides:
  - Docker image with Phase 2 runtime inputs and an ffmpeg filter assertion (Task 1, bfae5e7)
  - Phase 2 live results (one real private YouTube upload, t_xFJm4DOO8) checked by Claude
  - Owner verdict on voice, speed, music and captions: APPROVED 2026-12-03 ("looks good to me")
affects: [phase-03-visuals, phase-04-reliability]

tech-stack:
  added: []
  patterns:
    - "Real run on host: set -a; . ./.env; set +a; pnpm eli5 run (config/local.yaml overlay)"

key-files:
  created:
    - .planning/phases/02-content-and-voice-quality/02-05-SUMMARY.md
  modified:
    - Dockerfile / .dockerignore / scripts/docker-smoke.sh / docs/SETUP.md (Task 1)
    - .planning/STATE.md

key-decisions:
  - "Phase 2 live run published privately (t_xFJm4DOO8, sci-002 'Why is the ocean salty?'); owner listen verdict still pending"

requirements-completed: [CONT-01, CONT-02, CONT-05, CONT-06, AUD-01, AUD-02, AUD-03, AUD-04, AUD-05]

duration: multi-session (live run 9 min, 09:54-10:03 UTC)
completed: 2026-12-03
---

# Phase 2 Plan 05: Live Phase 2 Verification Summary

**One real private Short ("Why is the ocean salty?") made end to end by the Phase 2 pipeline. It uses Haiku to write, Sonnet to fact-check, Chris on fal.ai sped up 1.06x, 211/211 words captioned and the "Lights" Audio Library bed mixed to -14.7 LUFS. It went up to YouTube as private (t_xFJm4DOO8). The owner has not listened to it yet.**

## Owner approval

The owner replied **"go"** in chat to the Task 2 Step A checkpoint (2026-12-03). That approved exactly one real paid run with one private upload. Exactly one run was made (job `j_20261203095426_0ee289`).

## Live run result

| Item | Value |
|------|-------|
| YouTube | https://youtu.be/t_xFJm4DOO8 (sent private, read-back `privacyStatus=private`, `containsSyntheticMedia=true`, `selfDeclaredMadeForKids=false`) |
| Title | Why is the ocean salty? #Shorts (category 27) |
| Topic | sci-002 "Why is the ocean salty?" (third candidate, see below) |
| Variation | A-classic / you_centric hook / kitchen analogy |
| Desktop copy | ~/Desktop/TinyBigQuestions-phase2-sci-002.mp4 (sha256 08eb3ce244cda77b...) |
| Container | 1080x1920 H.264 30 fps, AAC 48 kHz **mono**, 68.907 s (2,067 frames) |
| Loudness | integrated **-14.7 LUFS**, true peak **-1.8 dBTP**, LRA 1.9 LU (voice-only render -21.1 LUFS) |
| Voice | fal.ai ElevenLabs v4 Chris, 1 generation, 1,066 chars, est. $0.0853, request 01a23b58-a1a2-7aa0-96cd-d4f367ce3314 |
| Speed | atempo 1.06: raw 71.81 s -> 67.75 s (ratio 1.0599); caption timings scaled by 1.0600 |
| Pace | 211 words / 68.9 s = **3.06 words/s** after speed-up |
| Music | yt-al-003 "Lights" by Patrick Patrikios (YouTube Audio Library, no attribution), bed gain -30.2 dB, 2 mix passes |
| Fact-check | t3.rev1 passed (16 claims, 0 failing) after one revision |
| Render | bundle 1.4 s, render 41.5 s (host macOS) |

**Topic path:** life-001 (goosebumps) was rejected because the writer stopped on `max_tokens`. hist-001 (telling time) failed the Sonnet fact-check twice (a "shadow sweeps evenly" claim was judged misleading) and was rejected. sci-002 failed its first fact-check, was revised, passed, and was voiced once. No re-voice was needed.

**Script (as spoken):**
> Why is the ocean salty? You've probably splashed it up your nose. Picture a pot of pasta water on the stove. The salt was hidden in the water the whole time. Let it boil for a long time. The steam floats away into the air. But the salt stays behind in the pot. So the water leaves and the salt stays. But here's the weird part. The ocean is not a pot on a stove. Think about the whole ocean, with no pot at all. So where does all that salt come from? Rain washes tiny bits of salt out of rocks into rivers. Rivers carry that salt down to the sea. Sunshine turns seawater into vapor, but the salt stays. Rivers keep adding salt and some settles into mud on the sea floor. Here's the wow. Every liter of seawater holds about two tablespoons of salt. That balance has held steady for billions of years. The same thing happens in a puddle on a hot sidewalk. Let it dry, and a crust of salt is left behind. Salty lakes work the same way, too. The Dead Sea is so salty you float easily. You float there with almost no effort. So next time you taste the sea and wonder why,

(The open-ended last line is by design: the close beat is meant to run back into the hook when the Short loops.)

## Claude's checks (Step C)

- **Probe:** 1080x1920, H.264, AAC 48 kHz, 68.9 s. That is inside 62-88 s and inside the 70-78 s target minus ~1 s.
- **Loudness:** -14.7 LUFS integrated, -1.8 dBTP true peak. True peak passes (<= -1.0). Integrated loudness is **0.2 LU outside** the plan's -14 +/- 0.5 band (see Defects).
- **Captions:** 211 narration words, 211 caption entries, 0 mismatches in order after normalisation (every word exactly once).
- **Frames** at 1.0, 6.9, 20.7, 34.5, 48.2, 62.0 and 68.2 s: the highlighted word matches the word spoken at that time ("salty?", "stove.", "part.", "sea.", "salt.", "easily."). Pages hold one sentence or a fragment of one. The frame at 68.2 s is in the 1.15 s silent tail after the last word, so it has no caption.
- **Music:** the bed is present under the voice. In sentence gaps the final mix is 12-16 dB above the voice-only render at the same spot (for example, 11.37 s: -24.0 vs -35.9 dB RMS; 50.69 s: -14.7 vs -26.2 dB), more than the +6.4 dB master gain. During the last second it fades to -44.8 dB RMS. This was measured, not judged by ear.
- **Speed:** factor 1.06 with atempo, confirmed from the raw/sped durations and the caption scale.
- **YouTube read-back:** privacyStatus private.

## Defects and observations (honest list)

1. **Loudness -14.7 LUFS, not -14.0 +/- 0.5.** The two-pass mix stopped 0.7 LU low. That is audibly negligible, but it misses the plan's acceptance band. Likely cause: the limiter ceiling (-2 dBFS) plus a one-sided gain step. Fix candidate: allow a third pass or tolerance-check against +/- 0.5.
2. **Writer hit `max_tokens` on the first topic** (life-001), which wasted a Haiku call and rejected a valid topic. The writer's output budget is too tight for some recipes (B-myth-first). It should be raised.
3. **Audio is mono AAC.** This is acceptable for voice-led Shorts, but the music bed loses its stereo width.
4. **Visuals are still the Phase 1 gradient plus captions.** The script's `visual` beats (pot diagram, process flow, scale zoom) are not rendered yet. That is Phase 3 scope, but this video must not go public. The first frame also shows the hook twice (title card plus the caption page).
5. **Script nits:** "You float there with almost no effort" repeats the line before it. The fact-check passed "billions of years" of steady salinity and the sidewalk-puddle salt crust, both of which are loose. The owner should judge them.
6. **Cost per published video was higher than the $0.09 voice-only figure** because two topics burned LLM calls first (see Spend).

## Spend (estimate)

- fal.ai Chris: $0.085 (1 generation)
- Anthropic: about 10 Haiku writer calls (~$0.02) + 4 Sonnet fact-checks (~$0.15) + 2 safety classifications (<$0.01) = **~$0.17**
- **Total about $0.25.** This is at the top of the approved $0.10-0.25 range. Token usage is not logged per call, so the Anthropic figure is an estimate.

## Owner verdict

**Owner verdict 2026-12-03: APPROVED ("looks good to me")** covering: voice (Chris at 1.06x), speed, music level and ducking, loudness, captions, script style, and Studio metadata (Private, title, description ending in the AI-voice line plus hashtags).

## Deviations from Plan

None in the run itself: one run, one private upload, no retries of paid steps. The host run needed `.env` exported into the shell (`set -a; . ./.env; set +a`) because the CLI does not load `.env` itself. That was already the documented host pattern.

## Task Commits

1. **Task 1: Docker image, fake smoke, real config**: `bfae5e7`
2. **Task 2: live run**: no code changes (results recorded in this SUMMARY and STATE.md)

## Self-Check: PASSED

- FOUND: ~/Desktop/TinyBigQuestions-phase2-sci-002.mp4
- FOUND: runs/j_20261203095426_0ee289/video.mp4 (gitignored run output)
- FOUND: commit bfae5e7
