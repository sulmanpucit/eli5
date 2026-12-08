---
phase: 03-visual-differentiation-and-qa-gate
plan: 04
subsystem: video
tags: [remotion, three, lite-3d, cut-paper, captions, VID-02]
requires: ["03-03"]
provides:
  - "apps/video/src/timeline.ts (ramp, pop, life, lerp, lerp3, mixHex)"
  - "three/ kit: Toon/Glow, PipLite + PIP_COLORS + pipMood, Island (decor by id), CameraRig (cameraAt orbit|pushIn|overhead, projectToScreen), Lights"
  - "paper/ kit: Paper, PCircle, Strip (one path), PArrow, Pill (clamped), wavePath, CONTENT_BOX, clampCenter, PaletteProvider/usePalette, Icon"
  - "Scene3D (title_card, analogy_scene, character_moment), LabeledDiagram, MiniPip + miniPipBox, diagramArea, KeywordCardWithPip, SceneErrorBoundary"
  - "RenderProps.threeDpr (optional, from config render.threeDpr) and SceneProps.threeDpr"
affects: [03-06, 03-07, 03-08, 03-10]
tech-stack:
  added: []
  patterns:
    - "One WebGL canvas per frame: full-frame canvas on 3D beats, the 360x440 mini-Pip canvas on 2D beats only"
    - "Camera is a pure function of beat-local time; Pip's head is projected to screen to keep stickers off his face"
    - "Every sticker, pill and label is clamped into the key-content box x 60-900, y 240-1420 and kept out of the caption band"
    - "Captions and the title card use WebkitTextStroke + paintOrder 'stroke fill' (no blur)"
key-files:
  created:
    - apps/video/src/timeline.ts
    - apps/video/src/three/Toon.tsx
    - apps/video/src/three/PipLite.tsx
    - apps/video/src/three/Island.tsx
    - apps/video/src/three/CameraRig.tsx
    - apps/video/src/three/Lights.tsx
    - apps/video/src/paper/paper.tsx
    - apps/video/src/paper/Icon.tsx
    - apps/video/src/paper/PaletteContext.tsx
    - apps/video/src/scenes/Scene3D.tsx
    - apps/video/src/scenes/LabeledDiagram.tsx
    - apps/video/src/scenes/MiniPip.tsx
    - apps/video/src/scenes/SceneErrorBoundary.tsx
    - apps/pipeline/test/render-3d.test.ts
  modified:
    - apps/video/src/scenes/registry.tsx
    - apps/video/src/scenes/KeywordCard.tsx
    - apps/video/src/Eli5Short.tsx
    - apps/video/src/TitleCard.tsx
    - apps/video/src/captions/CaptionPage.tsx
    - packages/core/src/schemas/render-props.ts
    - apps/pipeline/src/stages/props.ts
    - apps/pipeline/test/e2e-fake.test.ts
decisions:
  - "threeDpr reaches the composition as an optional RenderProps field set by the props stage from config.render.threeDpr (the composition cannot read config); absent means 0.75"
  - "process_flow, comparison and scale_zoom use KeywordCardWithPip (card + mini-Pip) until 03-06, so Pip is in every beat (D-02); the plain KeywordCard stays the error fallback so a WebGL failure never reaches the fallback"
  - "Opening title_card (startMs 0) shows the hook question for TITLE_CARD_MS and stickers start after it; a later title_card shows the emphasis as a headline pill on its cue"
  - "Diagram and sticker layout depend on captionPosition: the caption band (top 240-560, middle 1120-1450) is kept clear; the mini-Pip sits at the bottom of the diagram area on pipSide with x <= 900"
  - "Pip mood: spark on every beat's emphasis cue, squint on wrong_guess, wave on close and at the start of the hook (03-06 refines per role)"
metrics:
  duration: "~40 min"
  completed: 2026-12-08
  tasks: 2
  files: 22
---

# Phase 3 Plan 04: The spike look, data-driven Summary

The video now has the spike look, built from script data. 3D beats (title_card, analogy_scene, character_moment) show Pip on his lite-3D island with a slow camera move, and the beat's cast pops in as cut-paper sticker cards. The labeled_diagram beat is a 2D cut-paper diagram: subject icon, label pills on spoken cues and a small reacting 3D Pip. Captions use a solid stroke instead of a blur. A scene that throws falls back to the KeywordCard. A fake dry run passes every QA check.

## What was built

