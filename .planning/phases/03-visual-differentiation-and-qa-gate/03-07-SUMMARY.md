---
phase: 03-visual-differentiation-and-qa-gate
plan: 07
subsystem: style
tags: [remotion, three, style, contrast, captions, VID-04]
requires: ["03-02", "03-03", "03-04", "03-06"]
provides:
  - "config/style.yaml: 6 palettes, 4 caption styles x 2 positions, 4 settings, 8 Pip props, 3 cameras (paths.styleFile)"
  - "core style/contrast.ts: relativeLuminance, contrastRatio, bt709Luma"
  - "core StyleCatalogSchema (contrast rule + luma floor superRefine), DECOR_IDS, PIP_PROP_IDS, CONTRAST_RULES"
  - "core style/pick.ts: pickStyle, STYLE_HISTORY, tagScore"
  - "pipeline stages/style.ts: pickStyleStage (called from pickVariationStage), loadStyleCatalog"
  - "video: CaptionPage captionStyle (color/pill/underline/pop), three/decor.tsx (11 decor ids), three/pipProps.tsx (8 props), Island layoutDecor + setting ground tint, PipLite/MiniPip prop slot, camProgress"
affects: [03-08, 03-10]
tech-stack:
  added: []
  patterns:
    - "Style pools live in config/style.yaml; every id the config can name (decor, prop) is an enum in core and has a renderer, checked by a video test"
    - "Contrast and luma rules run when the catalog loads; a bad palette is a ConfigError naming style.yaml and palettes.<i>.<field>"
    - "Style pick mirrors pickVariation: one mulberry32(hashSeed(seed)) stream, hard no-repeat vs previous job, soft 5-job triple rule relaxed when exhausted"
    - "The style is recorded inside the checkpointed variation stage; a job that already has a valid style keeps it"
key-files:
  created:
    - config/style.yaml
    - packages/core/src/style/contrast.ts
    - packages/core/src/style/pick.ts
    - packages/core/test/contrast.test.ts
    - packages/core/test/style-pick.test.ts
    - apps/pipeline/src/stages/style.ts
    - apps/pipeline/test/style-stage.test.ts
    - apps/pipeline/test/palette-black.test.ts
    - apps/video/src/three/decor.tsx
    - apps/video/src/three/pipProps.tsx
    - apps/video/test/style-render.test.ts
  modified:
    - packages/core/src/schemas/style.ts
    - packages/core/src/schemas/config/index.ts
    - packages/core/src/index.ts
    - config/default.yaml
    - apps/pipeline/src/config.ts
    - apps/pipeline/src/adapters/llm/prompts.ts
    - apps/pipeline/src/stages/variation.ts
    - apps/pipeline/test/real-config.test.ts
    - apps/pipeline/test/container.test.ts
    - apps/video/src/captions/CaptionPage.tsx
    - apps/video/src/three/Island.tsx
    - apps/video/src/three/CameraRig.tsx
    - apps/video/src/three/PipLite.tsx
    - apps/video/src/Eli5Short.tsx
    - apps/video/src/Cover.tsx
    - apps/video/src/scenes/Scene3D.tsx
    - apps/video/src/scenes/MiniPip.tsx
    - apps/video/src/scenes/KeywordCard.tsx
    - apps/video/src/scenes/Comparison.tsx
    - apps/video/src/scenes/ProcessFlow.tsx
    - apps/video/src/scenes/LabeledDiagram.tsx
    - apps/video/src/scenes/ScaleZoom.tsx
decisions:
  - "Hard rule wins over topic match: an ocean topic right after a beach video gets another setting"
  - "Contrast checks captionStroke for every style (all words keep the outline) and pillBg only when 'pill' is in the pool"
  - "Decor and prop ids are enums in core (DECOR_IDS, PIP_PROP_IDS), so a typo in style.yaml fails config load instead of rendering nothing"
  - "Props match on question words only and never repeat back to back; settings match on question and category"
  - "Prop colours are fixed per prop (not from the palette) and no prop covers Pip's eyes or antenna spark (D-13)"
  - "bt709Luma moved to style/contrast.ts (still exported from @eli5/core)"
metrics:
  duration: "about 75 min"
  completed: 2026-12-09
---

# Phase 3 Plan 07: Per-video style pick and render Summary

Each job now picks a palette, caption highlight style and position, island setting, Pip prop, camera move, Pip side and diagram layout from `config/style.yaml`. The pick is seeded, never repeats palette, setting, caption style or prop back to back, and avoids repeating a (palette, setting, caption style) triple within 5 jobs. It is matched to the topic (ocean goes to beach, planets to spaceRock, ice to snow). The pick is recorded in `job_variations.style` and the render uses it. A palette that fails the WCAG contrast rule or the blackdetect luma floor fails config load.

## What was built

**Task 1 (21f7dab, fix 224cf7b): pools, contrast gate and seeded pick**
- `style/contrast.ts`: WCAG 2.x relative luminance and contrast ratio, plus BT.709 luma, hand-written with no dependency.
- `StyleCatalogSchema` with a `superRefine` that adds one issue per failing palette and backing. The rules:
  - captionText vs captionStroke (and vs pillBg when pill is pooled) at least 4.5
  - captionHi vs backing at least 3.0
  - backing vs sky and vs bg at least 3.0
  - ink vs paper at least 4.5
  - bg and sky luma at least 0.12
  Issue paths are `palettes.<i>.<field>` and the message names the palette id. The schema also rejects duplicate ids and unknown decor or prop ids.
