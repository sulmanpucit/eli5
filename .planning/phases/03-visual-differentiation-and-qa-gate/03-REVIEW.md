---
phase: 03-visual-differentiation-and-qa-gate
reviewed: 2026-12-09T22:11:12Z
depth: standard
files_reviewed: 128
files_reviewed_list:
  - .github/workflows/render-benchmark.yml
  - apps/pipeline/drizzle/0003_remarkable_punisher.sql
  - apps/pipeline/src/adapters/llm/anthropic.ts
  - apps/pipeline/src/adapters/llm/fake-script.ts
  - apps/pipeline/src/adapters/llm/prompts.ts
  - apps/pipeline/src/adapters/publish/fake.ts
  - apps/pipeline/src/adapters/publish/youtube.ts
  - apps/pipeline/src/adapters/stock/common.ts
  - apps/pipeline/src/adapters/stock/download.ts
  - apps/pipeline/src/adapters/stock/fake.ts
  - apps/pipeline/src/adapters/stock/index.ts
  - apps/pipeline/src/adapters/stock/pexels.ts
  - apps/pipeline/src/adapters/stock/pixabay.ts
  - apps/pipeline/src/audio/ffmpeg.ts
  - apps/pipeline/src/bench.ts
  - apps/pipeline/src/cli.ts
  - apps/pipeline/src/config.ts
  - apps/pipeline/src/container.ts
  - apps/pipeline/src/db/client.ts
  - apps/pipeline/src/db/preflight.ts
  - apps/pipeline/src/db/repo.ts
  - apps/pipeline/src/db/schema.ts
  - apps/pipeline/src/exit-codes.ts
  - apps/pipeline/src/orchestrator/run.ts
  - apps/pipeline/src/orchestrator/topic-loop.ts
  - apps/pipeline/src/stages/cover.ts
  - apps/pipeline/src/stages/icons.ts
  - apps/pipeline/src/stages/metadata.ts
  - apps/pipeline/src/stages/mix.ts
  - apps/pipeline/src/stages/props.ts
  - apps/pipeline/src/stages/qa.ts
  - apps/pipeline/src/stages/render.ts
  - apps/pipeline/src/stages/script.ts
  - apps/pipeline/src/stages/stock-rank.ts
  - apps/pipeline/src/stages/stock.ts
  - apps/pipeline/src/stages/style.ts
  - apps/pipeline/src/stages/upload.ts
  - apps/pipeline/src/stages/variation.ts
  - apps/pipeline/src/stock-search.ts
  - apps/pipeline/test/anthropic.test.ts
  - apps/pipeline/test/bench.test.ts
  - apps/pipeline/test/container.test.ts
  - apps/pipeline/test/cover.test.ts
  - apps/pipeline/test/db.test.ts
  - apps/pipeline/test/e2e-fake.test.ts
  - apps/pipeline/test/helpers/scripts.ts
  - apps/pipeline/test/palette-black.test.ts
  - apps/pipeline/test/prompts.test.ts
  - apps/pipeline/test/props.test.ts
  - apps/pipeline/test/qa-detect.test.ts
  - apps/pipeline/test/qa-stage.test.ts
  - apps/pipeline/test/real-config.test.ts
  - apps/pipeline/test/render-3d.test.ts
  - apps/pipeline/test/render.test.ts
  - apps/pipeline/test/stock-adapters.test.ts
  - apps/pipeline/test/stock-stage.test.ts
  - apps/pipeline/test/style-stage.test.ts
  - apps/pipeline/test/topic-loop.test.ts
  - apps/pipeline/test/youtube.test.ts
  - apps/video/src/captions/CaptionPage.tsx
  - apps/video/src/Cover.tsx
  - apps/video/src/Eli5Short.tsx
  - apps/video/src/paper/Icon.tsx
  - apps/video/src/paper/layout.ts
  - apps/video/src/paper/PaletteContext.tsx
  - apps/video/src/paper/paper.tsx
  - apps/video/src/Root.tsx
  - apps/video/src/scenes/Comparison.tsx
  - apps/video/src/scenes/Cutaway.tsx
  - apps/video/src/scenes/KeywordCard.tsx
  - apps/video/src/scenes/LabeledDiagram.tsx
  - apps/video/src/scenes/MiniPip.tsx
  - apps/video/src/scenes/PaperWipe.tsx
  - apps/video/src/scenes/pipMood.ts
  - apps/video/src/scenes/ProcessFlow.tsx
  - apps/video/src/scenes/registry.tsx
  - apps/video/src/scenes/ScaleZoom.tsx
  - apps/video/src/scenes/Scene3D.tsx
  - apps/video/src/scenes/SceneErrorBoundary.tsx
  - apps/video/src/three/CameraRig.tsx
  - apps/video/src/three/decor.tsx
  - apps/video/src/three/Island.tsx
  - apps/video/src/three/Lights.tsx
  - apps/video/src/three/PipLite.tsx
  - apps/video/src/three/pipProps.tsx
  - apps/video/src/three/Toon.tsx
  - apps/video/src/timeline.ts
  - apps/video/src/TitleCard.tsx
  - apps/video/test/cutaway.test.ts
  - apps/video/test/layout.test.ts
  - apps/video/test/style-render.test.ts
  - config/default.yaml
  - config/prompts/factcheck.md
  - config/prompts/script.md
  - config/real.example.yaml
  - config/style.yaml
  - packages/core/src/captions/pages.ts
  - packages/core/src/index.ts
  - packages/core/src/metadata/limits.ts
  - packages/core/src/ports/llm.ts
  - packages/core/src/ports/publisher.ts
  - packages/core/src/ports/stock-media.ts
  - packages/core/src/qa/coverage.ts
  - packages/core/src/qa/drift.ts
  - packages/core/src/schemas/config/index.ts
  - packages/core/src/schemas/config/stock.ts
  - packages/core/src/schemas/job.ts
  - packages/core/src/schemas/render-props.ts
  - packages/core/src/schemas/script.ts
  - packages/core/src/schemas/style.ts
  - packages/core/src/script/lint.ts
  - packages/core/src/script/numbers.ts
  - packages/core/src/script/variation-pick.ts
  - packages/core/src/style/contrast.ts
  - packages/core/src/style/pick.ts
  - packages/core/src/timeline/beats.ts
  - packages/core/test/beats.test.ts
  - packages/core/test/contrast.test.ts
  - packages/core/test/lint.test.ts
  - packages/core/test/metadata.test.ts
  - packages/core/test/numbers.test.ts
  - packages/core/test/qa-coverage.test.ts
  - packages/core/test/qa-drift.test.ts
  - packages/core/test/render-props.test.ts
  - packages/core/test/schemas.test.ts
  - packages/core/test/style-pick.test.ts
  - packages/core/test/variation.test.ts
  - scripts/docker-smoke.sh
