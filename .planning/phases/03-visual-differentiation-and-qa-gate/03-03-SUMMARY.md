---
phase: 03-visual-differentiation-and-qa-gate
plan: 03
subsystem: video
tags: [timeline, render-props, style, icons, remotion, render-config, VID-02, WR-10]
requires: ["03-01", "03-02"]
provides:
  - "beatRanges / cueMs / rendererFor (packages/core/src/timeline/beats.ts)"
  - "StyleSeedSchema, PaletteSchema, SettingSchema, ResolvedStyleSchema, DEFAULT_STYLE, bt709Luma, MIN_BG_LUMA"
  - "RenderProps v2 (fps, captionPaging, hiddenUntilMs, beats, style, icons, clips), RenderBeatSchema, ClipSchema, IconSchema, SceneProps"
  - "render config: gl auto|swangle|angle, concurrency, x264Preset, jpegQuality, threeDpr; captions.mode"
  - "resolveIcon / resolveCastIcons (Fluent Emoji Flat, pipeline only)"
  - "bundleComposition, resolveGl, renderVideo({render, serveUrl?})"
  - "scenes/registry.tsx sceneFor() and the KeywordCard fallback scene"
affects: [03-04, 03-05, 03-06, 03-07, 03-08, 03-09, 03-10]
tech-stack:
  added: ["three 0.187.0", "@react-three/fiber 9.8.2", "@remotion/three 4.0.539", "@types/three 0.187.0", "@iconify-json/fluent-emoji-flat 1.2.6"]
  patterns:
    - "Beat timing from caption indices (no fuzzy alignment); a word-count mismatch throws"
    - "Icon bodies resolved in the pipeline; the 8.5 MB icon set never enters the bundle"
    - "Composition = palette bg + one Sequence per beat + captions + absolute-time audio"
    - "QA reads paging and hiddenUntilMs from props, so it checks what the renderer draws"
key-files:
  created:
    - packages/core/src/timeline/beats.ts
    - packages/core/src/schemas/style.ts
    - packages/core/test/beats.test.ts
    - packages/core/test/render-props.test.ts
    - packages/core/test/fixtures/phase2-beats.json
    - apps/pipeline/src/stages/icons.ts
    - apps/pipeline/test/props.test.ts
    - apps/video/src/scenes/registry.tsx
    - apps/video/src/scenes/KeywordCard.tsx
  modified:
    - apps/video/package.json
    - apps/pipeline/package.json
    - pnpm-lock.yaml
    - packages/core/src/schemas/render-props.ts
    - packages/core/src/schemas/config/index.ts
    - packages/core/src/index.ts
    - packages/core/test/schemas.test.ts
    - apps/pipeline/src/config.ts
    - apps/pipeline/src/stages/props.ts
    - apps/pipeline/src/stages/render.ts
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/test/render.test.ts
    - apps/pipeline/test/container.test.ts
    - apps/pipeline/test/e2e-fake.test.ts
    - apps/video/src/Root.tsx
    - apps/video/src/Eli5Short.tsx
    - apps/video/src/TitleCard.tsx
    - apps/video/src/captions/CaptionPage.tsx
    - config/default.yaml
    - .env.example
decisions:
  - "Task 1: the owner replied \"packages approved\" on 2026-12-07; all five packages installed at the exact approved versions, allowBuilds unchanged"
  - "render.captions default is now {mode: sentence, windowMs: 1400, minWords 3, maxWords 5}, which is the paging the renderer already used (RENDER_CAPTION_PAGING). The old 1600 ms window default was never drawn"
  - "RenderBeat carries narration (beyond the contract) so a title_card scene can show the hook question"
  - "hiddenUntilMs = captionsHiddenUntilMs(beat 1 narration) only when beat 1 is a title_card; otherwise 0"
  - "Diagram item cues: cueMs(label) when spoken, else an even spread over [startMs, speechEndMs]"
  - "Theme was removed from config and props; the Phase 1 dark gradient is replaced by the palette bg"
metrics:
  duration: "~45 min"
  completed: 2026-12-08
  tasks: 3
  files: 29
---

# Phase 3 Plan 03: Beats on a timeline (RenderProps v2, style contract, render config) Summary

The video is now built as a timeline of script beats. Each beat's time range comes from caption indices, cues land on spoken words, and the render props carry a style (recorded, or the light meadow DEFAULT_STYLE), cast icons resolved from Fluent Emoji Flat, and fps and caption paging from config (WR-10). The composition renders one timed Sequence per beat through a scene registry. For now every scene type is a moving KeywordCard; 03-04 and 03-06 replace those entries. Renders use jpeg frames, concurrency 2, an explicit gl backend and a configurable x264 preset. A fake dry run passes every QA check.

