# Phase 3: Visual Differentiation and QA Gate - Research

**Researched:** 2026-12-05
**Domain:** Remotion scene engine (lite 3D plus 2D cut-paper), per-video style rotation, stock cutaways (Pexels/Pixabay), ffmpeg QA gate, YouTube thumbnails, GitHub Actions render benchmark
**Confidence:** MEDIUM-HIGH. The QA gate, APIs and render config are HIGH. Making the spike's scenes generic is MEDIUM, because the spike is hand-authored for one script (see Risk 1).

## Summary

The spike (`3c32f5a`) proves the look and the cost, but every scene in it is hand-authored for the "sky blue" script. The cue times are hard-coded word lookups (`T.blueHook = at('blue', 3.92)`), and the 3D world contains story-specific objects (prism, bead field, breath jar). The main engineering job in Phase 3 is to turn that into **data-driven scene templates**. Each template reads a beat (scene type, cast, labels/diagram items, emphasis) plus word timings, and lands its motion on the spoken word. There is good news here. Captions are already guaranteed 1:1 with the narration words (`alignCaptionsToScript`, Phase 2), so beat boundaries and cue times come straight from caption indices. No fuzzy alignment or "director" LLM call is needed.

**The script schema has to grow a little.** Today's `visual` (scene, cast, motion, labels ≤4, emphasis) is not enough for D-04: diagram numbers must match the narration, and the spike showed "3x" while the voice said "five times". It also cannot express cutaways (D-08) or how to draw an arbitrary cast noun. Recommended additions:
- a nullable `visual.diagram` object (`subject` plus 2-4 `items {label, value, cast}`)
- a nullable `beat.cutaway` object (`stockQuery`, `frame`, `label`)
- an `emoji` field on each cast member, resolved in code to an MIT-licensed Fluent Emoji Flat SVG

All new numeric and shape rules go in `lintScript` (code), following the Phase 2 pattern. They do not go in the JSON schema.

The QA gate is cheap and fully local: one ffprobe and one ffmpeg pass per check family, about 3 s for a 69 s video, measured. Two findings from real artifacts change the naive design:
1. **The Phase 2 live video freezes for 2.03 s in its end tail** (`freeze_start 66.07`). Frozen-frame detection must exclude the tail, or every scene and the tail must keep idle motion.
2. **The current default background `#0B1026` triggers `blackdetect` at the default `pix_th=0.10`.** Use `pix_th=0.05` and a palette luminance floor.

Caption-audio drift can be measured without Whisper. Compare speech onsets (`silencedetect` ends on the voice-only render) with the nearest caption `startMs`. On the real run the median offset is 37 ms, so this approach works.

