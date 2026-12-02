---
phase: 02-content-and-voice-quality
plan: 04
subsystem: audio
tags: [music, youtube-audio-library, ffmpeg, sidechaincompress, loudness, alimiter, metadata, checkpoint]

requires:
  - phase: 02-content-and-voice-quality
    plan: 03
    provides: sped Chris narration.wav + scaled captions, audio/ffmpeg.ts probe helpers, repo.variations music columns
provides:
  - MusicTrackSchema / MusicManifestSchema (core) with music/-only relative file paths and credit-line refine
  - MusicSource port; library adapter (validated manifest per pick, path re-check, previous-track exclusion, seeded pick) and fake adapter (120 s two-tone bed, id fake-bed)
  - `pnpm eli5 music scan` (probes duration + integrated loudness, merges into manifest atomically, ids yt-al-NNN)
  - audio/ffmpeg.ts musicGainDb, measureLoudness, mixMusic (sidechain-ducked bed, 0.8 s fade-in / 3 s fade-out, -14 LUFS master, alimiter at -2 dBFS, up to 2 gain passes, video stream copied)
  - stages/mix.ts mixVideo; render writes video.voice.mp4, mix writes the uploaded video.mp4; no-track path = voice-only master + warn alert
  - metadata/limits.ts LIMITS, CATEGORY_HASHTAG, buildYouTubeMetadata (D-17 title, D-18 description order, 3-5 hashtags, byte/tag limits)
  - music/manifest.json with the owner's 8 YouTube Audio Library tracks (committed MP3s)
affects: [03 animated scenes (render output now video.voice.mp4), 04+ multi-platform publish (allowedPlatforms, LIMITS), 06 re-mix from voice master]

tech-stack:
  added: []
  patterns:
    - "Post-render audio mastering: render a voice-only master, then mix + loudness-normalise in system ffmpeg and remux with -c:v copy"
    - "Music choice is cached via the mix stage inputSha (track id + mix params), so a resumed job keeps its track"
    - "Music never blocks publishing: no usable track -> voice-only master + warn alert"

