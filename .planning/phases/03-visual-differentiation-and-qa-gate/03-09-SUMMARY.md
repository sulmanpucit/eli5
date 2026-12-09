---
phase: 03-visual-differentiation-and-qa-gate
plan: 09
subsystem: pipeline + video (stock cutaways, footage credits)
tags: [stock, cutaway, remotion, ffmpeg, attribution, VID-03, D-07, D-08, D-09, D-10, D-11]
requires:
  - 03-05 (StockSource adapters, rankClips, downloadClip, fake source)
  - 03-02 (repo.stockClips record/listForJob, stock_clips table)
  - 03-04 / 03-07 (MiniPip, paper kit, PaletteContext, style seed)
provides:
  - stages/stock.ts (fetchCutaways, StockArtifactSchema, CARD_SIZE, clipsForProps, stockInputSha, stockArtifactValid)
  - transcodeClip / probeVideoCodec / ACCEPTED_CLIP_CODECS in audio/ffmpeg.ts
  - checkpointed, never-blocking 'stock' stage before props in run.ts
  - ClipSchema.showMs, cutawayShowMs, CUTAWAY_MAX_MS, CUTAWAY_MAX_SHARE in @eli5/core
  - Cutaway.tsx (phone / window / polaroid card) and cutawayCardLayout
  - Eli5Short cutawayFrames: card first, then the beat's own scene, paper wipe at the cut
  - buildYouTubeMetadata({ creditLines }) and footageCreditLine in stages/metadata.ts
affects:
  - 03-10 (owner sample review: card timing assumption; real Pexels/Pixabay check still blocked on keys)
tech-stack:
  added: []
  patterns:
    - per-item warn-and-skip inside a stage (D-10), plus an outer try/catch so the stage can never block a run
    - untrusted media is codec-checked with ffprobe and re-encoded before the composition sees it
    - the beat scene after a cutaway gets a shifted beat.startMs so its cue times stay relative to when it appears
key-files:
  created:
    - apps/pipeline/src/stages/stock.ts
    - apps/pipeline/test/stock-stage.test.ts
    - apps/video/src/scenes/Cutaway.tsx
    - apps/video/test/cutaway.test.ts
  modified:
    - apps/pipeline/src/audio/ffmpeg.ts
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/src/stages/props.ts
    - apps/pipeline/src/stages/metadata.ts
    - apps/pipeline/test/e2e-fake.test.ts
    - apps/pipeline/test/cover.test.ts
    - apps/video/src/Eli5Short.tsx
    - packages/core/src/schemas/render-props.ts
    - packages/core/src/metadata/limits.ts
    - packages/core/test/metadata.test.ts
decisions:
  - "ASSUMPTION for owner review in 03-10 (RESEARCH Open Question 1): a cutaway card covers the first min(stock.maxCutawaySec = 5 s, stock.maxCutawayShare = 60%) of its beat, then the beat's own scene plays"
  - "The stock stage computes showMs from config and passes it in props.clips[beatId].showMs; the composition falls back to min(5 s, 60%) only when it is absent"
  - "The card is also shortened so the beat keeps a wipe plus at least one frame of its own scene; a card under 0.5 s is dropped"
  - "The beat scene after a cutaway starts with beat.startMs shifted by the card time, so its item and emphasis cues stay relative to when the scene appears (cues that were spoken during the card show at once)"
  - "A paper wipe covers the hard cut from the card to the beat's scene (same Pattern 10 wipe as beat boundaries)"
  - "Narrow cards (phone) stand beside the mini-Pip on the side away from him; wide cards (window, polaroid) sit at the top of the diagram area, shrunk so Pip only peeks at a corner (under 25% overlap, unit-tested)"
  - "Footage credit lines: 'Footage: <Author> / Pexels (pexels.com)', 'Footage: <Author> / Pixabay'; the fake source gets 'Footage: <Author> (test clip)' so fake runs exercise the credit path"
  - "Only clips actually in props.clips are credited (stale stock_clips rows for beats that were later skipped are left out)"
  - "Credit lines are deduplicated, each capped at 200 chars and all together at 1500 bytes; only the summary is truncated for the 5000-byte description limit"
  - "Beat ids become file names only when they match ^[A-Za-z0-9_-]{1,32}$ (else that cutaway is skipped)"
