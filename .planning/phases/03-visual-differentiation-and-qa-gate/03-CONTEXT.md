# Phase 3: Visual Differentiation and QA Gate - Context

**Gathered:** 2026-12-05
**Status:** Ready for planning

<domain>
## Phase Boundary

Each rendered video looks original. It is built from the script's beats as a per-scene mix of lite-3D scenes (Pip's island world) and flat 2D cut-paper diagram scenes. It can include framed real-world stock cutaways, and its palette, captions, setting and camera vary from video to video. It gets a designed cover card. No video reaches a platform without passing an automated QA gate. Requirements: VID-02, VID-03, VID-04, VID-05, VID-06.

Out of scope: scheduling, unattended daily runs, upload retries and alert delivery channels (Phase 4); affiliate links (Phase 5); TikTok/Meta (Phase 6); AI-generated images (QLT-03, rejected by the owner).

</domain>

<decisions>
## Implementation Decisions

### Visual system: 3D vs 2D (spike-backed)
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

### Render host and budget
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

### Stock footage (VID-03, reworded)
- **D-07:** Stock footage appears as **framed "real world" cutaways**, never full-bleed backgrounds:
  - 0–2 per video, in a rounded photo, phone or window card with a label (the RealityCutaway pattern in visual-direction.md §13).
  - **The VID-03 and roadmap wording changes** from "fetched per scene as background" to "fetched for script-selected cutaway beats". The planner updates REQUIREMENTS.md and ROADMAP.md success criterion 2.
- **D-08:** The **script writer chooses** which beats (0–2) are cutaways, typically "you've seen this" or "wow" moments and never the hook. Each cutaway beat carries a 2–4 word `stockQuery`. The visual variety rotation may nudge the count (0, 1 or 2).
- **D-09:** **The code picks the clip; there is no AI judging.** It searches Pexels first (portrait filter), then Pixabay, and ranks by portrait aspect, duration and resolution. Clips are downloaded and cached locally before render; no remote URLs go into the composition. The Pixabay 24 h cache rule applies.
- **D-10:** **If no good clip is found, the cutaway is skipped** and falls back to an animated scene. Missing footage never blocks a video.
- **D-11:** Attribution:
  - A "Footage: Name / Pexels|Pixabay" line in the YouTube description, plus a DB record per clip used (source URL, provider, author, license, download date).
  - No on-screen credit.

### Per-video variety (VID-04)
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

### QA gate (VID-06) and thumbnail (VID-05)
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

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Scope and requirements
- `.planning/ROADMAP.md` (Phase 3): goal, success criteria and research flag. Success criterion 2 is reworded per D-07.
- `.planning/REQUIREMENTS.md`: VID-02 to VID-06. VID-03 is reworded per D-07.
- `.planning/STATE.md`: decisions history, the render-cost concern and WR-10.

### Visual direction and architecture
- `.planning/research/video-quality/visual-direction.md`: cut-paper style, motion system, scene catalogue (including §13 RealityCutaway), the StyleSeed idea and the hook rules.
- `.planning/research/video-quality/architecture.md`: scene architecture and render performance rules (jpeg, no filters, concurrency).
- `.planning/research/video-quality/script-audit.md`: the beat model that feeds scenes.
- `.planning/phases/02-content-and-voice-quality/02-CONTEXT.md`: D-09 (diagram labels only, full captions mandatory) and the beat schema decisions.

### Spike and prototype code (reference; port, don't merge blindly)
- Branch `worktree-agent-ac6eea5d8988a2487`, commit `3c32f5a`:
  - `apps/video/src/spike03/lite/` (variant A: lite 3D)
  - `apps/video/src/spike03/hybrid/` (variant B: 2D cut-paper diagrams and a small 3D Pip)
  - `apps/video/src/spike03/Captions.tsx` and `toon.tsx`
  - `apps/video/spike03/` (`bench-docker.sh`, `verify.sh`, `check-captions.ts`): the benchmark and verification scripts to reuse for the runner benchmark and QA
