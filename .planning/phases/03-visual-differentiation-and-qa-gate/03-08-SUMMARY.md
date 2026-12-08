---
phase: 03-visual-differentiation-and-qa-gate
plan: 08
subsystem: video + pipeline (cover / thumbnail)
tags: [remotion, renderStill, youtube, thumbnails, VID-05, D-19]
requires:
  - 03-04 (MiniPip, paper kit, PaletteContext, renderVideo serveUrl input)
  - 03-02 (uploads.thumbnail column, repo.uploads.setThumbnail)
provides:
  - Cover composition (1 frame, 1080x1920) registered in Root.tsx
  - CoverPropsSchema / coverWords in @eli5/core
  - stages/cover.ts (renderCover, coverKeyWord, CoverArtifactSchema)
  - checkpointed non-blocking 'cover' stage in run.ts on the shared bundle
  - Publisher.setThumbnail (optional port method) + ThumbnailResult type
  - YouTube setThumbnail with processingDetails poll; fake publisher returns 'set'
  - uploadStage thumbnail hook recording uploads.thumbnail
affects:
  - apps/pipeline/src/stages/render.ts (renderVideo now returns the serveUrl it used)
tech-stack:
  added: []
  patterns:
    - one webpack bundle per run, shared by render, render.r2 and the cover still (lazy sharedServeUrl)
    - Remotion <Freeze> to pose a frame-driven component (MiniPip) on a 1-frame composition
    - never-fatal side effect after a persisted state transition (own try/catch, status recorded)
key-files:
  created:
    - apps/video/src/Cover.tsx
    - apps/pipeline/src/stages/cover.ts
    - apps/pipeline/test/cover.test.ts
  modified:
    - packages/core/src/schemas/render-props.ts
    - packages/core/src/ports/publisher.ts
    - apps/video/src/Root.tsx
    - apps/pipeline/src/stages/render.ts
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/src/stages/upload.ts
    - apps/pipeline/src/adapters/publish/youtube.ts
    - apps/pipeline/src/adapters/publish/fake.ts
    - apps/pipeline/test/youtube.test.ts
    - apps/pipeline/test/e2e-fake.test.ts
decisions:
  - "Cover question is topic.question; key word comes from the hook beat's emphasis (longest matching non-stopword), else the question's longest non-stopword"
  - "Pip's cover pose (curious/spark/wave) is seeded from the job id: varies per video, stable on resume"
  - "The cover stage runs right after render (before mix/QA); a failure only warns (alert level warn, stage 'cover') and the upload goes ahead without a thumbnail"
  - "renderVideo returns its serveUrl so run.ts can reuse the bundle without importing bundleComposition before render (tests that stub render.js keep working; their cover stage fails softly)"
  - "A resumed job that is already posted but has no thumbnail status tries the thumbnail once more"
  - "Processing status 'failed'/'terminated' maps to thumbnail 'failed'; processing-poll errors are retried until the 5 min cap ('pending')"
metrics:
  duration: ~35 min
  completed: 2026-12-08
---

# Phase 3 Plan 8: Cover card and YouTube thumbnail Summary

Every run now renders a designed 1080x1920 cover card (question on a cut-paper card with the key word in captionHi, 3D Pip frozen in a seeded pose, palette background) with `renderStill` on the video's own bundle, and after a successful YouTube upload sets it as the thumbnail once processing has succeeded, recording 'set' / 'unsupported' / 'pending' / 'failed' on the upload row without ever affecting the upload.

## Tasks

| Task | Name | Commit |
| ---- | ---- | ------ |
| 1 | Cover card composition and cover stage on the shared bundle | 6d3cc7b |
| 2 | Set the cover as the YouTube thumbnail after processing, never fatal | 3a75ab6 |

## What was built