findings:
  critical: 1
  warning: 11
  info: 6
  total: 18
status: issues_found
---

# Phase 3: Code Review Report

**Reviewed:** 2026-12-09T22:11:12Z
**Depth:** standard
**Files Reviewed:** 128 (non-test pipeline/core source, the workflow, the scripts and the config read in full; the 3D/scene components and tests skimmed)
**Status:** issues_found

## Narrative Findings (AI reviewer)

## Summary

The QA gate is wired fail-closed in `run.ts`. A failed attempt is never cached as a pass (`isValid: q.passed`), only the passing attempt's video is uploaded, and the retry, hand-back and park flow is correct when a run is resumed. The stock downloader checks the host on the first request, on every redirect and on the final URL, and caps both the declared and the streamed byte count. Migrations are blocked while a job is `running`. The benchmark workflow passes its inputs through `env:`, so they cannot inject into the shell, and it runs with `contents: read`.

There is still one way for a broken video to pass the gate. If the narration goes silent part-way through while the captions keep going, the video is uploaded (CR-01). The remaining findings are robustness gaps:
- Jobs can be stranded in the `rendered` status, and the migration guard does not see them.
- A job whose render fails the same way every time is resumed forever.
- The QA retry re-renders the video for failures that a re-render can never fix.
- Missing stock keys stop the whole run, even though stock footage is meant to be optional.
- Nothing stops a run from publishing the fake test-pattern stock clip.
- A file-system error in the downloader is not handled and can crash the process.
- Thumbnail `pending` and quota results are handled wrongly.