**Task 1 (f54316a): spike kit port and Scene3D**
- `timeline.ts`: only ramp, pop, life, lerp, lerp3 and mixHex. No WORDS, `at`, T or PAL.
- `three/Toon.tsx`: unchanged from the spike.
- `three/PipLite.tsx`:
  - fixed `PIP_COLORS` (D-13)
  - face-camera clamp
  - blink seeded with `random('pip-blink-i')`
  - spark, squint and wave
  - contact-shadow disc
  - a `children` head slot for 03-07 props
  - `pipMood(beat, t)`: spark on the emphasis cue, squint on wrong_guess, wave on close and the hook
- `three/Island.tsx`: ground from `palette.ground`, decor from `setting.decor` through a `DECOR` id map (tree, cloud now; unknown ids are skipped). Clouds drift so 3D beats never freeze.
- `three/CameraRig.tsx`:
  - `cameraAt(preset, t, durS)` is a pure function for orbit, pushIn and overhead
  - `projectToScreen` computes where Pip's head lands on screen
  - CameraRig applies the camera in useLayoutEffect
- `three/Lights.tsx`: hemisphere light, warm key and cool fill. No shadows.
- `paper/paper.tsx`: Paper, PCircle, Strip, PArrow, Pill and wavePath, plus CONTENT_BOX and clampCenter.
  - Ink and paper colours come from `PaletteContext`.
  - Strip is one `<path>` with round joins, so there are no seams (D-04).
  - Pill clamps its centre into x 60-900, y 240-1420.
- `paper/Icon.tsx`: the package SVG body on an ink-outlined paper disc with a hard offset shadow. The body is drawn twice (once with a wide ink stroke) to get a sticker outline. This is the only `dangerouslySetInnerHTML`.
- `scenes/Scene3D.tsx`:
  - full ThreeCanvas at `threeDpr ?? 0.75`, `flat`
  - DOM sticker overlay of up to 4 cast items, popping at even cues after the title card
  - each sticker is clamped to the content box, kept out of the caption band, and kept at least 210 px from Pip's projected head at the start, middle and end of the beat
  - the opening title_card shows the hook question (TitleCard); a later title_card shows its emphasis as a headline pill, and stickers avoid that box
- `registry.tsx`: title_card, analogy_scene and character_moment map to Scene3D.

**Task 2 (6c02d87): labeled diagram, mini-Pip, error fallback, captions, tests**
- `LabeledDiagram`:
  - subject icon at the top of the diagram area (the content box minus the caption band)
  - 2-4 label pills that pop at `itemCuesMs`, each with a one-path pointer that grows toward the subject
  - a value shown as an accent pill (for example "5x")
  - paper-flip entrance and drifting palette backdrop
  - the mini-Pip box at the bottom of the area on pipSide
- `MiniPip`: 360x440 canvas at dpr 1 with MiniCam (spike B). `miniPipBox` keeps x at 900 or less.
- `KeywordCardWithPip` (process_flow, comparison and scale_zoom until 03-06): the card sits above a mini-Pip.
- `SceneErrorBoundary`: wraps each beat scene in Eli5Short (layer order unchanged) and falls back to the plain KeywordCard.
- `CaptionPage`: `WebkitTextStroke: 14px captionStroke` plus `paintOrder: 'stroke fill'`; the active word is drawn in captionHi. Paging and position are unchanged.
- `render-3d.test.ts`: bundles once and renders 3 stills from fixture props. It asserts grey-level stddev > 8 for:
  - the upper 3D region of a cast-free 3D beat, where only WebGL can vary
  - the labeled-diagram frame
  - the mini-Pip region
  - a sticker frame
- `e2e-fake.test.ts`: additionally asserts that a 3D title_card beat exists, that a labeled_diagram beat has 2 or more items, and that `props.threeDpr` is 0.75.

## Verification

- `pnpm typecheck`: clean (3 packages).
- `pnpm vitest run`: 45 files passed, 2 skipped (446 tests passed, 3 skipped). This includes render-3d.test.ts and the e2e fake run.
- `pnpm eli5 run --dry-run` was hermetic: no .env, default.yaml, scratch runs dir and a file: DB. It ran after Task 1 and again after Task 2. The final run gave `dry_run_complete` and `qa.json` passed:
  - 1080x1920 h264 30/1 yuv420p, 71.79 s, -14.0 LUFS
  - no black frames, no freeze before 70.57 s, no dead air
  - coverage 220/220 visible
  - drift was skipped (the fake voice has no onsets, as before)