- Branch `worktree-agent-ae3732b01cbe8780a`: the original Pocket Sky prototype (`apps/video/src/proto3d/`), with `Overlay.tsx` caption paging and `timeline.ts` cue timing. Read it with git show; never modify that locked worktree.
- Owner-approved sample videos: `~/Desktop/TinyBigQuestions-sample-A-lite3d.mp4` and `~/Desktop/TinyBigQuestions-sample-B-hybrid.mp4`, each with a `-contact.png`.

### Stack docs
- `CLAUDE.md`:
  - Pexels and Pixabay endpoints, limits and attribution
  - `@remotion/*` 4.0.539 pinned exactly
  - `@remotion/media` tags
  - no remote URLs inside the composition
  - Docker image based on `node:24-bookworm-slim`

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `packages/core/src/schemas/script.ts`: these already exist, so the scene system maps onto them rather than inventing new types:
  - `SceneTypeSchema`: title_card, analogy_scene, labeled_diagram, process_flow, comparison, scale_zoom, character_moment
  - `DIAGRAM_SCENES`
  - `MotionSchema`
  - the cast, labels (up to 4) and emphasis per beat
- `packages/core/src/script/variation-pick.ts` and `config/variation.yaml`, with `apps/pipeline/src/stages/variation.ts`: the no-repeat rotation pattern and per-job recording to mirror for visual style picks (D-14).
- `apps/pipeline/src/audio/ffmpeg.ts`: the ffprobe, ebur128 and loudness measurement helpers, including the encoded-file LUFS check from WR-01, for the QA gate.
- `packages/core/src/captions/pages.ts` and `apps/video/src/captions/CaptionPage.tsx`: sentence caption paging and the every-word coverage logic.
- `apps/pipeline/src/stages/mix.ts`: the existing warn-alert and fallback pattern (CR-01) for "skip, don't block".
- The Phase 1 YouTube publisher in `apps/pipeline/src/stages/upload.ts` and its adapter: the hook point for thumbnail upload.

### Established Patterns
- Ports and adapters with fake providers for every external service. Stock providers need a fake adapter, and all tests run with fakes.
- Zod validation on every config load, with `ConfigError` naming the file. The contrast rule (D-16) fits here.
- Checkpointed stages with inputSha caching (`orchestrator/checkpoint.ts`). New stages (stock fetch, style pick, QA, cover) follow this pattern.
- Paid calls only with explicit owner approval. Pexels and Pixabay are free but need API keys in `.env`, checked by name only.

### Integration Points
- `apps/pipeline/src/stages/props.ts` → `apps/video/src/Eli5Short.tsx`: render props move from `{hook, captions, theme}` to beats, style seed, captions, audio and cutaway clip files.
- `apps/pipeline/src/orchestrator/run.ts`: insert the stock fetch (before render), style pick, cover still render, and QA gate (after mix, before upload).
- `apps/pipeline/src/stages/metadata.ts`: append footage credit lines (D-11) within the description byte limit.
- `scripts/docker-smoke.sh`: extend with the QA gate run and the new scene render.

</code_context>

<specifics>
## Specific Ideas

- The owner watched both spike videos and liked both, which is why the scenes are mixed per scene rather than choosing one style.
- The spike's "sky blue" story is the reference for the beat-to-scene feel: the prism split, the magnifier on the air bits, the wave comparison bars, the sky filling with blue arrows to Pip, and the sunset "long trip" over a curved Earth.
- Owner preference carried from Phase 2: full every-word captions, always, and the rendered video verified (frames and caption coverage) before it is shown to the owner.

</specifics>

<deferred>
## Deferred Ideas

- Safe-zone automated QA check: not selected now; consider it later if platform UI overlap shows up.
- AI judging of stock clips: rejected for now on cost. Revisit if clip relevance turns out poor.
- Larger style pools (12+ palettes and so on): grow through config after launch.
- On-screen footage credit: not needed now.

</deferred>

---

*Phase: 3-Visual Differentiation and QA Gate*
*Context gathered: 2026-12-05*
