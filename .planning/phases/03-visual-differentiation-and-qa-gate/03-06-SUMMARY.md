---
phase: 03-visual-differentiation-and-qa-gate
plan: 06
subsystem: video
tags: [remotion, cut-paper, diagrams, lite-3d, transitions, VID-02]
requires: ["03-04"]
provides:
  - "paper/layout.ts: CONTENT_LIMITS, clampToContentBox, jitteredGrid, parseValueMagnitude, barHeights, partialPolyline"
  - "ProcessFlow, Comparison, ScaleZoom templates; LabeledDiagram layout B; shared Flip, PaperBackdrop, Tag, diagramFrame, freeRange, itemCueS, emphasisS"
  - "scenes/pipMood.ts (role -> PipLite props + look offset) used by Scene3D and MiniPip"
  - "Scene3D variants per scene type (hanging title card, ring of stickers, close-up with hero sticker); ringSlots, camFor, splitKeyWord"
  - "PaperWipe + wipeColor + WIPE_HALF, one per beat boundary in Eli5Short"
  - "video vitest project (apps/video/test)"
affects: [03-07, 03-08, 03-10]
tech-stack:
  added: []
  patterns:
    - "Every on-screen amount comes from a diagram item value; comparison bars are proportional only when every side parses, otherwise equal heights"
    - "Connectors and baselines are drawn before (under) cards and bars; multi-segment arrows are one path grown with partialPolyline"
    - "Beat boundaries: a palette paper panel covers the frame for 3 frames around the cut; no crossfade, so two WebGL canvases never overlap"
    - "Sticker placement falls back (bigger list, smaller size, tighter but face-free clearance) instead of dropping a cast member"
key-files:
  created:
    - apps/video/src/paper/layout.ts
    - apps/video/test/layout.test.ts
    - apps/video/src/scenes/ProcessFlow.tsx
    - apps/video/src/scenes/Comparison.tsx
    - apps/video/src/scenes/ScaleZoom.tsx
    - apps/video/src/scenes/PaperWipe.tsx
    - apps/video/src/scenes/pipMood.ts
  modified:
    - vitest.config.ts
    - apps/video/src/scenes/LabeledDiagram.tsx
    - apps/video/src/scenes/registry.tsx
    - apps/video/src/scenes/Scene3D.tsx
    - apps/video/src/scenes/MiniPip.tsx
    - apps/video/src/Eli5Short.tsx
    - apps/pipeline/test/render-3d.test.ts
decisions:
  - "pipMood moved to scenes/pipMood.ts: PipLite.tsx is owned by 03-07, so 'curious' and 'nod' are made by moving PipLite's look target (lookUp offset scaled by target distance). The old pipMood in PipLite.tsx is now unused; 03-07 can delete it"
  - "The opening title_card draws its hook on a hanging paper card with the same TITLE_CARD_MS timing as TitleCard, so hiddenUntilMs and QA coverage are unchanged. TitleCard.tsx is untouched (still used by KeywordCard)"
  - "Comparison: the 'larger side' spark fires only when bars are proportional; with no parsed amounts there is no larger side"
  - "ProcessFlow step badges (1, 2, 3) are ordinal markers, not amounts; all amounts still come from item values"
  - "Wipe colour cycles accent1/2/3 by boundary index; the panel fully covers frames boundary-1..boundary+1"
metrics:
  duration: "~45 min"
  completed: 2026-12-08
  tasks: 2
  files: 14
---

# Phase 3 Plan 06: Diagram family, 3D variants, Pip moods and paper wipes Summary

Each of the 7 scene types now has its own template. There are 4 data-driven 2D cut-paper diagrams (labeled diagram with layouts A/B, process flow, comparison, scale/zoom) and 3 lite-3D variants (hanging title card, ring of analogy stickers, close-up character moment). Pip's mood follows the beat role. A palette paper wipe sits on each beat boundary, and the scene hard-cuts underneath while the wipe covers the frame.

## What was built