## Critical Issues

### CR-01: Narration that cuts out mid-video passes QA and is uploaded (dead_air and drift both skip it)

**File:** `apps/pipeline/src/stages/qa.ts:158`, `apps/pipeline/src/stages/qa.ts:181-193`
**Issue:** `dead_air` keeps only silences with `s.end < long.durationSec - EOF_EPSILON_SEC`. A silence that starts mid-narration and runs to the end of the file is therefore treated as the "EOF tail" and dropped, even when it starts long before the last caption ends. Example: a TTS take whose audio stops at 20 s while the aligned captions run to 70 s.
- The lead-silence check passes, because speech starts at 0.
- `coverage` passes, because captions exist for every word.
- Loudness passes, because the master loop gains the music bed up to -14 LUFS.
- The only check that catches it is the `drift` end check (`|lastCaptionEnd - voiceEnd| <= maxEndMs`). That check only runs when `drift.n >= minOnsets` (10). With fewer matched clause onsets, for example when the voice stops after a few sentences, drift is marked `passed: true` with "insufficient onsets", and the video is uploaded with 50 s of captions over music and no voice.

This is exactly the failure class the gate exists to stop.
**Fix:** Clamp every silence to the speech window instead of discarding EOF-reaching silences. Enforce the end check whatever the onset count:
```ts
const gaps = long.silences.filter((s) => {
  const end = Math.min(s.end, lastCaptionEndSec);
  return s.start < lastCaptionEndSec && end - s.start > qa.deadAir.maxSec;
});
// drift: always evaluate endMs; only median/p90/trend depend on n >= minOnsets
const endOk = endMs <= d.maxEndMs;
if (drift.n < d.minOnsets) add({ id: 'drift', passed: endOk, value: `insufficient onsets (${drift.n}), end ${Math.round(endMs)} ms`, rule: driftRule, atSec: endOk ? [] : [voiceEndSec] });
```
Add a regression test: a voice track that is silent from 20 s to the end, with captions up to 70 s, must fail.

## Warnings

### WR-01: Any crash or throw after render strands the job in `rendered`; resume and the migration guard both ignore it

**File:** `apps/pipeline/src/orchestrator/run.ts:273`, `apps/pipeline/src/db/repo.ts:188-190`, `apps/pipeline/src/db/preflight.ts:41`
**Issue:** The job is set to `rendered` straight after the first render. `findRunning()` (automatic resume) and `findRunningJobsRaw()` (migration guard) both look only for `status = 'running'`. Phase 3 put a lot of work after this point:
- cover render
- mix
- QA, which runs several ffmpeg probes; any of them throwing, for example on a voice render with no audio stream, propagates out of `runPipeline`
- `render.r2` and `mix.r2`
- a thumbnail poll of up to 5 minutes

A crash, a timeout or an ffmpeg error anywhere in that window leaves the job `rendered` and its topic `in_progress` permanently. The next scheduled run starts a new job, and the topic is never given back. The e2e test confirms this: "The job is 'rendered' after the render stage, so it is resumed explicitly by id". The migration guard can also apply a schema change under such a job, and its cached artifacts can then be resumed by hand with `--job`, which is the case T-03-06 is meant to prevent.
**Fix:** Keep the job `running` until a terminal outcome and record "rendered" as a stage, not a status. Otherwise include `rendered` in both `findRunning()` and `findRunningJobsRaw()`: `WHERE status IN ('running','rendered')`. Wrap `runQa` so an exception becomes a failed QA artifact with outcome `qa_failed` and an alert, instead of an unhandled throw.