**Primary recommendation:** Build one data-driven `Eli5Short` v2. It renders a `<Sequence>` per beat: a lite-3D island scene, a 2D cut-paper diagram, or a framed cutaway. Scene timing comes from caption indices, style comes from a seeded `StyleSeed`, and the whole thing runs through `render → cover → mix → qa → upload`. Run it on a committed real-run fixture both in local Docker (`--cpus=2`) and in a `workflow_dispatch` benchmark job.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Scene choice, diagram items, cutaway beats, cast emoji | LLM writer (script stage) | `lintScript` (core, pure) | The writer already plans scenes (Phase 2 D-06). Code enforces the counts and the numbers-match-narration rule. |
| Beat → time range, cue frames | `packages/core` (pure timeline fn) | — | Deterministic from `Caption[]` and beat word counts. Unit-testable, with no Remotion import. |
| Style pick (palette, captions, setting, prop, camera) | Pipeline stage `style` (seeded, recorded in DB) | `packages/core` pick fn + config schema | Mirrors `pickVariation`. History comes from the DB. |
| Contrast rule (D-16) | Config load (Zod `superRefine` in core) | — | Fails fast with `ConfigError`, as the other configs do. |
| Icon resolution (emoji → SVG body) | Pipeline `props` stage (Node) | — | The 8.5 MB icon JSON stays out of the webpack bundle. Only the resolved bodies go into props. |
| Stock search, rank, download, transcode | Pipeline `stock` stage + `StockMediaSource` adapters | DB (`stock_clips`, `stock_search_cache`) | External I/O sits behind ports with fakes. No URLs reach the composition. |
| Scene rendering (3D / 2D / cutaway / captions) | `apps/video` (Remotion, browser) | — | Pure function of props and frame. |
| Cover card | `apps/video` `Cover` composition via `renderStill` | Pipeline `cover` stage | Reuses the same bundle as the render. |
| QA checks | Pipeline `qa` stage (ffprobe/ffmpeg) | `packages/core` (pure caption coverage and drift math) | Media probing is Node-side. The scoring math is pure and testable. |
| Thumbnail upload | YouTube publisher adapter (post-publish, non-fatal) | uploads/job meta | Needs the video to finish processing first. A 403 means the channel is unverified. |
| Runner benchmark | GitHub Actions `workflow_dispatch` + Docker image | CLI `bench` subcommand | Same image as production, no secrets. |

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Visual system: 3D vs 2D (spike-backed)
- **D-01:** **Mix per scene.** The scene type decides the renderer:
  - **Lite 3D** (spike variant A, Pip's island world) for the hook, the close and story moments: `title_card`, `analogy_scene`, `character_moment`, and the beats with the `picture`, `wow` and `callback` roles where they are not diagrams.
  - **Flat 2D cut-paper** motion graphics (spike variant B: ink outlines, hard offset shadows, no blur) for the 4 diagram scene types: `labeled_diagram`, `process_flow`, `comparison` and `scale_zoom`.
  - Final mapping is at Claude's discretion within this rule.
- **D-02:** **3D Pip appears in every scene**, including the 2D diagram scenes (small, reacting on cue, as in variant B). He is the channel's recognizable face. Do not flat-shade him.
- **D-03:** Lite-3D rendering rules come from spike A:
  - no shadow maps (use flat contact-shadow discs)
  - cheap materials (toon, Lambert or basic)
  - low-poly geometry with capped instance counts
  - the WebGL canvas at about 75% scale, upscaled, with captions at full resolution
  - jpeg frames, concurrency 2, and no blur or filters
  - Known spike-A defects to fix: oversized near-camera beads, labels or pointers touching the frame edge, beads passing in front of Pip's face, and poor caption contrast over the saturated sky.
- **D-04:** Known spike-B defects to fix:
  - the empty bottom third (fill it, or move content down while keeping clear of the platform UI)
  - clumpy bead field
  - trail drawn over the bumpers
  - segment seams on the beam
  - **Diagram values must match the narration.** The spike showed a "3x" bar while Chris said "five times". Diagram labels and numbers come from the script beat, never hard-coded.

#### Render host and budget
- **D-05:** Render on **free GitHub Actions** (2 vCPU, x86_64).
  - Hard budget: **≤ 30 min render per video**. Projected for the per-scene mix: about 8–12 min.
  - Phase 3 must include **one real runner benchmark** (a `workflow_dispatch` job rendering a representative video) to replace the projections.
  - If the measured time exceeds 30 min, the same Docker image moves to a cheap VPS. The video design does not change.
- **D-06:** Spike numbers, measured with Docker limited to 2 CPUs on an M3 Pro (arm64) and projected to the runner at 2–2.5x:

  | Variant | Measured | Projected on runner |
  |---|---|---|
  | Original prototype | 0.53 s/frame | about 42–52 min |
  | A, lite 3D | 0.167 s/frame | about 13–17 min |
  | B, hybrid | 0.070 s/frame | about 5.5–7 min |

  The webpack bundle took only 7–14 s.

#### Stock footage (VID-03, reworded)
- **D-07:** Stock footage appears as **framed "real world" cutaways**, never full-bleed backgrounds:
  - 0–2 per video, in a rounded photo, phone or window card with a label (the RealityCutaway pattern in visual-direction.md §13).
  - **The VID-03 and roadmap wording changes** from "fetched per scene as background" to "fetched for script-selected cutaway beats". The planner updates REQUIREMENTS.md and ROADMAP.md success criterion 2.
- **D-08:** The **script writer chooses** which beats (0–2) are cutaways, typically "you've seen this" or "wow" moments and never the hook. Each cutaway beat carries a 2–4 word `stockQuery`. The visual variety rotation may nudge the count (0, 1 or 2).
- **D-09:** **The code picks the clip; there is no AI judging.** It searches Pexels first (portrait filter), then Pixabay, and ranks by portrait aspect, duration and resolution. Clips are downloaded and cached locally before render; no remote URLs go into the composition. The Pixabay 24 h cache rule applies.
- **D-10:** **If no good clip is found, the cutaway is skipped** and falls back to an animated scene. Missing footage never blocks a video.
- **D-11:** Attribution:
  - A "Footage: Name / Pexels|Pixabay" line in the YouTube description, plus a DB record per clip used (source URL, provider, author, license, download date).
  - No on-screen credit.

#### Per-video variety (VID-04)
- **D-12:** What rotates per video:
  - **color palette** (background, ground and accents)
  - **caption style**: highlight style (color, pill, underline, pop) and position (top or middle). The font family stays fixed, and every word is always captioned.
  - **Pip's world and props**: island setting (meadow, beach, snow, rooftop, space rock and so on) and a small topic prop (hat, goggles, magnifier and so on)
  - **camera and layout**: 3D camera moves (orbit, push-in, overhead), where diagrams sit, and which side Pip is on
- **D-13:** **Same channel, clearly different.**
  - Fixed: Pip, the cut-paper style and the caption font family.
  - Palette, setting and caption highlight style must not repeat in back-to-back videos.
- **D-14:** **The code picks style by rotation plus topic match**, like Phase 2's script variation:
  - configured pools with a no-repeat window over the last 3–5 videos
  - setting matched to the topic category (for example, ocean → beach)
  - the picked style is recorded per job for repudiation and testing
- **D-15:** **Pools start small**: about 6 palettes, 4 caption highlight styles, 4 island settings, about 8 props and 3 camera styles. They are extendable through config.
- **D-16:** **A contrast rule runs at config load.** Every palette and caption-style combination must pass a contrast check (with a backing or outline where needed). Combinations that fail are rejected when the config loads.

#### QA gate (VID-06) and thumbnail (VID-05)
- **D-17:** **When a check fails: one free retry, then block and alert.**
  - If a non-paid fix exists (re-mix or master the audio, re-render), retry once.
  - If the video still fails, block the upload, keep the job and its artifacts, and raise an alert listing the failed checks and frame grabs. Use the existing alert mechanism; delivery channels are Phase 4.
  - Never upload a video that fails. Never spend paid calls on QA retries.
- **D-18:** Checks:
  - **Required:**
    - duration 62–88 s (ffprobe)
    - integrated loudness -14 ±0.5 LUFS
    - black or frozen frames
    - caption-audio drift
    - resolution 1080x1920
  - **Added by the owner:**
    - **every-word caption coverage**: every narration word maps 1:1 to a caption
    - **stereo AAC and true peak ≤ -1.5 dBTP**
    - **silence or dead air**: no gap longer than about 1.5 s without voice, except the end tail
  - The safe-zone check was **not** selected; keep the safe-area layout rules in the components instead.
- **D-19:** **Thumbnail is a designed cover card** rendered as a Remotion still:
  - the question in large text, with the key word colored
  - 3D Pip reacting, in the video's palette
  - It is attached as the YouTube thumbnail where supported.
  - Note: the YouTube custom thumbnail API requires a verified channel. If the channel isn't verified, store the cover and log it; don't fail the job.

### Claude's Discretion
- The exact scene-type → renderer mapping within D-01.
- How 2D and 3D scenes transition into each other.
- The schema shape for `stockQuery` and cutaway beats in ScriptSchema, and the style seed in render props.
- The detection thresholds for black or frozen frames and for drift, chosen within the D-18 intent.
- Plan split and wave structure. The roadmap targets 2 plans; more are fine if needed.

### Folded from STATE
- Phase 1 review WR-10: the `render.fps` and captions config are ignored by the video. Fix it in this phase as part of the render-props rewrite.
- The Phase 3 render-cost concern in STATE is now answered by D-05 and D-06 and the runner benchmark.

### Deferred Ideas (OUT OF SCOPE)
- Safe-zone automated QA check: not selected now; consider it later if platform UI overlap shows up.
- AI judging of stock clips: rejected for now on cost. Revisit if clip relevance turns out poor.
- Larger style pools (12+ palettes and so on): grow through config after launch.
- On-screen footage credit: not needed now.
- (Also out of phase scope per CONTEXT domain: scheduling, unattended daily runs, upload retries and alert delivery channels (Phase 4); affiliate links (Phase 5); TikTok/Meta (Phase 6); AI-generated images (QLT-03, rejected by the owner).)
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| VID-02 | Scripts can call for at least 4 diagram scene types (labeled diagram, process flow, comparison, scale/zoom), rendered as Remotion motion graphics | `visual.diagram` schema and lint (Pattern 2). The 2D cut-paper kit is ported from spike `hybrid/paper.tsx` (Pattern 4). Beat timing comes from caption indices (Pattern 1). The lint rule ensures values match the narration (D-04). |
| VID-03 (reworded by D-07) | Free stock footage (Pexels/Pixabay) is fetched for script-selected cutaway beats, with attribution logged | `beat.cutaway` schema. Pexels/Pixabay adapters (API facts verified). Ranking, download guard, transcode, 24 h cache table, `stock_clips` attribution table, description credit line (Pattern 6). |
| VID-04 | Caption styles, color themes and layout vary per video from a configured pool | `StyleSeed` pick (Pattern 5), contrast rule (Pattern 5b), caption style variants (spike `Captions.tsx` stroke technique), settings, props and camera presets |
| VID-05 | A cover/thumbnail frame is generated per video and attached where the platform supports it | `Cover` composition via `renderStill` (Pattern 8). `thumbnails.set` after `processingStatus=succeeded`. A 403 `forbidden` is logged and the job continues (verified error table). |
| VID-06 | Automated QA gate checks each rendered MP4 before publishing; failures block upload and alert | The `qa` stage (Pattern 7): ffprobe, ebur128, blackdetect, freezedetect and silencedetect, onset-based drift and pure caption coverage. Thresholds were calibrated on real artifacts. Retry once, then block. |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- Node.js 24 LTS and TypeScript 6.0.x end to end. TS 7 is not allowed (typescript-eslint peer range).
- **All `remotion` / `@remotion/*` packages pinned exactly to 4.0.539.** `@remotion/three` must be 4.0.539, not the newer 4.0.548.
- Use `@remotion/media` `<Video>`/`<Audio>` (the recommended tags).
- **No remote URLs inside the composition.** Download assets first and render from local files.
- Budget about $0. Stock is free (Pexels/Pixabay). There are no paid QA retries (D-17), and paid calls need explicit owner approval.
- Use plain `fetch` for Pexels and Pixabay. Do not use the `pexels` npm package (it is stale).
- Pexels: 200 req/h and 20k/month, credit when possible, do not replicate Pexels. Pixabay: 100 req/60 s, **responses must be cached 24 h**, download rather than hotlink.
- Use `p-retry` for network calls and respect `Retry-After`. Use `pino` structured logs.
- The Docker image is based on `node:24-bookworm-slim`, and Bookworm uses `libasound2`.
- Every external service has a fake adapter, and tests run with fakes (Established Pattern).
- Zod-validate every config load, and have `ConfigError` name the file.
- Checkpointed stages use `inputSha` (`orchestrator/checkpoint.ts`).
- Work goes through the GSD workflow (no direct edits outside it).
- Owner memory: verify the rendered video (frames and every-word caption coverage) before showing it to the owner, and never silently drop features. The direction is 3D "Prototype A" with Pip, Chris voice, and no AI images.

## Standard Stack

### Core (already in repo, unchanged)
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| remotion, @remotion/cli, @remotion/renderer, @remotion/bundler | 4.0.539 (pinned) | Render, `renderStill`, bundle | Already in use [VERIFIED: repo package.json] |
| @remotion/media | 4.0.539 | `<Audio>`, `<Video muted trimBefore objectFit loop>` for cutaways | Props confirmed in installed `dist/video/props.d.ts` [VERIFIED: node_modules] |
| zod | 4.5.4 (override) | Schemas for script, props, style config and stock responses | Repo standard [VERIFIED: pnpm-workspace overrides] |
| ffmpeg/ffprobe (system) | host 8.1; Docker 5.1.9 (Debian bookworm) | QA detectors, transcode | `blackdetect`, `freezedetect`, `silencedetect`, `ebur128` and `loudnorm` are all present in the image [VERIFIED: ran `ffmpeg -filters` in `eli5:dev`] |

### New (ported from the spike branch)
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| three | 0.187.0 | 3D island, Pip | 3D scenes and the mini-Pip canvas [ASSUMED: slopcheck unavailable; registry: published 2026-10-30, no postinstall, repo mrdoob/three.js] |
| @react-three/fiber | 9.8.2 | React renderer for three | Peer: `react >=19 <19.4` (repo uses 19.3.1, OK) [ASSUMED; registry peerDeps checked] |
| @remotion/three | **4.0.539** (exact) | `<ThreeCanvas>` with Remotion hooks | Peer `remotion: 4.0.539` [ASSUMED; registry peerDeps checked] |
| @types/three | 0.187.0 | Types (devDependency) | [ASSUMED] |
| @iconify-json/fluent-emoji-flat | 1.2.6 | 3,145 MIT flat emoji SVG bodies plus `chars.json` (codepoint → name) to draw cast nouns in cut-paper style | Resolved in the pipeline (Node) only; never imported into the video bundle [ASSUMED; registry: MIT, info.json author Microsoft, license URL microsoft/fluentui-emoji] |

All five were exercised or inspected in this session. The first four already ran in the spike (`3c32f5a` lockfile). The icon package was unpacked and its `chars.json` / `icons.json` structure confirmed.

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Writer fills `visual.diagram` | Separate "director" LLM call (architecture.md §1) | It adds a paid call, a stage and a retry loop. The writer already plans scenes, and caption 1:1 makes shot alignment unnecessary. |
| Fluent Emoji Flat via emoji field | Noto Color Emoji font glyphs | The Noto font is already in the Docker image, but on the Mac host Chrome would draw Apple emoji (license and look mismatch). SVG bodies are deterministic everywhere and can take the ink-outline wrapper. |
| Onset-based drift check | whisper.cpp re-alignment (`@remotion/install-whisper-cpp`) | Whisper needs a cmake build, a model download and minutes of CPU on 2 vCPU. Onset matching costs about 1 s and caught a 37 ms median on real data. |
| Hand-written WCAG contrast fn (about 15 lines) | `culori` / `wcag-contrast` packages | The formula is a fixed W3C definition. A dependency adds supply-chain surface for no gain. |

**Installation (in `apps/video`):**
```bash
pnpm --filter @eli5/video add three@0.187.0 @react-three/fiber@9.8.2 @remotion/three@4.0.539
pnpm --filter @eli5/video add -D @types/three@0.187.0
pnpm --filter @eli5/pipeline add @iconify-json/fluent-emoji-flat@1.2.6
```
pnpm 12 `minimumReleaseAge` applies. All these versions are older than a month except `@react-three/fiber` 9.8.2 (2026-10-14), which is also fine.

## Package Legitimacy Audit

slopcheck **could not be installed** (the `pip install` was denied by the environment's permission classifier). Per protocol, every new package is `[ASSUMED]`, and the planner must put a `checkpoint:human-verify` before installing them.

| Package | Registry | Age | Downloads | Source Repo | slopcheck | Disposition |
|---------|----------|-----|-----------|-------------|-----------|-------------|
| three | npm | 14 yrs (created 2012-12-07) | very high (not measured) | github.com/mrdoob/three.js | unavailable | Approved pending human-verify [ASSUMED] |
| @react-three/fiber | npm | 5 yrs (2021-01-23) | high | github.com/pmndrs/react-three-fiber | unavailable | Approved pending human-verify [ASSUMED] |
| @remotion/three | npm | 5 yrs (2021-04-24) | medium | github.com/remotion-dev/remotion | unavailable | Approved pending human-verify [ASSUMED] |
| @types/three | npm | 10 yrs (2016-05-17) | high | DefinitelyTyped | unavailable | Approved pending human-verify [ASSUMED] |
| @iconify-json/fluent-emoji-flat | npm | 4 yrs (2022-08-13) | not measured | none listed on npm. Package `info.json` points to github.com/microsoft/fluentui-emoji (MIT). | unavailable | Approved pending human-verify [ASSUMED] |

None of these packages has a `postinstall` script (`npm view <pkg> scripts.postinstall` was empty for all five).
**Packages removed due to slopcheck [SLOP] verdict:** none (not run)
**Packages flagged as suspicious [SUS]:** none (not run). All are gated by human-verify as above.

## Architecture Patterns

### System Architecture Diagram

```
approved Script (beats + visual.diagram + cutaway + cast.emoji) ──┐
speed artifact (narration.wav + Caption[] 1:1 with words) ────────┤
topic (category, question) ───────────────────────────────────────┤
                                                                   ▼
                     ┌──────────── style stage (seeded by jobId; history = last 5 jobs from DB)
                     │               pools from config/style.yaml (contrast-checked at load)
                     ▼
               StyleSeed {palette, captionStyle, captionPos, setting, prop, camera, pipSide, layout}
                     │
script.cutaway[] ──► stock stage ──► Pexels search (portrait) ──no good clip──► Pixabay search (24h DB cache)
                     │                    │ rank (aspect/duration/res)            │
                     │                    └──────────► download (https, host allowlist, size cap)
                     │                                   ► ffprobe validate ► ffmpeg transcode (card size, 30fps, no audio)
                     │                                   ► <jobDir>/public/clips/<beatId>.mp4 + stock_clips DB row
                     │                       none found ► cutaway dropped (warn), beat renders its animated scene (D-10)
                     ▼
               props stage (pure-ish): beats → timeline (caption-index ranges, cue ms), emoji → SVG bodies,
                                       RenderProps v2 {fps, captions, captionPaging, beats[], style, clips, audioFile}
                     ▼
               render stage: bundle once ──► renderMedia(Eli5Short v2, gl=swangle|angle, jpeg, concurrency 2)
                     │                        per beat <Sequence>: Scene3D | Diagram2D(+mini Pip) | Cutaway(+fallback)
                     │                        + PaperWipe overlays at boundaries + Captions (absolute time) + <Audio>
                     └────────────────────► renderStill(Cover) ──► cover.jpg (≤ 2 MiB)
                     ▼
               mix stage (unchanged) ──► video.mp4 (-14 LUFS, stereo AAC)
                     ▼
               qa stage ──pass──► upload ──posted──► wait processingStatus=succeeded ──► thumbnails.set(cover.jpg)
                     │                                                         403 forbidden ──► log, keep cover
                     └─fail─► one free retry (re-mix | re-render+re-mix) ──still fail──► block upload,
                               job status qa_failed, keep artifacts, frame grabs, notifier.alert(error, failed checks)
```

### Recommended Project Structure
```
packages/core/src/
├── schemas/script.ts            # + DiagramSchema, CutawaySchema, CastMember.emoji
├── schemas/render-props.ts      # RenderProps v2 (beats, style, clips, fps, paging)
├── schemas/style.ts             # StyleSeed + StyleCatalog (palettes, caption styles, settings, props, cameras) + contrast superRefine
├── style/pick.ts                # pickStyle(catalog, history, topic, seed) (mirrors variation-pick.ts)
├── style/contrast.ts            # WCAG relative luminance + ratio, luma floor
├── timeline/beats.ts            # beatRanges(script, captions, durationMs), cueMs(beat, phrase)
├── qa/coverage.ts               # captionDisplayCoverage(props): every word visible while spoken
├── qa/drift.ts                  # onsetDrift(onsetsSec, captions): median/p90/trend
└── script/numbers.ts            # number-word normalizer for the D-04 lint rule
apps/video/src/
├── Eli5Short.tsx                # v2: Sequence per beat, wipes, captions, audio
├── Cover.tsx                    # cover card composition (renderStill)
├── timeline.ts                  # ramp/pop/life helpers (port of proto3d/timeline.ts minus hard-coded T)
├── three/                       # Toon/Glow (spike toon.tsx), PipLite, Island(setting), props, CameraRig(preset)
├── paper/                       # Paper/PCircle/Strip/PArrow/Pill (spike hybrid/paper.tsx), Icon (svg body + ink outline)
├── scenes/                      # Scene3D, LabeledDiagram, ProcessFlow, Comparison, ScaleZoom, Cutaway, PaperWipe
└── captions/                    # Captions v2: styles color|pill|underline|pop, position top|middle
apps/pipeline/src/
├── adapters/stock/{pexels,pixabay,fake,index}.ts
├── stages/{style,stock,cover,qa}.ts
├── audio/ffmpeg.ts              # + detect() helpers (blackdetect/freezedetect/silencedetect parsers), transcodeClip(), grabFrame()
└── bench.ts                     # `pnpm eli5 bench` fixture render (no LLM/TTS) used by CI and docker-smoke
config/style.yaml                # pools (D-15), extendable
apps/video/fixtures/bench/       # committed real-run fixture: script.json, captions.json, narration.m4a, clip.mp4
.github/workflows/render-benchmark.yml
```

### Pattern 1: Beat timing from caption indices (no fuzzy alignment)
**What:** Captions are exactly 1:1 with the narration words after `alignCaptionsToScript`. Beat *i* therefore covers caption indices `[Σ n_<i, Σ n_<i + n_i)`, where `n_i` is the beat's word count. **Count words with the same filter that alignment uses** (`normWord(w) !== ''`). `countWords()` counts a lone "—" that alignment drops (Pitfall 3).
**When to use:** Every beat scene, every cue (emphasis, diagram item reveal, Pip spark).
```typescript
// packages/core/src/timeline/beats.ts (sketch)
export function beatRanges(script: Script, captions: Caption[], durationMs: number, leadMs = 120) {
  let idx = 0;
  return script.beats.map((b, i) => {
    const n = b.narration.split(/\s+/).filter((w) => normWord(w) !== '').length;
    const first = captions[idx]!; const last = captions[idx + n - 1]!;
    const range = { beatId: b.id, firstWord: idx, lastWord: idx + n - 1,
      startMs: i === 0 ? 0 : Math.max(0, first.startMs - leadMs), speechEndMs: last.endMs };
    idx += n; return range;
  }).map((r, i, all) => ({ ...r, endMs: all[i + 1]?.startMs ?? durationMs }));
}
/** First caption (within the beat) where the normalized phrase starts; null → caller spreads reveals evenly. */
export function cueMs(captions: Caption[], range: { firstWord: number; lastWord: number }, phrase: string): number | null;
```
Assert `idx === captions.length` at the end. A mismatch means the script and captions diverged, so throw. This replaces the spike's `at(word, approxS)`. It is the same idea, but data-driven.

### Pattern 2: Script schema additions (answers the research flag)
**Decision:** Keep the writer as the only planner, and add three things. Use `.nullable()` for required-but-null keys rather than `.optional()`, because structured outputs handle required+nullable most reliably. Put every count, length and number rule in `lintScript`.
```typescript
const DiagramItemSchema = z.object({
  label: z.string().describe('1-3 words drawn on the diagram'),
  value: z.string().nullable().describe('An amount said in this beat, e.g. "5x", "2 spoons", "1 liter"; null if none'),
  cast: CastId.nullable().describe('Cast id drawn for this item, or null'),
});
export const DiagramSchema = z.object({
  subject: CastId.nullable().describe('labeled_diagram: the thing labeled; scale_zoom: the biggest level; else null'),
  items: z.array(DiagramItemSchema).describe(
    'labeled_diagram: 2-4 parts; process_flow: 3-4 steps in order; comparison: 2-3 sides; scale_zoom: 2-4 levels, big to small'),
});
// VisualSchema += diagram: DiagramSchema.nullable()   (required for the 4 DIAGRAM_SCENES, null otherwise)
export const CutawaySchema = z.object({
  stockQuery: z.string().describe('2-4 plain words to search real footage, e.g. "ocean waves beach"'),
  frame: z.enum(['phone', 'window', 'polaroid']),
  label: z.string().describe('1-3 word card label, e.g. "Real ocean"'),
});
// BeatSchema += cutaway: CutawaySchema.nullable()
// CastMemberSchema += emoji: z.string().describe('ONE emoji that best pictures it, e.g. "🧂"')
```
New lint codes:
- `diagram_missing`: a diagram scene has `diagram` null, or a non-diagram scene has a diagram.
- `diagram_shape`: item counts are wrong per type, or a label is longer than 3 words.
- `diagram_value`: **every number in `value` appears in the beat narration** as digits or number words. For example "5x" matches "five times" and "2" matches "two". This is the D-04 fix. It needs `script/numbers.ts` to cover 0-20, tens, hundred, thousand, million, billion, half, twice and double.
- `cutaway_count`: more than 2 cutaways.
- `cutaway_hook`: a cutaway on beat 1 or the hook role.
- `cutaway_query`: 2-4 words, letters, digits and spaces only, 60 characters or fewer.
- `cast_emoji`: exactly one `\p{Extended_Pictographic}` cluster.

For diagram scenes, `labels` must be `[]` (the items carry the labels), so there is one source of truth. Update together:
- `config/prompts/script.md` ("Write for the animation" section)
- `config/prompts/factcheck.md` (the checker must see `diagram.items` labels and values, and cutaway labels)
- `fake-script.ts` and the test fixtures

The cutaway-count nudge (D-08): derive `cutawayTarget = hash(jobId) % 3` in the variation stage and render it into the prompt ("use about N cutaway beats"). Lint enforces only ≤2, so a missed target never burns a revision.

### Pattern 3: Scene → renderer mapping (discretion, within D-01)
| Beat | Renderer | Notes |
|------|----------|-------|
| `scene` ∈ {labeled_diagram, process_flow, comparison, scale_zoom} | **2D cut-paper** + mini 3D Pip canvas (360x440, dpr 1) | Template per type, driven by `diagram` |
| `scene` ∈ {title_card, analogy_scene, character_moment} (any role) | **Lite 3D** island, full canvas at dpr 0.75 | Cast appears as cut-paper **sticker cards** (DOM overlay: icon + label) popping on cues |
| `cutaway` non-null and a clip was found | **Cutaway card** on the 2D paper background + mini Pip | Card is shown for the beat's first ≤ 5 s, then the beat's own scene plays. Run 2D, not 3D, under the card: one decode plus a full WebGL canvas costs too much. |
| Beat whose renderer throws | `ErrorBoundary` → simple 2D "KeywordCard" with the beat's emphasis | The render never fails because of one scene (architecture.md L4) |

Pip mood from role: hook → curious look-up; wrong_guess → skeptical squint; reveal/wow → antenna **spark** at the emphasis cue; callback → nod; close → wave. This uses the existing `PipLite` props `spark/squint/wave`.

### Pattern 4: Porting the spike (what to take, what to leave)
| Take (port, parameterize) | Leave behind |
|---|---|
| `spike03/toon.tsx` (Toon gradient map, Glow) as is | `proto3d/timeline.ts` `T` table and `sky-blue-*.json` imports (hard-coded) |
| `lite/PipLite.tsx` (face-the-camera clamp `maxAway`, blink, spark, squint, wave) | `WorldLite` story objects: Prism, BreathVsSand, bead field, waves, Bar/Arrow choreography |
| `WorldLite` building blocks: `ContactShadow`, `Tree`, `Cloud`, `Island`, `Sun`, CameraRig (Catmull-Rom keys) → generalize into `Island({setting})` and `CameraRig({preset, range})` | `camera.ts` KEYS (story-specific) → replace with 3 preset generators: orbit, pushIn, overhead |
| `hybrid/paper.tsx` primitives (Paper, PCircle, Strip, PArrow, Pill, wavePath) | `Scenes2D.tsx` SceneLight/SceneAir/SceneBounce (story-specific). Use them only as reference for motion feel. |
| `SpikeHybrid` mini-Pip canvas + `MiniCam` pattern | `SpikeLite3D` hard-coded `<Audio src="proto3d/...">` |
| `Captions.tsx` technique: `WebkitTextStroke` + `paintOrder: 'stroke fill'`, no blur | Its `CAPTION_PAGES` import. Use `toCaptionPages` from core (D-22 sentence mode). |
| `spike03/verify.sh` (contact sheet + frame grabs), `bench-docker.sh` (docker create/cp/start pattern, `--cpus=2 --memory=7g`), `check-captions.ts` logic | `stills.sh` hard-coded `~/.nvm/.../v24.11.1` PATH |

Fixes to bake in (D-03/D-04):
- clamp every label/pointer box into the key-content box (x 60-900, y 240-1420)
- sticker and particle exclusion zone around Pip's face
- bead and particle fields from a jittered grid (Poisson-ish) rather than pure `random()` (avoids clumps)
- draw order: trails under bumpers
- beams as one path with round joins (no per-segment caps, so no seams)
- caption backing: stroke or pill per the contrast rule (D-16), never bare text over sky
- fill the bottom third of 2D scenes down to y ≈ 1420 (caption or Pip zone)

### Pattern 5: Style pick (mirrors `pickVariation`)
```typescript
// packages/core/src/schemas/style.ts (shape)
StyleSeed = { paletteId, captionStyle: 'color'|'pill'|'underline'|'pop', captionPosition: 'top'|'middle',
              settingId, propId, cameraStyle: 'orbit'|'pushIn'|'overhead', pipSide: 'left'|'right', diagramLayout: 'A'|'B' }
Palette = { id, bg, bgAlt, sky, ground, ink, paper, accent1, accent2, accent3, captionText, captionStroke, captionHi, pillBg }
Setting = { id, tags: string[], decor: ('tree'|'palm'|'rock'|'snowman'|'chimney'|'crater'|...)[] }
```
- `pickStyle(catalog, history, {category, question, castLabels}, seed)`. History is the last 5 jobs' StyleSeeds (newest first).
- Hard filter: palette, setting and captionStyle are each ≠ the previous job's value (D-13).
- Soft filter: the full (palette, setting, captionStyle) triple is not among the last 5 (D-14). Relax it if the candidate set empties, as `pickVariation` does.
- Topic match: score settings by tag overlap with the question and cast labels (ocean/salt/fish → beach; space/planet → spaceRock). Pick among the top-scoring candidates with `mulberry32(hashSeed(seed))`. Export and reuse `hashSeed`/`mulberry32` from `variation-pick.ts`; do not duplicate them.
- Record: add a `style` JSON text column to `job_variations` (drizzle migration 0003). The `variations` repo gets `setStyle`/`recentStyles`.

### Pattern 5b: Contrast rule at config load (D-16)
WCAG 2.x relative luminance `L = 0.2126R + 0.7152G + 0.0722B` (sRGB channels linearized: `c ≤ 0.04045 ? c/12.92 : ((c+0.055)/1.055)^2.4`), ratio `(L1+0.05)/(L2+0.05)` [CITED: w3.org/TR/WCAG22 relative luminance / contrast ratio definitions]. Rules in a `superRefine`, each issue naming palette × style:
- `captionText` vs its backing (`captionStroke` for color/underline/pop, `pillBg` for pill): ≥ 4.5
- `captionHi` vs its backing: ≥ 3.0. Captions are 68-90 px bold, which WCAG treats as "large text".
- backing vs `sky` **and** vs `bg`: ≥ 3.0. This fixes the spike-A complaint about captions over the saturated sky.
- `ink` vs `paper`: ≥ 4.5 (diagram labels sit on paper pills)
- **luma floor**: `bg` and `sky` BT.709 luma (gamma-encoded) ≥ 0.12, so a palette can never trip `blackdetect` (Pitfall 1).

### Pattern 6: Stock cutaway pipeline (D-07..D-11)
- **Pexels:** `GET https://api.pexels.com/v1/videos/search?query=…&orientation=portrait&size=medium&per_page=15` with header `Authorization: <PEXELS_API_KEY>` [VERIFIED: pexels.com/api/documentation]. Use `video_files[]` entries `{quality, file_type, width, height, fps, link}`. `user {name, url}` and video `url` (pexels.com page) are for attribution.
- **Pixabay:** `GET https://pixabay.com/api/videos/?key=…&q=…&safesearch=true&per_page=20&video_type=film` [VERIFIED: pixabay.com/api/docs]. Use `hits[].videos.{large,medium,small,tiny}.{url,width,height,size}`, plus `duration`, `user`, `pageURL`. There is no orientation filter, so pick by frame type: a `window` or `polaroid` card accepts landscape clips.
- **Ranking** (pure, unit-tested):
  - aspect fit to the frame (phone 9:16, window 4:3, polaroid 1:1)
  - duration ≥ cutaway seconds (about 4-6 s); prefer 6-20 s
  - rendition height 720-1440 (smaller downloads), fps ≤ 30
  - reject `file_type ≠ video/mp4`, and reject HLS
- **Cache:** a `stock_search_cache(provider, query_norm, response_json, fetched_at)` table, reused for 24 h for both providers. Pixabay requires it [VERIFIED], and it is polite for Pexels. A DB table survives ephemeral CI runners; a file cache would not.
- **Download guard** (mirror `fal.ts` T-02-13):
  - https only
  - host allowlist, final URL checked after redirects: Pixabay `cdn.pixabay.com`; Pexels `videos.pexels.com`, `player.vimeo.com`, `*.vimeocdn.com` [ASSUMED for Pexels hosts: the docs example shows `player.vimeo.com`; confirm against one live response]
  - cap content-length and streamed bytes (for example 60 MB)
  - `ffprobe` must report an h264/hevc/vp9 video stream
- **Transcode:** `ffmpeg -ss 0 -t <beatSec+0.5> -vf "scale=…:force_original_aspect_ratio=increase,crop=W:H,fps=30" -an -c:v libx264 -preset veryfast -crf 24 -g 30 -pix_fmt yuv420p` → `<jobDir>/public/clips/<beatId>.mp4`. Size it to the card (for example 720x960 for window), not 1080x1920. Card-sized clips decode much more cheaply per Remotion tab.
- **Attribution:** a `stock_clips(job_id, beat_id, provider, provider_id, page_url, author, author_url, license, query, downloaded_at, file_sha256)` row per clip used. The description gets `Footage: <Author> / Pexels` (one line per clip, deduplicated) through `buildYouTubeMetadata` `creditLines[]`, inside the 5000-byte budget. Only the summary is truncated. Pexels asks for "a prominent link to Pexels" [VERIFIED], so add `(pexels.com)` to the Pexels credit.
- **Licenses** [CITED: pexels.com/license, pixabay.com/service/license-summary]: free commercial use, modification allowed, attribution not required. Not allowed: redistributing standalone or on stock sites, implying endorsement, or using it in trademarks. Pixabay adds that content with recognizable brands/logos cannot be used commercially, so use `safesearch=true` and record the query for audit.
- **Failure:** zero acceptable candidates, a download error or a probe failure → drop that cutaway with a `warn` alert (mix.ts CR-01 pattern) and the beat renders its animated scene (D-10). This never fails the job.

### Pattern 7: QA gate (D-17/D-18), thresholds calibrated on real artifacts
| Check | Input | Method | Pass rule (config `qa.*`) |
|---|---|---|---|
| resolution/codec | video.mp4 | `probe()` + `r_frame_rate`, `pix_fmt` | 1080x1920, h264, 30/1, yuv420p |
| duration | video.mp4 | ffprobe `format.duration` | 62.0-88.0 s (`pipeline.duration.windowMs`) |
| loudness | video.mp4 | `measureLoudness()` (ebur128 peak=true) | I ∈ -14 ± 0.5 LUFS, TP ≤ -1.5 dBTP |
| stereo AAC | video.mp4 | probe | aac, 2 ch, 48 kHz |
| black frames | video.mp4 | `blackdetect=d=0.5:pic_th=0.98:pix_th=0.05` | no interval |
| frozen frames | video.mp4 | `freezedetect=n=0.001:d=2` (both defaults) | no freeze **starting before `lastCaption.endMs`** (Pitfall 2) |
| dead air | **video.voice.mp4** audio (voice only) | `silencedetect=n=-40dB:d=1.5` | no silence interval starting before `lastCaption.endMs`. Leading silence (first onset) ≤ 0.5 s. |
| caption-audio drift | video.voice.mp4 audio + props.captions | `silencedetect=n=-35dB:d=0.25` → speech onsets = `silence_end` values (drop the EOF one). Δ = nearest caption `startMs` − onset. | median |Δ| ≤ 120 ms, p90 ≤ 250 ms, \|median(last quarter) − median(first quarter)\| ≤ 150 ms, \|lastCaption.endMs − voiceEnd\| ≤ 400 ms |
| every-word coverage | script + props | pure: captions 1:1 with narration words (normWord) **and** every word's `startMs` is inside the visible window of its page (port `check-captions.ts`, including `hiddenUntilMs`) | 100% |
| narration identity | props + mix artifact | sha256 of `public/<audioFile>` == sha of the narration the mix used | equal |

Measured on job `j_20261203095426_0ee289` (Phase 2 live, 68.9 s):
- one combined detector pass took **2.8 s**
- drift onsets: n = 28, **median 37 ms**; one 224 ms outlier; the EOF row is excluded
- the only freeze was the 2.03 s end tail

The spike samples (A, B) show no black, freeze or long silence. They measure -21 LUFS because they were never mastered [VERIFIED: ran the detectors locally].

**Retry policy (D-17):** classify the failures:
- audio-only (loudness, true peak, stereo) → re-run `mixMusic` once with `limiterDb - 0.5` and one extra pass
- video or caption (black, freeze, resolution, drift, coverage) → re-render once (fresh bundle, same props) then re-mix
- duration or dead air → **block immediately**. These come from narration content, and fixing them needs a paid re-voice.

Re-run QA after the retry. If it still fails:
- `jobs.status = 'qa_failed'` (add it to `JOB_STATUSES` and migrate)
- keep the job dir
- write `qa/grab-<check>-<sec>.jpg` (`ffmpeg -ss t -frames:v 1`) plus a contact sheet (port `verify.sh`)
- `notifier.alert({level:'error', stage:'qa', message: '<checks> failed: …; grabs in <dir>'})`
- hand the topic back with `topics.markNew` (as for `tts_failed`)
- **never call `uploadStage`**

The QA artifact `qa.json` records every check value. Its inputSha = mixed video sha, and a failed QA result is never cached as a pass.

### Pattern 8: Cover card and thumbnail (D-19)
- A `Cover` composition (1080x1920, 1 frame) with props `{question, keyWord, style, pipPose}`. `keyWord` is the hook beat's `emphasis` if it occurs in the question, else the longest non-stopword. Render it with `renderStill({serveUrl, composition, output: cover.jpg, imageFormat: 'jpeg', jpegQuality: 90, chromiumOptions: {gl}})` **on the same `serveUrl` as the video render**, which avoids a second bundle.
- YouTube's Shorts guidance is 9:16 with 2160x3840 recommended and a minimum height of 640 [CITED: support.google.com/youtube/answer/72431]. 1080x1920 is acceptable. `scale: 2` gives 2160x3840 if the file stays ≤ 2 MiB.
- **Keep it ≤ 2 MiB.** The API returns `invalidImage` above 2 MiB for a *single-part multipart upload*, which is the googleapis default for small media. The documented general maximum is 50 MiB [VERIFIED: developers.google.com/youtube/v3/docs/errors, thumbnails.set].
- **Flow**, after `posted`, in the YouTube adapter (`setThumbnail(videoId, path)`), never fatal:
  1. Poll `videos.list({part: ['processingDetails'], id})` every 15 s, for up to 5 min, until `processingStatus === 'succeeded'`. The docs say a thumbnail set before processing completes "might not be applied to the Short" [VERIFIED: thumbnails.set reference].
  2. Call `thumbnails.set({videoId, media: {mimeType: 'image/jpeg', body: createReadStream(cover)}})`. It costs 50 quota units [VERIFIED: determine_quota_cost].
  3. On `403 forbidden`, log a warn ("custom thumbnails need a verified channel") and record `thumbnail: 'unsupported'`. On `429 uploadRateLimitExceeded` or a timeout, record `'pending'` for Phase 4.
- The existing scope `youtube.upload` is in the accepted scope list, so no re-auth is needed [VERIFIED].
- Verification requirement: "you can upload your own thumbnail if your account is verified" [CITED: support.google.com/youtube/answer/72431]. One third-party source claims Shorts thumbnails also need YPP [LOW, unverified]. The 403 path covers both cases.

### Pattern 9: Render config and WR-10
- **`chromiumOptions.gl` must be set**, or three.js renders nothing. Remotion: "Three.JS does not render with the default OpenGL renderer". The default in 4.0 is `null`, and server-side rendering ignores `remotion.config.ts` [CITED: remotion.dev/docs/three; VERIFIED: `getDefaultOpenGlRenderer` returns null in installed 4.0.539].
- Use `swangle` on machines without a GPU (Docker, Actions). `angle` fails on GitHub Actions in 4.0 [CITED: remotion.dev/docs/gl-options]. The macOS host can use `angle`.
- Add config `render.gl: 'auto'|'swangle'|'angle'`, where auto = darwin ? angle : swangle.
- `renderMedia({ imageFormat: 'jpeg', jpegQuality: 80, concurrency: config.render.concurrency (2), x264Preset: config.render.x264Preset, chromiumOptions: { gl, enableMultiProcessOnLinux: true } })`. The benchmark should compare `x264Preset` `veryfast` vs the default.
- Inside a `<ThreeCanvas>`, any `<Sequence>` needs `layout="none"` [CITED: remotion.dev/docs/three]. Do not use `useFrame()`. Derive everything from `useCurrentFrame()`.
- **WR-10:** add `fps` and `captionPaging {windowMs, maxWords, mode}` to RenderProps. `Root.tsx` `calculateMetadata` returns `{fps: props.fps, durationInFrames}`. `CaptionPage` reads paging from props, not from defaults.

### Pattern 10: 2D↔3D transitions (discretion)
Use a **PaperWipe overlay**: a palette-coloured cut-paper panel with an ink edge sweeps across in about 12 frames, centred on the beat boundary. The scene underneath hard-cuts at the boundary frame while it is fully covered. Do **not** use `TransitionSeries` crossfades between a 3D and a 2D beat. They render two scenes (and two WebGL canvases) at once for the overlap and shift timing. Use the spike's "paper flip" (`rotate -4° → 0°, scale 0.9 → 1`) as the entrance between 2D beats. Audio and captions stay outside all sequences, at absolute time.

### Anti-Patterns to Avoid
- **Hard-coded cue words or times in components** (spike `T.*`): every cue must come from `cueMs(beat, phrase)`, with an even-spread fallback.
- **Remote URLs, or `Math.random()`/`Date` in the composition**: use `staticFile()` of job-public files and `random(seed)` from remotion.
- **Importing `@iconify-json/fluent-emoji-flat` in `apps/video`**: it pulls 8.5 MB JSON into webpack. Resolve in the props stage and pass SVG bodies, which are strings from a trusted package keyed by a code-validated name.
- **Rendering LLM text through `dangerouslySetInnerHTML`**: only package SVG bodies may use it. Labels, values and queries are React text nodes.
- **Measuring dead air on the final mix**: the music bed fills the gaps. Use the voice-only stream.
- **Full-bleed stock or stock under a 3D canvas**: this breaks D-07 and doubles the cost.
- **A Pip box placed at x > 900**: that is the platform action rail (y 700-1700). "Pip on the right" means x ≈ 540-900.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Black, frozen and silence detection | Frame-diff or pixel scanning in JS | ffmpeg `blackdetect`, `freezedetect`, `silencedetect` | Already in the image, about 3 s per video, standard log format |
| Loudness and true peak | Own LUFS math | existing `measureLoudness()` (ebur128 peak=true) | Already calibrated in Phase 2 (WR-01/WR-07) |
| Caption paging | New pager | `toCaptionPages(captions, {mode:'sentence'})` from core | D-22 behaviour, already tested |
| Word ↔ caption mapping | Fuzzy aligner (architecture.md `alignShots`) | Caption-index ranges (Pattern 1) | 1:1 is already guaranteed by `alignCaptionsToScript` |
| Emoji/icon art | Hand-drawing SVGs per noun, or AI images | Fluent Emoji Flat bodies + `Paper` ink-outline/shadow wrapper | 3,145 MIT objects in a consistent flat style |
| Seeded PRNG and hash | New RNG | export `hashSeed` and `mulberry32` from `variation-pick.ts` | One deterministic implementation |
| HTTP retries | Own backoff | `p-retry` (repo dep) honoring `Retry-After` / `X-Ratelimit-*` | Repo standard |
| 3D materials | PBR/shadow maps | spike `Toon`/`Glow` + `ContactShadow` | The measured 3x speedup (D-06) |
| Video decode in composition | Custom canvas decode | `@remotion/media` `<Video muted>` on a pre-transcoded local clip | Officially recommended tag |

**Key insight:** every QA signal and media transform here is a one-line ffmpeg filter that is already in the image. The only real new logic is pure math over `Caption[]`, which belongs in core with unit tests.

## Common Pitfalls

### Pitfall 1: Dark palettes trip `blackdetect`
**What goes wrong:** `#0B1026` (the current Phase-1 `theme.bgFrom`) is flagged black at the default `pix_th=0.10`. So is `#101010` [VERIFIED: lavfi color-source test].
**How to avoid:** use `pix_th=0.05` and the palette luma floor (Pattern 5b). Add a unit test that runs blackdetect on a `color=c=<bg>` lavfi source for every configured palette.

### Pitfall 2: The end tail is a "freeze"
**What goes wrong:** the Phase 2 video has a 2.03 s frozen tail (66.07 → 68.1 s), and a naive gate would block every video [VERIFIED].
**How to avoid:** ignore freezes that start after the last caption ends, **and** keep idle motion everywhere (Pip bob, drifting paper blobs, slow camera) so real content never freezes.

### Pitfall 3: Word-count mismatch between `countWords` and alignment
**What goes wrong:** `countWords` counts "—" or other non-word tokens, while `alignCaptionsToScript` drops words with an empty `normWord`. Beat ranges then shift by one word for the rest of the video.
**How to avoid:** count with the `normWord(w) !== ''` filter, and assert the total equals `captions.length`.

### Pitfall 4: three.js renders blank in Docker or CI
**What goes wrong:** with `gl` left at null, or set to `angle` on a GPU-less runner, the canvas is blank or the render fails.
**How to avoid:** use `render.gl` auto → `swangle` on Linux. Also smoke-check a 3D frame with `renderStill` in CI and assert it is not a flat colour (cheap pixel variance check).
**Warning sign:** 3D scenes show only the `AbsoluteFill` background colour.

### Pitfall 5: Thumbnail set too early, or failing the job on 403
**How to avoid:** wait for `processingStatus=succeeded`. Treat `forbidden` as `unsupported` and continue. Keep the JPEG ≤ 2 MiB.

### Pitfall 6: Schema change versus cached script artifacts
**What goes wrong:** an in-flight job's `script.*.json` no longer parses under the new `ScriptSchema`, so `runStage` re-runs the writer, which is a **paid** call.
**How to avoid:** before deploying, check that no job is `running` (`findRunning()`). If one is, finish or abandon it. Document this in the plan.

### Pitfall 7: Pixabay key in logs
**What goes wrong:** Pixabay puts the key in the query string, so any logged request URL or error leaks it.
**How to avoid:** log `{provider, query}` only, and redact `key=` in every error message, as `fal.ts` does.

### Pitfall 8: Captions over saturated 3D sky (spike A defect)
**How to avoid:** every caption style has a stroke or pill backing that passes the contrast rule against `sky` as well as `bg`.

### Pitfall 9: Node 18 in the default shell
**What goes wrong:** the default host shell has Node v18.15. Repo scripts need ≥ 24 (`engineStrict`) [VERIFIED: `node --version`].
**How to avoid:** have bench and verify scripts use `.nvmrc` or `nvm use`. Do not copy the spike's hard-coded `~/.nvm/.../v24.11.1` PATH.

### Pitfall 10: Two WebGL contexts at once
**What goes wrong:** a full-frame 3D canvas plus the mini-Pip canvas on the same frame doubles SwiftShader work.
**How to avoid:** a 3D beat never also mounts the mini canvas. Only 2D, cutaway and cover frames mount it.

### Pitfall 11: Generic 3D scenes look empty compared with the hand-made spike
**What goes wrong:** this is the biggest look risk. The spike's 3D beats were impressive because of story-specific props.
**How to avoid:** generic 3D beats get Pip, the setting decor, a camera move and cast stickers, plus the per-video topic prop. Plan a human-verify checkpoint that shows the owner one full rendered sample (frames + contact sheet + every-word check) before the phase closes.

## Code Examples

### Detector pass with parsed results (Node, execFile arrays only)
```typescript
// apps/pipeline/src/audio/ffmpeg.ts (addition; flags verified with `ffmpeg -h filter=...`)
export async function detectVideo(file: string) {
  const { stderr } = await run('ffmpeg', ['-nostdin', '-hide_banner', '-nostats', '-i', file,
    '-vf', 'blackdetect=d=0.5:pic_th=0.98:pix_th=0.05,freezedetect=n=0.001:d=2', '-an', '-f', 'null', '-']);
  const black = [...stderr.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map((m) => ({ start: +m[1]!, end: +m[2]! }));
  const freezes = [...stderr.matchAll(/freeze_start: ([\d.]+)/g)].map((m) => +m[1]!);
  return { black, freezes };
}
export async function speechOnsets(file: string, noiseDb = -35, minSilenceSec = 0.25): Promise<{ onsets: number[]; silences: Array<{ start: number; end: number }> }> {
  const { stderr } = await run('ffmpeg', ['-nostdin', '-hide_banner', '-nostats', '-i', file, '-map', '0:a:0',
    '-af', `silencedetect=n=${noiseDb}dB:d=${minSilenceSec}`, '-f', 'null', '-']);
  // pair silence_start / silence_end lines; onsets = silence_end values except one at EOF
}
```
Note: `-nostdin` is required. Without it ffmpeg waits on stdin when run without a TTY (observed hanging in this session).

### Onset drift (pure, core)
```typescript
export function onsetDrift(onsetsMs: number[], captions: Caption[]) {
  const starts = captions.map((c) => c.startMs);
  const d = onsetsMs.map((o) => { let best = Infinity; for (const s of starts) if (Math.abs(s - o) < Math.abs(best)) best = s - o; return best; })
                    .filter((x) => Math.abs(x) < 1000); // onsets with no caption nearby are not word onsets
  const abs = d.map(Math.abs).sort((a, b) => a - b);
  const q = Math.max(1, Math.floor(d.length / 4));
  const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1] ?? 0;
  return { n: d.length, medianAbsMs: abs[abs.length >> 1] ?? 0, p90AbsMs: abs[Math.floor(abs.length * 0.9)] ?? 0,
           trendMs: med(d.slice(-q)) - med(d.slice(0, q)) };
}
```
Unit test: scaling the fixture captions by 1.06 (a speed factor forgotten in the captions) must fail the trend rule. The real-run fixture must pass.

### Benchmark workflow (workflow_dispatch, no secrets)
```yaml
# .github/workflows/render-benchmark.yml (action majors verified via GitHub releases API 2026-12-05)
name: render-benchmark
on:
  workflow_dispatch:
    inputs:
      x264Preset: { default: veryfast }
      concurrency: { default: '2' }
permissions: { contents: read }
jobs:
  bench:
    runs-on: ubuntu-latest          # private repo: 2 vCPU / 8 GB / 14 GB SSD
    timeout-minutes: 90
    steps:
      - uses: actions/checkout@v7
      - uses: docker/setup-buildx-action@v4
      - uses: docker/build-push-action@v7
        with: { context: ., load: true, tags: 'eli5:bench', cache-from: type=gha, cache-to: 'type=gha,mode=max' }
      - run: |
          nproc; free -m; grep -m1 'model name' /proc/cpuinfo
          docker run --name bench -e ELI5_RENDER_CONCURRENCY=${{ inputs.concurrency }} -e ELI5_X264_PRESET=${{ inputs.x264Preset }} eli5:bench bench --fixture apps/video/fixtures/bench --out /app/runs/bench
          docker cp bench:/app/runs/bench ./bench-out
          cat bench-out/bench.md >> "$GITHUB_STEP_SUMMARY"
      - uses: actions/upload-artifact@v7
        if: always()
        with: { name: render-benchmark, path: bench-out, retention-days: 14 }
```
`pnpm eli5 bench` renders the committed fixture through **props → render → cover → mix → qa** with fake/no LLM and TTS. It writes `bench.json` (bundleMs, renderMs, frames, s/frame, per-renderer-type frame counts, QA results) and `bench.md`, and exits non-zero if `renderMs > 30 min` or QA fails. It also backs `scripts/docker-smoke.sh` (extend it to run `bench` and assert QA pass). The `type=gha` cache with `load: true` is a common pattern, but the combination was not confirmed by an official source; check the first run [LOW].

**Bench fixture:** use the Phase 2 live run `j_20261203095426_0ee289` (sci-002, 7 beats, 211 words, real Chris narration):
- convert `narration.wav` → m4a (about 1 MB)
- take the captions from `speed.t3.v1.json`
- take `script.t3.rev1.json` and hand-add the new `diagram`, `cutaway` and `emoji` fields
- generate the cutaway clip with ffmpeg `testsrc2` (no licence questions)

This is a real 69 s mix of 3D and 2D beats, so it is representative of the projection.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `<OffthreadVideo>` from `remotion` | `<Video>` from `@remotion/media` | Remotion 4.0.x docs | Use it for cutaways [CITED in CLAUDE.md] |
| `--gl` default `null` (Chrome decides) | `angle` default in Remotion 5.0 | 5.0 (not yet adopted) | On 4.0.539, set `swangle` explicitly in CI |
| Thumbnail max 2 MB | 50 MiB general, but 2 MiB still applies to single-part multipart | Current docs | Keep the cover ≤ 2 MiB |
| No custom Shorts thumbnails | Shorts thumbnails supported (9:16, verified account) | 2025-2026 | Thumbnail upload is worth wiring, gated by 403 |
| `useVideoTexture()` in three | Deprecated; use `@remotion/media` | Remotion docs | Never put stock in a 3D texture |

**Deprecated/outdated:** architecture.md §4.2 item 8 ("No WebGL (`@remotion/three`)") is superseded by D-01/D-03. The spike measured lite 3D within budget.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Pexels `video_files[].link` hosts are `videos.pexels.com` / `player.vimeo.com` / `*.vimeocdn.com` | Pattern 6 | The download guard rejects every Pexels clip, and every cutaway falls back to Pixabay or is skipped. Confirm with one live response and adjust the allowlist. |
| A2 | The 5 new npm packages are legitimate (slopcheck unavailable) | Package Audit | Supply chain. Mitigate with a human-verify checkpoint before install. |
| A3 | Fluent Emoji Flat style fits the cut-paper look once the ink outline and offset shadow are added | Pattern 2/3 | The look may need a different icon source. Validate with the owner on the sample render. |
| A4 | Generic (non-story-specific) 3D beats look good enough to the owner | Pitfall 11 | The biggest UX risk. Owner review of a full sample before close. |
| A5 | Drift thresholds (median ≤ 120 ms, p90 ≤ 250 ms, trend ≤ 150 ms) give no false positives across voices | Pattern 7 | Calibrated on one real run (median 37 ms, one 224 ms outlier). Edge TTS fallback timings may differ, so make the thresholds config values. |
| A6 | `type=gha` cache works with `load: true` | Benchmark | Only build time changes. Drop the cache if it fails. |
| A7 | R3F releases the WebGL context when a `<ThreeCanvas>` unmounts at a beat boundary | Pattern 3 | Context leaks across 7-9 beats → Chrome's context cap or memory growth. Watch the benchmark's memory, or keep one persistent canvas. |
| A8 | Shorts custom thumbnails may additionally need YPP (third-party claim) | Pattern 8 | None functionally (the 403 path). It affects only the owner's expectations. |
| A9 | The mixed-scene runner time lands at about 8-12 min | D-05/D-06 | This is why the benchmark exists. Above 30 min, the VPS fallback applies (locked). |

## Open Questions

1. **Cutaway placement within the beat**
   - What we know: 0-2 cutaway beats; the card frame types; the beat keeps its scene as a fallback.
   - What's unclear: whether the card should take the whole beat or its first ≤ 5 s.
   - Recommendation: use the first `min(5 s, 60%)` of the beat, then the beat's scene. Revisit after the owner sample.
2. **Topic `category` → setting map**
   - What we know: there are 4 seed categories, and D-14 gives the example ocean → beach.
   - Recommendation: match the question words and cast labels against setting `tags` (config). Use the category only as a tiebreak.
3. **Should `qa_failed` hand the topic back?**
   - Recommendation: yes, `markNew`, as `tts_failed` does. The owner can inspect the artifacts and the topic is not burned. Confirm in planning.
4. **Pexels "prominent link" wording**
   - Recommendation: `Footage: <Author> / Pexels (pexels.com)`. This is low risk.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| ffmpeg/ffprobe (host) | QA, transcode | ✓ | 8.1 | — |
| ffmpeg in Docker image | QA in CI | ✓ | 5.1.9 (all filters present) | — |
| Docker | local bench, smoke | ✓ | 29.0.4 | — |
| Node 24 | everything | ✓ via nvm (v24.11.1); **default shell is v18.15** | — | `nvm use` (Pitfall 9) |
| gh CLI | dispatching the benchmark, checking runs | ✓ | 2.81.0; repo is **private** (2 vCPU runner) | — |
| `.github/workflows/` | benchmark | ✗ (none exist yet) | — | Phase 3 creates the first workflow |
| PEXELS_API_KEY / PIXABAY_API_KEY | real stock fetch | ✗ (not in `.env.example`) | — | Fake adapter for tests. The owner must create free keys (setup step). Add the names to `.env.example` and SETUP.md. |
| Verified YouTube channel | thumbnails.set | unknown | — | 403 → store the cover, log it (D-19) |
| slopcheck | package audit | ✗ (install denied) | — | human-verify checkpoint |

**Missing dependencies with no fallback:** none blocking. The real cutaways need the owner's free API keys, but the fake adapters cover development and tests.

## Security Domain

### Applicable ASVS Categories (Level 1)
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (no user auth) | — |
| V3 Session Management | no | — |
| V4 Access Control | no | — |
| V5 Input Validation | **yes** | Zod on LLM script fields (`stockQuery` charset/length, emoji regex, labels ≤ 3 words); `encodeURIComponent` for queries; icon names resolved only through a `chars.json`/`icons` lookup; `StaticFileNameSchema` for every props file (clips, cover) |
| V6 Cryptography | no new crypto | — |
| V8 Data Protection | yes | API keys only from env, checked by name; Pixabay `key=` redacted from logs and errors |
| V12 Files/Resources | **yes** | Download guard: https, host allowlist checked after redirects, byte cap, ffprobe validation, re-encode before use; filenames generated by code (`clips/<beatId>.mp4`) |
| V14 Config | yes | Style config Zod plus contrast superRefine; ConfigError names the file |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| SSRF / arbitrary download through a manipulated API response link | Tampering | Host allowlist on the final URL, https only, size cap |
| Malicious media file exploiting the decoder | Tampering/EoP | ffprobe-validate, then transcode with system ffmpeg (execFile arrays, no shell). The composition only ever sees our re-encoded file. |
| Prompt-injected `stockQuery` / labels (markup, URLs) | Tampering | Charset whitelist, React text nodes only, never `dangerouslySetInnerHTML` for LLM text |
| API key leakage (Pixabay query param) | Information disclosure | Redaction (Pitfall 7); never log full URLs |
| Rate-limit abuse or ToS breach (Pexels/Pixabay) | DoS / compliance | 24 h DB cache, p-retry with `Retry-After`, ≤ 2 queries per provider per video |
| Path traversal through clip or cover names | Tampering | Code-generated names + `StaticFileNameSchema` |
| Licence misuse (logos/brands in Pixabay) | Repudiation/compliance | `safesearch=true`, `stock_clips` audit row with query and page URL |

## Suggested Plan Split (MVP vertical slices)

The roadmap targets 2 plans; CONTEXT allows more. Recommended, each one a demo-able slice:

1. **03-01 Scene engine slice:**
   - script schema additions + lint (Pattern 2)
   - RenderProps v2 + WR-10
   - beat timeline (Pattern 1)
   - port the spike kit (toon, PipLite, Island, paper primitives, captions with stroke)
   - `render.gl`/jpeg/concurrency config
   - **one 3D scene type + one diagram type** end to end on the bench fixture
   - local Docker `--cpus=2` timing
2. **03-02 Diagram family (VID-02):**
   - all 4 diagram templates (data-driven, D-04 values)
   - 3D scene variants (title, analogy, character) with stickers
   - PaperWipe transitions
   - ErrorBoundary fallback
   - stills for each scene type
3. **03-03 Variety + cover (VID-04, VID-05):**
   - `config/style.yaml` pools + contrast rule
   - `pickStyle` + DB column
   - 4 caption styles × 2 positions
   - settings, props, camera presets, Pip side
   - `Cover` composition + `renderStill`
   - `thumbnails.set` flow
4. **03-04 Stock cutaways (VID-03):**
   - Pexels/Pixabay/fake adapters
   - ranking, cache and attribution tables
   - download guard, transcode, Cutaway card
   - description credit lines
   - REQUIREMENTS/ROADMAP rewording (D-07)
5. **03-05 QA gate + runner benchmark (VID-06):**
   - the `qa` stage with all checks + retry/block/alert + grabs
   - `pnpm eli5 bench`, docker-smoke extension, `render-benchmark.yml`, one real dispatch
   - owner human-verify of a full sample (memory rule)

Waves: 03-01 comes first. 03-04 and 03-05's QA core (pure checks + ffmpeg parsers) can start in parallel with 03-02 and 03-03 once the RenderProps v2 shape is merged. The benchmark dispatch must come last, because it needs the full scene set.

## Sources

### Primary (HIGH confidence)
- Repo code read in this session: `packages/core/src/schemas/{script,render-props,variation}.ts`, `script/variation-pick.ts`, `captions/{pages,align}.ts`, `apps/pipeline/src/{orchestrator/run.ts,orchestrator/checkpoint.ts,stages/*.ts,audio/ffmpeg.ts,adapters/publish/youtube.ts}`, `apps/video/src/*`, `config/*.yaml`, `Dockerfile`, `scripts/docker-smoke.sh`
- Spike `git show 3c32f5a:` for: `apps/video/package.json`, `spike03/*.sh`, `check-captions.ts`, `src/spike03/{toon,Captions}.tsx`, `lite/{SpikeLite3D,PipLite,WorldLite}.tsx`, `hybrid/{SpikeHybrid,Scenes2D,paper}.tsx`, `proto3d/{timeline,camera}.ts`
- Local measurements: ffmpeg detectors on the Phase 2 live video and the spike samples; onset-drift computation; blackdetect thresholds on lavfi colours; `ffmpeg -h filter=` option lists (host 8.1, image 5.1.9)
- https://www.pexels.com/api/documentation/: video search params, fields, limits, attribution
- https://pixabay.com/api/docs/: video params, hit fields, 100/60 s, 24 h cache
- https://developers.google.com/youtube/v3/docs/thumbnails/set, `/docs/errors` (thumbnails.set table), `/determine_quota_cost` (50 units)
- https://www.remotion.dev/docs/three and https://www.remotion.dev/docs/gl-options
- https://docs.github.com/en/actions/reference/runners/github-hosted-runners: private 2 vCPU / 8 GB / 14 GB
- npm registry (`npm view`): versions, peerDependencies, created dates, no postinstall; GitHub releases API for action majors
- Installed `@remotion/renderer@4.0.539` / `@remotion/media@4.0.539` type definitions

### Secondary (MEDIUM confidence)
- https://support.google.com/youtube/answer/72431: Shorts thumbnail 9:16, verified account
- https://www.pexels.com/license/ and https://pixabay.com/service/license-summary/
- W3C WCAG 2.x relative luminance and contrast ratio definitions (formula from training, standard and stable) [CITED]

### Tertiary (LOW confidence)
- Third-party claim that Shorts custom thumbnails need YPP
- `docker/build-push-action` `type=gha` cache + `load: true` combination

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH for existing packages. New packages are [ASSUMED] per protocol (no slopcheck), but were spike-proven.
- Architecture: MEDIUM-HIGH. The timing and pipeline wiring follow existing patterns. Generic 3D scene quality is unproven (A4).
- QA gate: HIGH. Filters and thresholds were exercised on real artifacts.
- Pitfalls: HIGH. Most were reproduced in this session.

**Research date:** 2026-12-05
**Valid until:** 2027-01-04 (30 days). Re-check the YouTube thumbnail rules and the Pexels link hosts at implementation time.