**Task 1 (a70b73e RED, 10d8bfe GREEN): templates and layout helpers**
- `paper/layout.ts` (pure):
  - `clampToContentBox`: keeps a box inside x 60-900, y 240-1420.
  - `jitteredGrid`: seeded with remotion `random`, jitter of ±30% of a cell, so any two points are at least 40% of a cell apart.
  - `parseValueMagnitude`: handles digits, thousands commas, "x" before or after, %, number words, scale words, and half/quarter/twice/double/triple/dozen. Returns null for "lots", "a few" and similar.
  - `barHeights`: proportional only when every side parses, with a minimum visible height; otherwise equal heights with no largest side.
  - `partialPolyline`.
  - 30 unit tests in the new `video` vitest project.
- `ProcessFlow`:
  - Step cards in spoken order. Layout A is a vertical zigzag; layout B is a snake (2 per row).
  - Each card uses the free range of its row (the content box minus the mini-Pip box).
  - One-path elbow connectors with round joins grow into the next card before it pops on its cue, and are drawn under the cards.
  - Each card shows its cast icon and number badge; the active step is lifted.
- `Comparison`:
  - Bars on one baseline, on the side away from Pip.
  - Heights come from `barHeights` → `parseValueMagnitude(item.value)`.
  - Label and value tags wrap inside their column; the side's icon sits above its bar.
  - A paper starburst appears behind the larger side on emphasisMs, only when heights are proportional.
  - The baseline is drawn first (under the bars).
- `ScaleZoom`:
  - Nested discs, each 0.3x its parent.
  - The 2D camera zooms exponentially into the next level over the 0.8 s before its cue.
  - Level label and value pills (clamped) and the level icon (item cast, or the subject for level 0).
  - Jittered-grid specks inside the current level.
- `LabeledDiagram`:
  - Layout B: the subject sits opposite Pip, labels stack on Pip's side above the mini-Pip, and values sit on the pointers.
  - Shared `PaperBackdrop` now adds a wavy paper ground band with a jittered-grid confetti field, so the bottom third is filled on every 2D beat.
- `registry.tsx`: process_flow, comparison and scale_zoom map to their templates. `KeywordCardWithPip` is no longer routed (still exported).

**Task 2 (c228597; fix cd4989d): 3D variants, moods, wipes, stills**
- `pipMood.ts`:

  | Role | Pip's mood |
  |---|---|
  | hook, question | curious look-up |
  | wrong_guess | squint |
  | reveal, wow | spark on emphasisMs (or 40% into the beat) |
  | callback | nod |
  | close | wave |
  | other | idle (PipLite bob and blinks) |

  `moodLook` applies the look offset.
- `Scene3D`:
  - `title_card`: a hanging paper card with strings and pins, swinging gently. The key word gets a captionHi marker. Pip looks up.
    - Opening card: shows the hook for TITLE_CARD_MS, then is pulled up out of the sky.
    - Later card: drops in on the emphasis cue. With top captions it stands below Pip without strings.
  - `analogy_scene`: stickers on a ring around Pip's head, each drifting on a small loop. If they do not fit, it falls back to smaller stickers or a tighter (still face-free, 120 px) clearance rather than dropping a cast member. The camera pulls back slightly.
  - `character_moment`: the camera moves 40% closer, Pip waves and sparks on the emphasis word, and one hero sticker is shown (1.3x when a big slot is free, otherwise normal size).
- `PaperWipe`:
  - A palette accent panel with torn ink edges, sweeping left to right over 13 frames centred on each boundary and fully covering 3 frames.
  - `Eli5Short` mounts one per boundary at absolute time, above the scenes and below the captions. No TransitionSeries.
- `render-3d.test.ts`:
  - A 7-beat fixture (one beat per scene type, with realistic diagram data) renders one still per beat. Each still is asserted non-flat over the whole frame and over the upper content area.
  - A boundary-frame still asserts that the wipe's accent colour dominates a central strip (each channel within 20).
  - All stills are copied to `runs/stills/` (gitignored).
  - The old diagram still moved from 3800 ms to 3500 ms, because 3800 now lands inside the wipe.

## Verification