metrics:
  duration: ~1 h 20 min
  completed: 2026-12-09
---

# Phase 3 Plan 9: Real-world cutaways and footage credits Summary

Each cutaway beat the script picks (0-2) now shows a real stock clip (the fake testsrc2 clip until keys exist) in a phone, window or polaroid card with its label and the mini-Pip watching. The stock stage downloads the clip under the 03-05 guards, codec-checks it with ffprobe, re-encodes it to a card-sized local H.264 file and records attribution in `stock_clips`. The clip is credited on a `Footage:` line in the YouTube description. Any failure skips that cutaway with a warn alert, and the beat plays its animated scene.

## Tasks

| Task | Name | Commit |
| ---- | ---- | ------ |
| 1 | Stock stage fetches, validates and transcodes cutaway clips, records attribution, and falls back on failure | 898cc1a |
| 1 (fix) | Cover test ignores the fake stock clip folder in runsDir | d310e39 |
| 2 | Cutaway card in the video and footage credits in the description | ccbdb52 |

## What was built

- **ffmpeg.ts**: `probeVideoCodec(file)` accepts only h264, hevc or vp9 with dimensions. `transcodeClip(input, output, {width, height, seconds})` runs `-ss 0 -t seconds+0.5`, scale to cover, crop, fps 30, `-an`, libx264 veryfast CRF 24 GOP 30 yuv420p +faststart. Every number is checked with assertNum and range checks. Arguments go through execFile arrays, the output is written to tmp and then renamed.
- **stages/stock.ts**: `fetchCutaways(deps, {jobId, jobDir, script, beatRanges, seed, logger})`. For each beat with a cutaway:
  - `showMs = min(maxCutawaySec, maxCutawayShare x beat)`, and needSec comes from it.
  - Every source is searched in order. A failing source is logged and the next one tried.
  - Candidates go through `rankClips` with seed `<jobId>:<beatId>`. The best one is downloaded with `downloadClip`; `localFileRoot` is set only for the fake provider.
  - The download is probed, then transcoded to `public/clips/<beatId>.mp4` (phone 540x960, window 720x540, polaroid 720x720).
  - The output is hashed and recorded with `repo.stockClips.record`.
  - Per-beat try/catch: a warn log plus `notifier.alert({level:'warn', stage:'stock'})`, and the beat goes into `skipped`.
- **run.ts**: a checkpointed `stock` stage before props. inputSha is `sha256Json({cutaways, stock})` and isValid checks that every clip file exists. An outer try/catch turns any stage error into a warning, so the run continues with no cutaways. `clipsForProps` feeds `buildRenderProps`. The props inputSha includes clips only when there are some, so existing jobs resume unchanged. The props isValid also checks the clip files. Metadata gets the `stock_clips` rows for the beats in `props.clips`.
- **Cutaway.tsx**: a card on the 2D paper background (no 3D canvas under it) with drifting palette dots:
  - Frames: a phone (ink body, speaker and home bars), a window (title bar with three accent dots) or a polaroid (label written in the bottom margin).
  - Styling: 6 px ink outline, hard offset paper shadow, a spring pop-in, a slow tilt and bob, and a rotated captionHi label pill.
  - Clip: `<Video src={staticFile(file)} muted objectFit="cover">` from `@remotion/media`.
  - MiniPip with the style's prop on the pipSide.
- **Eli5Short.tsx**: a beat with a clip renders `Cutaway` for `cutawayFrames(...)`, then its own scene in a Sequence with a shifted `beat.startMs`. A PaperWipe covers the cut. Beats without a clip are unchanged.
- **limits.ts / metadata.ts**: `buildYouTubeMetadata({creditLines})` puts the music line, then the footage lines, then the AI-voice line, then the hashtags. `footageCreditLine` builds the per-provider line. Author text goes through the existing `clean()`, which strips `<>` and emoji (T-03-35). There is no on-screen credit.

## Verification