- Render time on the Mac (angle): about 70 s for the 72 s video, roughly the same as 03-03.
- Visual check of the real MP4: a 24-frame contact sheet plus single frames at 1.0 s, 25.5 s and 69 s, and the test stills.
  - b1: island, Pip, hook question.
  - b4/b6: labeled diagrams with label pills and pointers; Pip watches bottom-left.
  - b2/b3/b5/b7: keyword card with the mini-Pip.
  - b8: island with the "You" sticker and the "Same air" headline, which no longer overlap.
  - Stroke captions are readable on the sky, the grass and the paper.
  - No sticker covers Pip's face.
- Acceptance greps:
  - no Math.random, Date or useFrame in three/, paper/ or scenes/
  - no castShadow or shadowMap
  - `fluent-emoji-flat` appears 0 times in apps/video/src
  - `dangerouslySetInnerHTML` appears only in paper/Icon.tsx
  - WebkitTextStroke is present in CaptionPage, and blur/24px is absent
  - SceneErrorBoundary is used in Eli5Short; LabeledDiagram and Scene3D are in the registry

## Deviations from Plan

1. **[Rule 3 - Blocking] threeDpr plumbing.** The composition cannot read config, and RenderProps v2 had no field for it.
   - Added an optional `threeDpr` to RenderPropsSchema and SceneProps (absent means 0.75). The props stage sets it from `config.render.threeDpr`.
   - Files: packages/core/src/schemas/render-props.ts, apps/pipeline/src/stages/props.ts (Task 1). This is additive; old props.json files still parse.
2. **[Rule 2 - D-02, no silent drop] Pip on every beat.** The plan kept process_flow, comparison and scale_zoom on the plain KeywordCard, which would leave those beats without Pip and break the "Pip in every beat" truth.
   - Added `KeywordCardWithPip` (card + mini-Pip) for those three scene types until 03-06 replaces them.
   - The plain KeywordCard stays the error fallback, so a WebGL failure in a scene cannot crash inside the fallback.
3. **[Rule 2 - D-03 perf rule] TitleCard blur.** The TitleCard used a 24 px blurred text-shadow, and it now draws over the full-frame 3D canvas. It now uses the same stroke technique as the captions. KeywordCard passes `palette.paper` as the stroke.
4. **[Rule 1 - Bug, found in visual check] Headline vs sticker overlap.** On the closing title_card, the "Same air" headline overlapped the "You" sticker. The headline now reserves its box, and sticker slots skip it. Pip's face clamp was also tightened (maxAway 0.55) so his face stays readable when he looks at a sticker.
5. **Extra.** All three camera presets (orbit, pushIn, overhead) are implemented, not only orbit. They are simple pure functions; 03-06/03-07 can tune them.

## Known Stubs

- `registry.tsx`: process_flow, comparison and scale_zoom render `KeywordCardWithPip`. This is intentional; 03-06 registers their templates.
- `Island` decor covers only `tree` and `cloud`. Other ids are skipped by design until 03-07 adds them (decor.tsx).
- `PipLite` children slot: no per-video prop yet (03-07 pipProps).
- `CaptionPage`: only the `color` highlight style is drawn; 03-07 adds pill, underline and pop.

## Threat Flags

None beyond the plan's threat model:
- T-03-15: labels, values, emphasis and cast labels are React text nodes. The single `dangerouslySetInnerHTML` (Icon.tsx) takes only `icons[castId].body` from the props, which the pipeline resolved from the icon package.
- T-03-16: render-3d.test.ts uses the configured gl backend (`resolveGl('auto')`) and asserts the frames are not flat.
- T-03-17: one WebGL canvas per frame (a 3D beat never mounts MiniPip), dpr 0.75, no shadow maps, no blur.

## Notes for downstream plans

- 03-06: `pipMood` lives in `three/PipLite.tsx`. `diagramArea` and `itemSlots` are in LabeledDiagram.tsx, and `miniPipBox` is in MiniPip.tsx, for reuse by the other templates. Scene3D exports `stickerSlots` and `DEFAULT_THREE_DPR`.
- Screen layout for DEFAULT_STYLE (middle captions, orbit): Pip's head is at about (550-640, 811), and his feet are at about y 1085.
- To keep test stills for a visual check, set `ELI5_STILLS_DIR=<dir>` when running render-3d.test.ts.

## Self-Check: PASSED

- FOUND: apps/video/src/scenes/Scene3D.tsx, LabeledDiagram.tsx, MiniPip.tsx, SceneErrorBoundary.tsx, apps/video/src/paper/Icon.tsx, apps/pipeline/test/render-3d.test.ts
- FOUND commits: f54316a, 6c02d87