- `pnpm typecheck`: clean (3 packages).
- `pnpm vitest run --project video`: 30/30.
- `pnpm vitest run`: 47 files passed, 2 skipped (513 tests passed, 3 skipped), including render-3d (11 stills) and the e2e fake run.
- `pnpm eli5 run --dry-run` (hermetic: no .env, default.yaml, local runs dir and file: DB): `dry_run_complete`, and `qa.json` passed.
  - 1080x1920 h264 30/1, 71.79 s, -14.0 LUFS, -7.9 dBTP
  - no black frames, no freeze before 70.57 s, no dead air
  - coverage 220/220 visible and matched
  - drift skipped (the fake voice has no onsets, as before)
  - render 62 s
- `runs/stills/` has 11 PNGs:
  - 7 scene types (`scene-b1-title_card` … `scene-b7-character_moment`)
  - `wipe-b1-b2`
  - 3 legacy stills
- Visual check: a 24-frame contact sheet of the real dry-run MP4 plus every still. It shows:
  - the hanging hook card with "blue" marked
  - a process flow with elbow arrows
  - a scale_zoom moving from sand to breath to tiny bits
  - labeled diagrams
  - comparison bars (equal when only one side has a value, 1:5 in the fixture)
  - the closing "Same air" hanging card with the "You" sticker
  - the squint on wrong_guess and the wave on close

  No label leaves the content box, and no sticker covers Pip's face.
- Acceptance greps:
  - the registry names the three new templates
  - `parseValueMagnitude` is used in Comparison.tsx
  - there is no Math.random or dangerouslySetInnerHTML in scenes/
  - `name: 'video'` appears once in vitest.config.ts
  - Scene3D has 16 matches for the 3 variant names
  - PaperWipe appears in Eli5Short, and TransitionSeries appears 0 times
  - pipMood.ts has 6 role matches

## Deviations from Plan

1. **[Rule 3 - Blocking] pipMood location and nod/look-up.** PipLite.tsx is owned by 03-07 and has no nod or look-up props. The mood map therefore lives in `scenes/pipMood.ts`, and "curious" and "nod" move the look target instead. The old `pipMood` in PipLite.tsx is left in place, unused.
2. **[Rule 1 - Bug, found in stills] Analogy sticker dropped.** With the orbit camera and middle captions, only 3 of 4 cast stickers fitted (03-04's slot logic had the same limit).
   - Added `ringSlots` with dense-grid, smaller-size and tighter-clearance fallbacks; label font scales with sticker size.
   - Verified: all 4 fit for orbit, pushIn and overhead with middle captions.
   - Commit: c228597.
3. **[Rule 1 - Bug, found in stills] Character-moment hero dropped.** The 1.3x hero sticker had no free slot near the close-up Pip. It now falls back to normal size. Commit: c228597.
4. **[Rule 1 - Bug, found in stills] ScaleZoom icons.** Outer levels the camera had zoomed past still showed their icon floating outside the focus. These icons are now hidden. Commit: cd4989d.
5. **Test timing.** The existing labeled-diagram still at 3800 ms now falls inside the boundary wipe, so it moved to 3500 ms. This is expected with the new wipe.

## Known Stubs

- `KeywordCardWithPip` is still exported from KeywordCard.tsx, but no scene type uses it any more.
- The old `pipMood` in `three/PipLite.tsx` is unused; it is left for 03-07, which owns that file.

## Threat Flags

None beyond the plan's threat model:
- T-03-41: all diagram labels and values are React text nodes, and there is no dangerouslySetInnerHTML in scenes/.
- T-03-42: bar proportions come only from `parseValueMagnitude(item.value)`, with no constants.
- T-03-43: wipes are used instead of crossfades, and 3D beats never mount MiniPip.

## Notes for downstream plans

- 03-07: `pipMood` in `three/PipLite.tsx` can be deleted. If PipLite gains real nod or look-up props, map `PipMoodProps.lookUp` onto them.
- Comparison with values only on some sides shows equal bars. The writer prompt could ask for an amount on every comparison side so the bars become proportional.

## Self-Check: PASSED

- FOUND: apps/video/src/paper/layout.ts, apps/video/test/layout.test.ts, apps/video/src/scenes/ProcessFlow.tsx, Comparison.tsx, ScaleZoom.tsx, PaperWipe.tsx, pipMood.ts
- FOUND commits: a70b73e, 10d8bfe, cd4989d, c228597