- `pnpm vitest run --project pipeline stock-stage`: 8 tests.
  - The fake clip lands at clips/b5.mp4 as h264, 30/1, no audio, 720x540, 5-6 s. The stock_clips row has the sha, and no alert is sent.
  - Fallbacks: no acceptable candidate, a source that throws, a download rejected by the host allowlist, and a probe failure on a non-video file. Each one skips the beat with exactly one warn alert on stage 'stock' and does not throw.
  - On resume a cached artifact is reused with no new search. Deleting the clip file triggers a re-fetch.
  - transcodeClip rejects NaN, Infinity, non-integer and zero values; probeVideoCodec rejects a text file.
- `pnpm vitest run --project core`: 212 passed, including the new D-11 credit-lines test (dedupe, order, `<>`/emoji stripped, within 5000 bytes).
- `pnpm vitest run --project video cutaway`: 14 tests. Every frame x caption position x pip side stays inside the content box and the diagram area with Pip overlap under 25%. `cutawayFrames` honours showMs or min(5 s, 60%), leaves room for the wipe, and drops cards under 0.5 s.
- e2e-fake:
  - The CLI run asserts `props.clips` = `{b5: clips/b5.mp4 720x540 window, showMs = floor(min(5000, 60% of beat))}`, that the clip file probes as h264 with no audio, that stock.json exists, and that there is a stock_clips row (b5, fake, "ocean waves beach", sha).
  - The in-process audio-retry run asserts exactly one `Footage: ELI5 test pattern (test clip)` line in the published description.
- `pnpm eli5 run --dry-run` (hermetic: no .env, default.yaml, scratch DB and runs dir): exit 0, outcome dry_run_complete, QA passed on all 10 checks (coverage 220/220 visible), and `public/clips/b5.mp4` is present.
- Visual check (owner memory), on real MP4 frames:
  - A 2 fps contact sheet across the b5 cutaway (28-34 s) shows the window card with the "Real ocean" pill, moving footage, Pip peeking at the lower-left corner, the paper wipe at about 33.1 s, then the beat's comparison scene.
  - The full-video contact sheet shows the cutaway beat among the others.
  - Extra stills of the phone (top captions, Pip right) and polaroid (middle captions, Pip left) variants rendered from the same props: cards inside the content box and captions readable.
  - The first render showed Pip covering about 20% of a centred window card. The layout was changed before commit, and the second render confirms the fix.
- Full suite `pnpm vitest run`: 55 files passed / 2 skipped, 603 tests passed / 3 skipped. `pnpm typecheck` clean.

## Deviations from Plan

### Auto-fixed Issues

1. **[Rule 1 - Bug] cover.test.ts `onlyJob` broke once the stock stage ran.** The fake stock source creates `<runsDir>/_stock-fake`, so "the only directory in runsDir is the job" no longer held. The helper now counts only `j_*` dirs. Commit d310e39.
2. **[Rule 2 - Correctness] Card time travels in props (`ClipSchema.showMs`, optional).** The composition does not know the config. Without this field, `stock.maxCutawaySec` and `maxCutawayShare` would only affect how much footage is downloaded, not how long it shows. `cutawayShowMs` and the defaults live in core, so both sides share one rule.
3. **[Rule 2 - Correctness] The beat scene after a card gets a shifted `startMs`.** Without the shift, the scene's cue times would be counted from the beat start, and its reveals would play late or be cut.
4. **[Rule 2 - Correctness] Credit only the clips shown.** `listForJob` rows are filtered by `props.clips`, so a re-run that later skipped a beat does not credit footage that is not in the video.
5. **[Rule 2 - Security] Beat id file-name whitelist** (`^[A-Za-z0-9_-]{1,32}$`), on top of `StaticFileNameSchema` (T-03-32).
6. **Layout fix after the visual check.** `cutawayCardLayout` places a narrow card beside Pip and a wide card above him, then a unit test pins the overlap below 25%. The plan did not specify the layout. The first render showed Pip covering the footage.
7. **Files outside `files_modified`.** packages/core/src/schemas/render-props.ts (showMs, cutawayShowMs), apps/pipeline/test/cover.test.ts (fix 1) and the new apps/video/test/cutaway.test.ts.

## TDD Gate Compliance