- **Cover.tsx**: static composition. Palette `bg`, flat `bgAlt`/accent confetti, a rotated paper card (ink border, hard offset shadow) holding the question in caption style (white fill, `captionStroke` stroke, `captionHi` key word), a paper "?" sticker on the side away from Pip, and `MiniPip` inside `<Freeze frame={27}>` with a stand-in beat that yields the pose (spark = emphasis cue, wave = hook role, curious = neutral). Font size steps down with question length (124/106/90/74). All inside the key-content box.
- **cover.ts**: `coverKeyWord`, `CoverArtifactSchema {coverPath, coverSha256, bytes}`, `renderCover` (selectComposition 'Cover', jpeg 90, re-render at 75 when above 2 MiB, error if still above).
- **run.ts**: `sharedServeUrl()` memoises one bundle per run; `render`/`render.r2` pass and capture it; the `cover` stage uses it. Cover stage inputSha = sha256Json({question, keyWord, style, pipPose}); isValid = file exists and sha matches. `coverPath` is passed to `uploadStage`.
- **youtube.ts**: `setThumbnail(remoteId, coverPath)` with a `withClients` helper (token load, refresh merge/save awaited), size check (2 MiB), `videos.list({part:['processingDetails']})` poll every 15 s up to 5 min (injectable `sleep` / `thumbnailPoll`), then `thumbnails.set` with `image/jpeg` + `createReadStream`. `classifyThumbnailError`: 429/uploadRateLimitExceeded -> pending, 403/forbidden -> unsupported (warn mentions a verified channel), else failed. All logged messages go through `sanitizeGoogleError`; the 50-unit quota cost is logged with the result.
- **upload.ts**: `attachThumbnail` runs after the 'posted' row is persisted and outside the publish try/catch; a throwing `setThumbnail` is recorded as 'failed'; dry run and kill switch return before it; a missing cover file skips it (thumbnail stays null).

## Verification

- `pnpm vitest run --project pipeline cover`: 12 tests (pure key word, schema, real renderStill at 1080x1920 <= 2 MiB with sha match and a non-flat Pip region, long-question right-side wave render, fakes run producing cover.jpg + cached stage reuse on resume, a cover failure that warns and does not block).
- `pnpm vitest run --project pipeline youtube`: 23 tests incl. set / 403 / 429 / timeout / other error / >2 MiB / missing token or file, and uploadStage hook cases (set, throw, unsupported, pending, dry run, kill switch, missing cover, resume).
- e2e-fake: the CLI run asserts cover.jpg is 1080x1920 <= 2 MiB and the upload row's thumbnail is 'set'; the QA audio-retry run asserts setThumbnail was called once with `<jobDir>/cover.jpg` and recorded 'set'.
- `pnpm typecheck` passes.
- Visual check (owner memory): the real cover stills were opened and inspected: question readable, key word coloured, Pip drawn with the expected pose on the configured side, everything inside the content box.

## Deviations from Plan

### Auto-fixed / adjusted

**1. [Rule 3 - Blocking] renderVideo returns its serveUrl (render.ts not in the plan's file list)**
- **Issue:** three test files stub `stages/render.js` with only `renderVideo`; calling `bundleComposition` in run.ts before the render stage would break them.
- **Fix:** `RenderVideoResult.serveUrl`; run.ts captures it from the render call and only calls `bundleComposition` lazily for the cover when no render ran in this process (cached render on resume). In the stubbed tests the cover stage fails softly (warn alert, stage 'cover'), which is the intended CR-01 behaviour.
- **Files:** apps/pipeline/src/stages/render.ts, apps/pipeline/src/orchestrator/run.ts
- **Commit:** 6d3cc7b

**2. [Rule 2 - Correctness] Thumbnail retried on resume of an already-posted job**
- A process killed between 'posted' and the thumbnail call would otherwise never attach the cover. The already-posted path now tries once when `thumbnail` is null (not under the kill switch).
- **Files:** apps/pipeline/src/stages/upload.ts

**3. [Rule 1 - Readability] wordSpacing on the cover text**
- The thick text stroke visually closed up the spaces ("Whyisthe") in the first real render; added `wordSpacing: 0.14em` and re-checked the still.

### TDD gate note
Tests and implementation were written and committed together per task (one `feat` commit each), not as separate RED/GREEN commits.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model (T-03-23..27 mitigations applied: fixed `<jobDir>/cover.jpg`, 2 MiB check, `image/jpeg`; sanitized errors; separate try/catch; keyWord schema refine, text nodes only).

## Full suite

`pnpm vitest run`: 47 files passed, 2 skipped; 501 tests passed, 3 skipped (695 s).

## Self-Check: PASSED

- FOUND: apps/video/src/Cover.tsx, apps/pipeline/src/stages/cover.ts, apps/pipeline/test/cover.test.ts
- FOUND commits: 6d3cc7b, 3a75ab6