key-files:
  created:
    - packages/core/src/schemas/music.ts
    - packages/core/src/metadata/limits.ts
    - packages/core/test/music-schema.test.ts
    - packages/core/test/metadata.test.ts
    - apps/pipeline/src/adapters/music/library.ts
    - apps/pipeline/src/adapters/music/fake.ts
    - apps/pipeline/src/adapters/music/index.ts
    - apps/pipeline/src/music-scan.ts
    - apps/pipeline/src/stages/mix.ts
    - apps/pipeline/test/music.test.ts
    - apps/pipeline/test/mix.test.ts
    - music/manifest.json
    - music/*.mp3 (8 tracks)
  modified:
    - packages/core/src/ports/music.ts
    - packages/core/src/index.ts
    - packages/core/src/schemas/config/index.ts
    - packages/core/src/schemas/config/audio.ts
    - apps/pipeline/src/audio/ffmpeg.ts
    - apps/pipeline/src/stages/render.ts
    - apps/pipeline/src/stages/metadata.ts
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/src/container.ts
    - apps/pipeline/src/config.ts
    - apps/pipeline/src/cli.ts
    - apps/pipeline/src/db/repo.ts
    - apps/pipeline/test/container.test.ts
    - apps/pipeline/test/render.test.ts
    - apps/pipeline/test/e2e-fake.test.ts
    - apps/pipeline/test/publish-gate.test.ts
    - apps/pipeline/test/topic-loop.test.ts
    - apps/pipeline/test/duration-loop.test.ts
    - apps/pipeline/test/real-config.test.ts
    - config/default.yaml
    - config/real.example.yaml
    - .env.example

key-decisions:
  - "Music tracks chosen 2026-12-02 from YouTube Audio Library (Ambient; Bright/Chill/Uplifting; instrumental; attribution not required) by metadata + loudness/silence analysis; owner has not listened yet"
  - "default.yaml keeps music.provider: fake (fresh clones need no tracks, FND-01); real.example.yaml uses library; ELI5_MUSIC_PROVIDER overrides"
  - "Mix stage runs after render on the voice master; mastering to -14 LUFS integrated with alimiter at -2 dBFS (level disabled) gives true peak well under -1 dBTP"
  - "Licensed MP3s are committed only because the repo is private; if it is ever made public, music/*.mp3 must move to gitignore/LFS and be fetched from secure storage"

requirements-completed: [AUD-04, CONT-05]

duration: multi-session (owner checkpoint)
completed: 2026-12-02
---

# Phase 2 Plan 04: Ducked Music Bed, -14 LUFS Master and Final Metadata Summary

**Every video now gets a YouTube Audio Library bed. It is sidechain-ducked about 17 dB under Chris with a 0.8 s fade-in and 3 s fade-out, then mastered to -14 LUFS with a limiter and remuxed over the copied video stream. Music never repeats between consecutive jobs, and videos fall back to voice-only with a warn alert when no track fits. Title, description and hashtags follow D-17/D-18 within YouTube limits. The owner's 8 tracks are committed with a validated manifest.**

## Tasks

| Task | Name | Commit |
|---|---|---|
| 1 | Music library, track rotation and final metadata | f488c54 |
| 2 | Post-render ducked mix mastered to -14 LUFS with a limiter | 894fd54 |
| 3 | Owner's YouTube Audio Library tracks + manifest (checkpoint:human-action) | 4bc667c |

## Music Library (Task 3)

The orchestrator downloaded these through the owner's logged-in YouTube Studio, at the owner's request. Filters: Genre Ambient; Mood Bright/Chill/Uplifting; Instrumentals only; "No attribution required". The license dialog confirmed "Attribution not required" for each track.

| id | Title | Artist | Duration | Integrated LUFS |
|---|---|---|---|---|
| yt-al-001 | Eternal Garden | Dan Henig | 132.4 s | -12.0 |
| yt-al-002 | Away | Patrick Patrikios | 154.0 s | -11.5 |
| yt-al-003 | Lights | Patrick Patrikios | 146.0 s | -10.9 |
| yt-al-004 | Vishnu | Patrick Patrikios | 175.4 s | -9.9 |
| yt-al-005 | Space Walk | Silent Partner | 135.7 s | -9.7 |
| yt-al-006 | Nebula | The Grey Room / Density & Time | 189.5 s | -11.1 |
| yt-al-007 | Pulsar | The Grey Room / Density & Time | 248.1 s | -10.9 |
| yt-al-008 | Dream Escape | The Tides | 194.7 s | -12.2 |

- Every track has attributionRequired false, creditLine null, source "YouTube Audio Library", license youtube-audio-library and allowedPlatforms ["youtube"].
- Every track is at least 120 s long. silencedetect (-45 dB / 1.5 s) found silence only in the last 1.5-7 s outro tails. Loudness ranges from -9.7 to -12.2 LUFS, a 2.5 dB spread.
- Two candidates were rejected: "The Beauty of Love" (-23 LUFS, LRA 10.2, 2 s silent intro) and "Feels" (LRA 7.2).
- `music scan` re-run is idempotent: owner-edited fields are kept, and duration and loudness are refreshed.

## Verification

- Plan Task 3 verify (manifest has at least 5 tracks, each with durationSec >= 120 and loudnessLufs set; music.test.ts): passed (10/10 tests).
- MusicManifestSchema.safeParse(music/manifest.json): valid, 8 tracks.
- Library dry-run (all other providers forced fake: `ELI5_MUSIC_PROVIDER=library ELI5_LLM_PROVIDER=fake ELI5_TTS_PROVIDER=fake ELI5_YOUTUBE_PROVIDER=fake pnpm eli5 run --dry-run`): dry_run_complete. The mix picked yt-al-001 with gain -25.7 dB against a voice at -20.7 LUFS, in 1 pass. ffmpeg ebur128 measured the final video.mp4 independently: **-14.0 LUFS integrated, peak -4.8 dBFS**, 71.8 s, h264 + AAC 48 kHz. video.voice.mp4 is kept next to it.
- `pnpm typecheck`: clean.
- Full `pnpm vitest run`: 35 files passed, 2 skipped (live-API suites); 334 tests passed, 2 skipped (196.6 s), no timeouts.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A resumed job kept losing its own track to the rotation rule**
- `repo.variations.lastMusicTrackId(excludeJobId?)` now ignores the current job, so a resumed job keeps its track instead of excluding it. (f488c54, 894fd54)

**2. [Rule 1 - Bug] Stale render cache and in-place mix**
- The render cache only accepts `video.voice.mp4`. A cached older `video.mp4` artifact now triggers a re-render. `mixVideo` refuses input == output. (894fd54)

**3. [Rule 3 - Blocking] Track choice had to be part of the mix cache key**
- The track pick (`chooseTrack`) moved before the cached mix stage, and the track id is part of `mixInputSha`, so the stage re-runs when the track or mix params change. (894fd54)

**4. [Rule 3 - Blocking] ffmpeg cannot read fake render output in orchestration tests**
- publish-gate, topic-loop and duration-loop tests mock the mix stage. The real mix path is covered by mix.test.ts, container.test.ts and e2e-fake. (894fd54)

**5. Small adjustments**
- `music scan` assigns ids yt-al-NNN.
- Topics with no seed category get #Explained as the third hashtag.
- `alimiter level=0` (auto-level disabled) works on ffmpeg 8.1 (host) and 5.1 (Docker).
- `buildBasicMetadata` was renamed to `buildMetadata`.

**6. Task 3 executed by the orchestrator, not the owner**
- At the owner's request, the downloads were done through the owner's logged-in YouTube Studio, and tracks were chosen by metadata plus objective audio analysis rather than by ear.

## Open Items

- **Owner listen-check (open):** the owner has not yet listened to the 8 tracks under a voice. If any feel wrong (lead melody, drops, mood), delete the file, remove its entry from music/manifest.json (or re-run `pnpm eli5 music scan` after adding replacements) and commit.
- **Licensing / repo visibility:** the YouTube Audio Library license forbids distributing the files on their own. They are committed only because the repo (sulmanpucit/eli5) is private. If the repo is ever made public, `music/*.mp3` must come out of git history (gitignore or LFS on a private store) and be fetched from secure storage at run time.
- `config/default.yaml` stays on `music.provider: fake`. Real runs must set `music.provider: library` (real.example.yaml does) or `ELI5_MUSIC_PROVIDER=library`. The owner's `config/local.yaml` should get `music.provider: library` before the first real publish.

## Known Stubs

None. The fake music adapter is an intentional test/fresh-clone provider.

## Next

Phase 2 plans are complete. Next: phase verification for 02-content-and-voice-quality, then Phase 3 (animated scenes). Rendering now writes video.voice.mp4, and the mix produces the published video.mp4.

**Execution note:** the first library dry-run picked up `config/local.yaml` (llm: anthropic, tts: edge) and made a few Haiku script and fact-check calls, costing fractions of a cent. Edge TTS then failed with a stream close, so nothing rendered or published. The verification run above forced every provider to fake.

## Self-Check: PASSED
- FOUND: music/manifest.json (8 tracks) and all 8 MP3s tracked in git
- FOUND commits: f488c54, 894fd54, 4bc667c