- `pickStyle`: per-dimension hard filter against the previous job, a soft 5-job triple filter that is relaxed when nothing is left, topic-scored settings, and a prop that is never the previous one and is matched on question words. Position, camera (not the previous one), Pip side and layout all come from the same stream.
- `pickStyleStage`: returns an existing valid recorded style unchanged. Otherwise it loads the catalog and topic, builds history from `recentStyles` (dropping the job's own row and any invalid rows), seeds with sha256(jobId + topicId + 'style') and calls `setStyle`. It is called from `pickVariationStage` after `variations.record`.
- `paths.styleFile` was added to the config schema, `default.yaml` and `loadConfig`.

**Task 2 (0a251f5): render the picked style**
- `CaptionPage` draws four highlight styles. Every word keeps its stroke backing and stays visible in all of them:
  - color: the active word in captionHi
  - pill: a pillBg pill drawn with a box-shadow spread, so the text never reflows
  - underline: a captionHi bar with a stroke edge
  - pop: captionHi plus a 1.12 scale using transform only
- `decor.tsx` adds 11 low-poly decor ids: tree, palm, beachUmbrella, shell, snowman, pineSnow, iceRock, crater, rockSpire, plus the sky pieces cloud and tinyStar. They use Toon/Glow materials and flat contact discs.
- `Island` tints the ground for each setting (sand, snow, grey moon rock) and decor uses that tinted ground. `layoutDecor` jitters up to 6 slots, seeded per style. Every slot is behind or beside Pip, at least 1.5 from him, and inside the rim.
- `pipProps.tsx` adds 8 props in PipLite's head group. `PipLite`, `MiniPip`, `Scene3D`, the five 2D scene callers and `Cover` all pass `seed.propId`, so 2D beats, 3D beats and the cover match.
- `CameraRig`: progress is 85% smoothstep plus 15% linear, so the camera still moves at the end of a beat. `overhead` now eases down while drifting sideways.
- The unused old `pipMood` and `PipMood` were removed from `PipLite.tsx` (they now live in `scenes/pipMood.ts`).

## Verification

- `pnpm typecheck` is clean.
- Test results:
  - core: 19 files and 211 tests at Task 1, plus the new prop no-repeat assertions
  - pipeline style, palette and real-config tests
  - video tests (38)
  - full suite: 52 files passed, 2 skipped (572 tests passed). The video style-render test was added after that run, so it was run on its own (video project: 38 passed).
- There were four fake dry runs against a scratch DB (no .env, no live DB). All passed QA, including the every-word caption coverage check. Picks:
  - mintLab / pill / top / spaceRock / goggles / pushIn
  - snowMorning / pop / top / snow / goggles / overhead
  - meadowDay / pill / top / spaceRock / goggles / pushIn (before the prop fix)
  - mintLab / pop / top / beach / beanie / overhead
- Contact sheets of real `video.mp4` frames show a different palette, caption style and island for each run.
- Forced-style stills from a real job's props covered all 4 caption styles, all 4 settings and all 8 props on both 3D Pip and mini-Pip. Eyes and antenna stay visible with every prop.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The prop was the same on every science topic**
- **Found during:** Task 2 verification (all 3 dry runs picked goggles)
- **Issue:** the category "science-nature" matched the goggles tag "science", and topic match ran before the no-repeat rule.
- **Fix:** props avoid the previous prop first and match on question words only. The 'science' tag was removed from goggles. A test now checks that the prop never repeats back to back and that at least 6 props appear in 50 jobs.
- **Commit:** 224cf7b

**2. [Rule 3 - Blocking] Files outside the plan's list had to pass the style through**
- `Eli5Short.tsx` passes `captionStyle` to CaptionPage. `Scene3D.tsx`, `MiniPip.tsx`, the five 2D scene files and `Cover.tsx` pass `prop`. Each edit is a single prop. Without them the picked caption style and prop would silently never render, which the owner rule forbids.
- `apps/pipeline/test/container.test.ts` expected `DEFAULT_STYLE` ('meadow'). It now expects the recorded style.

**3. [Rule 2] Unknown ids fail at load**
- Decor and prop ids are enums in core, and a video test checks that each one has a renderer. This keeps a config typo from rendering an empty island or no prop.

**4. Visual fixes found on real frames**
- The sunglasses read as a second pair of eyes. They are now pink-framed and tilted back on the crown.
- The beanie brim covered the tops of Pip's eyes. It was raised.
- Craters on spaceRock used the palette's green ground. Decor now uses the tinted setting ground.

## TDD Gate Compliance

Task 1 was written with its implementation and tests in the same commit (`feat`). There is no separate `test(...)` RED commit. All behaviours in the plan's `<behavior>` block are covered by `contrast.test.ts`, `style-pick.test.ts`, `style-stage.test.ts`, `palette-black.test.ts` and `real-config.test.ts`.

## Follow-ups

- Writer prompt (from 03-06): this plan did not change `config/prompts/script.md`. Comparison bars scale only when every side has a numeric value, so add one line to the script prompt asking for an amount on every comparison side.
- Overhead camera on the spaceRock setting shows mostly flat grey ground with little decor in frame. A setting-specific accent (a few extra small rocks near the front rim) could help later.
- Caption word spacing is tight under the 14 px stroke in every style. This predates this plan and is unchanged.

## Known Stubs

None.

## Threat Flags

None. The style JSON is still parsed with `ResolvedStyleSchema` on read, as T-03-20 requires.

## Self-Check: PASSED

- The created files exist: config/style.yaml, core style/contrast.ts and style/pick.ts, pipeline stages/style.ts, and video three/decor.tsx and three/pipProps.tsx.
- The commits exist: 21f7dab (Task 1), 224cf7b (fix), 0a251f5 (Task 2).
- STATE.md and ROADMAP.md were not touched.