### WR-02: A job whose render fails deterministically is resumed every day without limit, and the cutaway layer is outside the scene error boundary

**File:** `apps/pipeline/src/orchestrator/run.ts:92-104`, `apps/video/src/Eli5Short.tsx:51-55`
**Issue:** `openJob` always resumes the latest `running` job, and there is no attempt counter. Phase 3 adds new render inputs that come from outside:
- stock clips
- emoji icons
- 3D scenes under swangle

If one of them makes `renderMedia` fail the same way every time, the cached `stock` and `props` artifacts reproduce the failure on every resume. The daily slot then never produces a video again until someone intervenes. `Cutaway` is rendered outside `SceneErrorBoundary`, so a cutaway that throws fails the whole render, against D-10 ("missing footage never blocks a video").
**Fix:** Count resume attempts per job (a `jobs.attempts` column or the `job_stages` rows) and mark the job `failed` with an alert after N attempts, for example 2. Wrap the cutaway `<Sequence>` content in `SceneErrorBoundary`, falling back to the beat's own scene. When a render of props that include clips fails, also retry once with `clips: {}`.

### WR-03: The QA "video" retry re-renders for failures a re-render cannot fix (coverage, drift)

**File:** `apps/pipeline/src/stages/qa.ts:58-64`, `apps/pipeline/src/orchestrator/run.ts:385-389`
**Issue:**
- `coverage` is a pure function of `narration`, `props.captions`, `paging` and `hiddenUntilMs`.
- `drift` compares the voice onsets against `props.captions`.
- `render.r2` re-renders the identical `props`, because its inputSha is `sha256Json(props)`.

So a coverage or drift failure is reproduced exactly, after spending a full render: about 10-25 minutes on a 2-vCPU runner against a 30-minute budget, which risks the job timeout. Only black, freeze and resolution can plausibly change between renders.
**Fix:** Classify `coverage` and `drift` as `block`, or as their own non-retry class: `const BLOCK_CHECKS = new Set(['duration','dead_air','coverage','drift'])`. Keep `video` for `black`, `freeze` and `resolution`.

### WR-04: Missing Pexels or Pixabay keys stop the whole run, although stock is meant to be optional

**File:** `apps/pipeline/src/adapters/stock/index.ts:18-21`, `apps/pipeline/src/container.ts:58`
**Issue:** With `stock.provider: real`, `createStockSources` throws `ConfigError` inside `buildContainer`. A missing or expired `PIXABAY_API_KEY` therefore stops the daily run before it starts, which contradicts D-10 ("missing footage never blocks a video") and the core value. A missing key should behave like a failed search: an alert, and no cutaways.
**Fix:** Build only the sources whose key is present. Log a warning and alert for each missing key, and return `[]` when neither key is present. Keep the strict check only in `stock search`.

### WR-05: Nothing stops a real publish from using the fake test-pattern stock clip

**File:** `apps/pipeline/src/cli.ts:239-245`, `scripts/docker-smoke.sh:206`, `config/default.yaml:99`
**Issue:**
- `stock.provider` defaults to `fake`, which renders ffmpeg `testsrc2` colour bars into a cutaway card and adds the "Footage: ELI5 test pattern (test clip)" credit.
- The startup provider log leaves out `stock`.
- The docker-smoke real-mode guard (WR-09 pattern) checks `topics,llm,tts,music,publisher.youtube` only.

A real run with `ELI5_YOUTUBE_PROVIDER=youtube` and no stock override would publish colour bars to the channel, and the smoke guard would report it as OK.
**Fix:** Add `stock: config.stock.provider` to the startup `providers` log and to the smoke `FAKES` list. Also refuse to build the container, or refuse to publish, when the publisher is real and any content provider (including stock) is `fake`, unless an explicit `allowFakeContent` flag is set.

### WR-06: The downloader's write stream has no error handler (can crash the process or hang)