Both tasks were `tdd="true"`. Tests and implementation landed together in each task's feat commit, with no separate RED `test(...)` commit, so the RED gate is not visible in git history. The tests cover every behaviour bullet in the plan.

## Threat Coverage

| Threat | Mitigation in code |
|--------|--------------------|
| T-03-30 malicious media | `probeVideoCodec` (h264/hevc/vp9 only, needs dimensions), then a full re-encode with system ffmpeg through execFile arrays. The composition only loads our `clips/<beatId>.mp4`. |
| T-03-32 path traversal | The file name is code-generated from a whitelisted beat id, and `StaticFileNameSchema` validates `file` in both StockClipSchema and ClipSchema. |
| T-03-34 provenance | One stock_clips row per clip: provider, providerId, page URL, author, author URL, licence, query, download time, sha256. Pixabay safesearch comes from 03-05. |
| T-03-35 description injection | Credit lines go through `clean()` (strips `<>`, emoji and whitespace runs), each line is capped at 200 chars, all lines together at 1500 bytes, and the 5000-byte limit is kept by truncating only the summary. |

## Known Stubs

- The stock provider is still the fake testsrc2 clip, as the owner chose with "skip keys" in 03-05. The real Pexels/Pixabay path is wired and unit-tested with injected fetch, but no live clip has gone through it. 03-10's live check is still blocked until keys are added.

## Requirements

VID-03 (reworded by D-07): script-selected cutaway beats show free stock footage in a framed card, and attribution is recorded for every clip. Delivered on the fake source. Real footage needs the owner's keys.

## Owner review items (for 03-10)

- **Card timing assumption:** min(5 s, 60%) of the beat, then the beat's own scene. It can be changed in config through `stock.maxCutawaySec` / `stock.maxCutawayShare`.
- Card look: window, phone and polaroid stills are in the scratchpad during this run. Judge the look on a real Pexels clip once keys exist.

## Self-Check: PASSED

- Files exist: apps/pipeline/src/stages/stock.ts, apps/pipeline/test/stock-stage.test.ts, apps/video/src/scenes/Cutaway.tsx, apps/video/test/cutaway.test.ts.
- Commits exist on this branch: 898cc1a, d310e39, ccbdb52.

## Post-merge fix (orchestrator)

- **Defect:** the orchestrator's frame check after the wave 5 merge found the spaces next to the active caption word gone in rendered video ("throughall", "thesame."). Spaces between plain words were tight too. In the pop style it was worse: the scaled word ran into its neighbour ("don'tbounce"). The caption data was correct (tokens carry the leading space).
- **Cause (confirmed on stills rendered before the fix):** every caption word has a centered 14 px `WebkitTextStroke`, so 7 px spills past each glyph edge and two neighbours lose a whole stroke width of the space. The active word's colour made the merge obvious. In pop, the 1.12 scale also spills about 6% of the word's width past each side. This is the same problem 03-08 fixed on the cover with `wordSpacing: 0.14em`.
- **Fix:** `strokeWordSpacing(strokePx)` in `apps/video/src/fonts.ts` (about 0.85 x the stroke width; the same as the cover's 0.14em at size/6). The captions, the title card (16 px stroke) and the cover now all use it. Pop words get 7 px of side margin on every word, active or not, so nothing reflows. Pop's scale is capped per word so the spill is at most 20 px per side (estimated at 0.7em per character, an upper bound), which leaves at least about 12 px of visible gap. Short words still get the full 1.12. New test `apps/video/test/caption-spacing.test.ts`.
- **Verification:** stills of all 4 caption styles in both positions with a mid-line word active, the two longest pages in each style, the title card (forced through KeywordCard for the check, then reverted) and the cover. All were checked at full resolution with the caption area cropped. Every word, including both sides of the active word, has a visible gap, and pill's box-shadow and pop's scale stay clear of their neighbours. Pop's wider spacing wraps one 5-word page to 3 lines, which is within the caption band (sized for up to 3 lines). A hermetic fake dry run (pop style, middle) passed qa.json with coverage 220/220, and its frames at 5.0 s and 5.3 s show clear gaps. `pnpm typecheck` and the full `pnpm vitest run` pass.