## What was built

**Task 1 (checkpoint, no commit): package legitimacy gate**
- The orchestrator showed the owner the registry evidence. The owner replied **"packages approved"** on 2026-12-07:
  - three@0.187.0 (mrdoob/three.js, MIT, no install scripts)
  - @react-three/fiber@9.8.2 (pmndrs, MIT)
  - @remotion/three@4.0.539 (matches the pinned Remotion version)
  - @types/three@0.187.0 (DefinitelyTyped)
  - @iconify-json/fluent-emoji-flat@1.2.6 (iconify, MIT; icons from microsoft/fluentui-emoji)
- All five were installed with exact pins. `pnpm-workspace.yaml` allowBuilds was not touched.

**Task 2 (79b2b04): timeline, props v2, style, icons, render config**
- `beatRanges(script, captions, durationMs, leadMs=120)` counts words with the `normWord(w) !== ''` filter (Pitfall 3) and throws when the total differs from `captions.length`. Beat 1 starts at 0, each later beat starts 120 ms before its first word, and each `endMs` is the next beat's start (the last beat ends at `durationMs`). `cueMs` matches a multi-word phrase inside the beat; `rendererFor` maps the 4 diagram scenes to `diagram2d` and the rest to `3d`.
- `style.ts` adds the StyleSeed/Palette/Setting/ResolvedStyle contract with hex-validated colours and DEFAULT_STYLE: meadow palette, bg luma 0.88, sky luma 0.83, both above the 0.12 floor.
- RenderProps v2 follows the interface contract. StaticFileNameSchema applies to `audioFile` and every clip `file`, and its messages now say "file must ...".
- Config: `render.gl/concurrency/x264Preset/jpegQuality/threeDpr` and `render.captions.mode` were added, and `theme` was dropped. ENV_OVERRIDES gains ELI5_RENDER_CONCURRENCY, ELI5_X264_PRESET and ELI5_RENDER_GL. Both changes are mirrored in default.yaml.
- `icons.ts` maps an emoji to its chars.json codepoint key (tried with and without FE0F), then to an icon name. The name is regex-validated before the icons.json body lookup (aliases supported). Any miss falls back to "sparkles".
- `buildRenderProps(deps, {script, speed, style, clips}, jobDir)` builds the v2 props. `run.ts` reads `ResolvedStyleSchema.safeParse(repo.variations.getStyle(jobId))` and falls back to DEFAULT_STYLE. The props inputSha is `sha256Json({speed, style, script})`. QA now takes `paging` and `hiddenUntilMs` from props instead of RENDER_CAPTION_PAGING and props.hook.
- render.ts exports `bundleComposition` and `resolveGl` (auto: angle on darwin, swangle elsewhere). selectComposition and renderMedia both get `chromiumOptions {gl, enableMultiProcessOnLinux}`. renderMedia also gets `imageFormat: 'jpeg'`, `jpegQuality`, `concurrency` and `x264Preset`. renderVideo accepts an optional `serveUrl` so 03-08's cover can reuse the bundle.

**Task 3 (b45b1af): composition on RenderProps v2**
- `registry.tsx` has `sceneFor(scene)`: all 7 scene types map to KeywordCard for now.
- `KeywordCard` draws the emphasis on a paper card with a constant bob and tilt and drifting palette blobs, and pulses at emphasisMs. A title_card beat shows the hook question (TitleCard) for its first 2 s.
- `Eli5Short` layers the palette bg, one `<Sequence>` per beat (frames from startMs/endMs and fps), CaptionPage, then `<Audio>` at absolute time.
- `CaptionPage` takes paging and hiddenUntilMs from props, colours from the palette (captionText/captionHi/captionStroke), and its position from `seed.captionPosition` (top y 270, middle y 1150).
- `Root.calculateMetadata` returns `{fps: props.fps, durationInFrames}`.

## Verification

- `pnpm typecheck`: clean across all 3 packages.
- `pnpm vitest run`: 44 files passed, 2 skipped (443 tests passed, 3 skipped), including the e2e fake run and the QA gate e2e tests. The first full run had one failure (`.env.example` missing the 3 new env vars); it was fixed and that test re-run green.
- `pnpm eli5 run --dry-run` (hermetic: no .env, default.yaml only, scratch runs dir and file: DB) gave `dry_run_complete`. `qa.json` passed every check: 1080x1920 h264 30/1, 71.79 s, -14.0 LUFS, no black, no freeze before the last caption, coverage 220/220. Drift was skipped because the fake voice has no onsets, as before.
- Visual check of the rendered MP4:
  - A 12-frame contact sheet and frames at 1.0 s and 2.6 s were inspected.
  - Every beat shows its keyword card, and captions with the highlighted active word sit at y 1150 on the meadow background.
  - The hook question shows for the first 2 s while its captions are hidden, then captions take over.