**File:** `apps/pipeline/src/adapters/stock/download.ts:127-146`
**Issue:** `createWriteStream(tmp)` has no `'error'` listener. If an open or write fails (ENOSPC, EACCES, the dir removed by a concurrent `rm(tmpDir)`), Node emits `'error'` with no listener, which is an uncaught exception that crashes the pipeline. The `try/catch` does not catch it. If `write()` returned false before the error, the `await new Promise(r => out.once('drain', r))` never resolves, and the deadline signal does not interrupt it.
**Fix:** Use `stream/promises` `pipeline()` with a byte-counting `Transform`, or attach `out.on('error', ...)` and race the drain wait against the error:
```ts
const streamErr = new Promise<never>((_, rej) => out.once('error', rej));
if (!out.write(value)) await Promise.race([once(out, 'drain'), streamErr]);
```

### WR-07: Thumbnail `pending` is never retried, and quota or rate 403s are reported as `unsupported`

**File:** `apps/pipeline/src/stages/upload.ts:110`, `apps/pipeline/src/adapters/publish/youtube.ts:129-134`
**Issue:**
- The resume path only retries when `existing.thumbnail === null`. A `pending` result (still processing after 5 minutes, or a 429) is recorded and never tried again, so the status means "lost".
- `classifyThumbnailError` maps every HTTP 403 to `unsupported` and logs "custom thumbnails need a verified channel". YouTube also returns 403 for `quotaExceeded`, `insufficientPermissions` and `forbidden` (ownership). A quota outage is therefore reported to the owner as a channel-verification problem.
**Fix:** Retry when `existing.thumbnail === null || existing.thumbnail === 'pending'`. Classify by `reason`:
- `quotaExceeded` or `rateLimitExceeded`: `pending`
- `forbidden`: `unsupported`
- any other 403: `failed`

### WR-08: A later topic attempt in the same job keeps the style picked for the first topic

**File:** `apps/pipeline/src/stages/style.ts:14-15`, `apps/pipeline/src/db/repo.ts:259-271`
**Issue:** When `variation.t2` runs for a second topic (the first topic failed fact-check), `variations.record` upserts the row but leaves the `style` column alone. `pickStyleStage` then returns the existing style. The setting and prop were tag-matched to topic 1's question, for example `beach` for an ocean question shown on a space question. This defeats the D-14 topic match.
**Fix:** Clear the style when the variation's topic changes, with `style: null` in `record`'s `set`. Alternatively, key the reuse check on `(jobId, topicId)`, for example by storing `topicId` inside the style JSON and re-picking on a mismatch.

### WR-09: The QA thresholds duplicate the mix and duration settings and are not cross-validated

**File:** `config/default.yaml:84-87`, `config/default.yaml:134`, `config/default.yaml:141-144`, `packages/core/src/schemas/config/index.ts` (QaConfigSchema)
**Issue:** These pairs are separate settings with nothing checking they agree:
- `qa.lufsTarget` and `audio.mix.targetLufs`
- `qa.maxTruePeakDb` and `audio.mix.truePeakDb`
- `qa.durationSec` and `pipeline.duration.windowMs`

If the owner changes the mix target, for example to -16 LUFS, without changing `qa`, every video fails QA. Each failure costs a re-mix and the topic is parked after two jobs, so the channel silently stops publishing. `durationSec` is also not checked to be `[min <= max]`.
**Fix:** Default the QA targets from the mix and duration config (derive them in `loadConfig`), or add an `AppConfigSchema.superRefine` that rejects a mismatch and a reversed tuple.

### WR-10: The kill switch is not re-checked before `setThumbnail` on a fresh upload

**File:** `apps/pipeline/src/stages/upload.ts:166-168`
**Issue:** FND-06 says the kill switch "blocks every publisher call". The resume path checks `isKillSwitchOn` before the thumbnail call (line 110), but a fresh upload calls `attachThumbnail` after a poll of up to 5 minutes with no check. A switch flipped during the upload, the intended emergency stop, still lets a quota-consuming `thumbnails.set` through.
**Fix:** `if (!isKillSwitchOn(config, deps.env)) thumbnail = await attachThumbnail(...)`. Better, also check inside `setThumbnail` right before `thumbnails.set`.