- Acceptance greps: all pass. `fluent-emoji-flat` appears 0 times under apps/video/src. No Math.random/Date/useFrame in Eli5Short or scenes.

## Deviations from Plan

1. **[Rule 1 - Bug] Caption paging default.** The config default (window mode, 1600 ms) was never what the renderer drew (sentence mode, 1400 ms). Moving paging into config with the old default would have silently changed the captions and the QA coverage rule. Added `mode` and set the defaults to the renderer's current paging (`sentence`, 1400). The two config-default tests were updated.
2. **[Rule 2 - Missing critical] QA uses the props paging.** run.ts passed `RENDER_CAPTION_PAGING` and computed hiddenUntilMs from the removed `props.hook`. QA now uses `props.captionPaging` and `props.hiddenUntilMs`, so the coverage check always matches the drawing.
3. **[Rule 2 - No silent feature drop] Title card kept.** The plan's layer list has no TitleCard, but dropping it would remove the Phase 1 hook title (D-03). A title_card beat's KeywordCard shows the question first, and hiddenUntilMs hides the duplicate captions only in that case. To support this, RenderBeat carries `narration`, a superset of the contract. The 03-06 Scene3D title_card can use the same field.
4. **[Rule 3 - Blocking] Test fixture.** `runs/` lives outside the worktree and the Phase 2 script no longer parses under the new ScriptSchema. Added `packages/core/test/fixtures/phase2-beats.json`, which holds beat id/role/scene/emphasis/narration from `script.t3.rev1.lint1.json`. That is the 211-word approved script; 03-02 found that `script.t3.rev1.json` has 220 words. Its captions come from the existing phase2-qa.json.
5. **[Rule 3 - Blocking] `.env.example`.** The real-config test requires every env var the pipeline reads to be listed, so the 3 new render env vars were added (in the Task 3 commit).
6. **[Rule 3 - Blocking] Other tests updated for v2.** `schemas.test.ts`, `container.test.ts` and `render.test.ts` built the v1 `{hook, theme}` props.
7. **Extra.** `RenderPropsSchema` includes `captionPaging.minWords` (used in window mode), a superset of the contract.

## TDD Gate Compliance

Task 2 was `tdd="true"`. It was committed as one `feat` commit holding the tests and the implementation, with no separate RED `test(...)` commit. The planned cross-task RED (the e2e failing until Task 3) did not show up as a commit boundary. Task 2's commit already compiled against the old composition's runtime, and Task 3 updated the composition before the full suite ran.

## Known Stubs

- `apps/video/src/scenes/registry.tsx`: every scene type maps to KeywordCard. This is intentional per the plan; 03-04 maps the 3D scenes and labeled_diagram, and 03-06 the other three diagrams.
- `run.ts` passes `clips: {}`. Intentional: 03-05 fills the stock cutaway clips.
- No job has a recorded style yet, so every run uses DEFAULT_STYLE until 03-07 records picks.

## Threat Flags

None beyond the plan's threat model:
- T-03-SC: owner gate, exact pins, allowBuilds unchanged.
- T-03-12: text is rendered only as React text nodes. Icon names are regex-validated before lookup. The package is absent from apps/video.
- T-03-13: StaticFileNameSchema covers every file. Tests cover URL, absolute, Windows-absolute and `..`.
- T-03-14: gl is explicit (swangle on Linux).

## Notes for downstream plans

- Scene components receive `SceneProps {beat, style, icons, clips}` (exported from core). Frame time is local to the beat Sequence, so beat-relative cue time is `cueMs - beat.startMs`.
- `bundleComposition(jobDir, logger)` plus `renderVideo({..., serveUrl})` lets the cover still reuse one bundle.
- The icon set is about 8.5 MB of JSON and is loaded once per process on first use (props stage only).

## Self-Check: PASSED

- FOUND: packages/core/src/timeline/beats.ts, packages/core/src/schemas/style.ts, apps/pipeline/src/stages/icons.ts, apps/video/src/scenes/registry.tsx, apps/video/src/scenes/KeywordCard.tsx, apps/pipeline/test/props.test.ts
- FOUND commits: 79b2b04, b45b1af