### WR-11: Resuming a `qa_failed` job with `--job` can publish a topic that was already handed back and reused

**File:** `apps/pipeline/src/orchestrator/run.ts:94-98`, `apps/pipeline/src/orchestrator/run.ts:414-417`
**Issue:**
1. A `qa_failed` job hands its topic back with `markNew`.
2. A later job can pick up and publish that topic.
3. `openJob` resets any job to `running` when given `--job`. If the owner later resumes the old job (for example after relaxing a QA threshold), it can pass QA and publish the same question a second time.
4. `markUsed` then overwrites the topic state.

Nothing checks that the job's topic is still `in_progress` for this job.
**Fix:** When a terminal job (`qa_failed`, `failed`, `exhausted`) is resumed, check that its topic is not `used` or claimed by another job. Otherwise refuse, or re-claim the topic atomically before continuing.

## Info

### IN-01: `numbersInText` uses `in` on plain object literals, so prototype keys such as "constructor" count as numbers

**File:** `packages/core/src/script/numbers.ts` (`t in SPECIAL`, `isUnit`, `isTens`, `isScale`)
**Issue:** `'constructor' in UNITS` is true, so the narration word "constructor" adds `Object` to the number set or produces `NaN` arithmetic in the `diagram_value` lint.
**Fix:** Use `Object.hasOwn(UNITS, t)` (or `Map`s), as `icons.ts` already does.

### IN-02: Both QA attempts write their frame grabs to the same `<jobDir>/qa/`

**File:** `apps/pipeline/src/stages/qa.ts:211-229`
**Issue:** The `qa.r2` grabs and `contact.jpg` overwrite or mix with the first attempt's, so the alert's `grabsDir` cannot tell the two attempts apart.
**Fix:** Pass the stage name and write to `<jobDir>/qa/<stage>/`.

### IN-03: The QA stage inputSha only covers the mixed video and `config.qa`

**File:** `apps/pipeline/src/orchestrator/run.ts:373`
**Issue:** The `dead_air` and `drift` results depend on `voice.videoSha256`, `props.captions`, `narration`, `paging` and `hiddenUntilMs`. These are only indirectly tied to the mixed video sha. Correctness depends on that coupling.
**Fix:** Add `voice: voice.videoSha256` and `sha256Json({captions, narration, paging, hiddenUntilMs})` to the inputSha.

### IN-04: The stock and props inputShas leave out timing and render config

**File:** `apps/pipeline/src/orchestrator/run.ts:222`, `apps/pipeline/src/orchestrator/run.ts:241`
**Issue:** The stock artifact (which holds `showMs` and the transcoded clip length) is keyed only on the cutaways and stock config, not on the beat ranges. The props are keyed without `config.render` (`captions` paging, `tailMs`, `fps`, `threeDpr`). A new take or a config change on resume reuses stale `showMs` and paging.
**Fix:** Include `ranges` in `stockInputSha`, and `config.render` in the props inputSha.

### IN-05: The workflow pins actions by major tag, not by commit SHA

**File:** `.github/workflows/render-benchmark.yml:32,36,39,75`
**Issue:** `actions/checkout@v7`, `docker/setup-buildx-action@v4`, `docker/build-push-action@v7` and `actions/upload-artifact@v7` can change under the workflow. The risk is low here (no secrets, `contents: read`), but the same pattern will be copied into the secret-bearing daily workflow.
**Fix:** Pin to full commit SHAs, with a version comment.

### IN-06: `fetchCutaways` sends a separate warn alert for every skipped beat, as well as the stage-level alert

**File:** `apps/pipeline/src/stages/stock.ts:195-200`
**Issue:** An outage of one stock provider produces one alert per cutaway beat (up to 2) on top of the per-source warn logs. This is noise rather than a bug.
**Fix:** Collect the skipped beats and send one summary alert per job.

---

_Reviewed: 2026-12-09T22:11:12Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
