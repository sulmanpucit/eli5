---
phase: 02-content-and-voice-quality
reviewed: 2026-12-03T11:49:13Z
depth: standard
files_reviewed: 74
files_reviewed_list:
  - .env.example
  - apps/pipeline/drizzle/0001_spicy_paladin.sql
  - apps/pipeline/drizzle/0002_motionless_raider.sql
  - apps/pipeline/src/adapters/llm/anthropic.ts
  - apps/pipeline/src/adapters/llm/fake-script.ts
  - apps/pipeline/src/adapters/llm/fake.ts
  - apps/pipeline/src/adapters/llm/index.ts
  - apps/pipeline/src/adapters/llm/prompts.ts
  - apps/pipeline/src/adapters/music/fake.ts
  - apps/pipeline/src/adapters/music/index.ts
  - apps/pipeline/src/adapters/music/library.ts
  - apps/pipeline/src/adapters/topics/fake.ts
  - apps/pipeline/src/adapters/topics/index.ts
  - apps/pipeline/src/adapters/topics/seed-file.ts
  - apps/pipeline/src/adapters/tts/fake.ts
  - apps/pipeline/src/adapters/tts/fal.ts
  - apps/pipeline/src/adapters/tts/index.ts
  - apps/pipeline/src/audio/ffmpeg.ts
  - apps/pipeline/src/cli.ts
  - apps/pipeline/src/config.ts
  - apps/pipeline/src/container.ts
  - apps/pipeline/src/db/repo.ts
  - apps/pipeline/src/db/schema.ts
  - apps/pipeline/src/music-scan.ts
  - apps/pipeline/src/orchestrator/checkpoint.ts
  - apps/pipeline/src/orchestrator/run.ts
  - apps/pipeline/src/orchestrator/topic-loop.ts
  - apps/pipeline/src/seeds-check.ts
  - apps/pipeline/src/stages/dedupe.ts
  - apps/pipeline/src/stages/lint.ts
  - apps/pipeline/src/stages/metadata.ts
  - apps/pipeline/src/stages/mix.ts
  - apps/pipeline/src/stages/props.ts
  - apps/pipeline/src/stages/render.ts
  - apps/pipeline/src/stages/safety.ts
  - apps/pipeline/src/stages/script.ts
  - apps/pipeline/src/stages/speed.ts
  - apps/pipeline/src/stages/tts.ts
  - apps/pipeline/src/stages/variation.ts
  - apps/pipeline/src/voice-sample.ts
  - apps/video/src/captions/CaptionPage.tsx
  - config/default.yaml
  - config/prompts/jargon.yaml
  - config/real.example.yaml
  - config/variation.yaml
  - packages/core/src/captions/align.ts
  - packages/core/src/captions/fold.ts
  - packages/core/src/captions/pages.ts
  - packages/core/src/errors.ts
  - packages/core/src/index.ts
  - packages/core/src/metadata/limits.ts
  - packages/core/src/ports/llm.ts
  - packages/core/src/ports/music.ts
  - packages/core/src/ports/topics.ts
  - packages/core/src/ports/tts.ts
  - packages/core/src/schemas/config/audio.ts
  - packages/core/src/schemas/config/index.ts
  - packages/core/src/schemas/config/llm.ts
  - packages/core/src/schemas/config/topics.ts
  - packages/core/src/schemas/config/tts.ts
  - packages/core/src/schemas/factcheck.ts
  - packages/core/src/schemas/jargon.ts
  - packages/core/src/schemas/music.ts
  - packages/core/src/schemas/script.ts
  - packages/core/src/schemas/topic.ts
  - packages/core/src/schemas/variation.ts
  - packages/core/src/script/duration.ts
  - packages/core/src/script/lint.ts
  - packages/core/src/script/readability.ts
  - packages/core/src/script/targets.ts
  - packages/core/src/script/variation-pick.ts
  - packages/core/src/topics/safety-prefilter.ts
  - packages/core/src/topics/similarity.ts
  - scripts/docker-smoke.sh
findings:
  critical: 2
  warning: 10
  info: 8
  total: 20
status: issues_found
---

# Phase 2: Code Review Report

**Reviewed:** 2026-12-03T11:49:13Z
**Depth:** standard
**Files Reviewed:** 74
**Status:** issues_found

## Narrative Findings (AI reviewer)

## Summary

I reviewed the Phase 2 pipeline at standard depth. Most of the time went on `apps/pipeline/src` (orchestrator, stages, audio, adapters) and `packages/core/src` (captions, script lint/duration, topics, schemas). Config, migrations and `scripts/docker-smoke.sh` got a lighter pass. Checkpointing is careful: inputSha keys, atomic writes and replay-safe stage keys. The candidate gate is bounded, and the fal adapter redacts secrets correctly. The weak points are failure semantics:

- **Deterministic mix failures stall the pipeline for good.** The music stage can fail the same way on every run. Because the job is resumed each time, no video ever ships again.
- **Recoverable writer errors burn seeds.** A transient or budget-related writer failure (`max_tokens`) permanently rejects a finite seed topic. The fal 422 path does the same.

Three of the four known live-run issues have a code-level cause, documented in WR-01 (loudness loop), WR-02 (mono) and WR-03 (hook shown twice). The writer `max_tokens` cause is part of CR-02.

## Critical Issues

### CR-01: A missing or unreadable music track stalls the pipeline permanently (every run resumes the same failing job)

**File:** `apps/pipeline/src/adapters/music/library.ts:50-58`, `apps/pipeline/src/music-scan.ts:88-89`, `apps/pipeline/src/stages/mix.ts:31-40`, `apps/pipeline/src/orchestrator/run.ts:198-226`
**Issue:**
- `pnpm eli5 music scan` keeps manifest entries whose file is gone. It only lists them under `missing`, and the comment says "kept, not removed".
- `createLibraryMusicSource.pick` never checks that the file exists. A pick of such an entry reaches `mixMusic`, and ffmpeg fails with a plain `Error`.
- `readMusicManifest` (missing or invalid `music/manifest.json`) and `probe` also throw from `chooseTrack`, before the mix stage starts.
- None of these are caught in `runPipeline`, so the job stays `running` and the topic stays `in_progress`.
- On the next scheduled run, `openJob` → `repo.jobs.findRunning()` resumes that same job. `chooseTrack` is seeded by the job id, so it picks the same broken track again, and the run fails again.
- The result is that no further video is ever produced until someone intervenes by hand.

This contradicts the documented T-02-22 guarantee ("music never blocks publishing") and the core value (one video every day without human involvement).

**Fix:** Treat music as best effort end to end, and make picks skip unusable files:
```ts
// library.ts pick(): only offer tracks whose file exists
const usable = [];
for (const t of candidates) {
  const filePath = resolveTrackFile(musicDir, t.file);
  if (await access(filePath).then(() => true, () => false)) usable.push({ ...t, filePath });
}
if (usable.length === 0) return null;
return usable[seededIndex(input.seed, usable.length)]!;

// run.ts: never let music selection or the bed mix block publishing
let track: MusicTrack | null = null;
try { track = await chooseTrack(deps, jobId, rendered.videoPath); }
catch (e) { log.warn({ stage: 'mix', error: (e as Error).message }, 'music pick failed; voice-only'); await notifier.alert({ level: 'warn', stage: 'mix', jobId, message: 'music pick failed; voice-only' }); }
// and inside the mix stage: on a mixMusic failure with a track, retry once with track=null
```
Separately, consider capping resume attempts per job, for example with an `attempts` column on `jobs`. Then any deterministic stage failure ends as `failed` with an alert instead of being resumed forever.

### CR-02: A writer `LlmOutputError` (for example `max_tokens`) permanently rejects a valid seed topic; one shared `maxTokens` makes this likely

**File:** `apps/pipeline/src/orchestrator/topic-loop.ts:224-229, 361-362`, `packages/core/src/schemas/config/llm.ts:24`, `apps/pipeline/src/adapters/llm/anthropic.ts:66,82-84`, `apps/pipeline/src/db/repo.ts:99-104`
**Issue:**
- `write()` turns any writer `LlmOutputError` into `reason = 'writer_error: …'` and stops the draft. After the loop, `repo.topics.markRejected(topic.id, reason)` marks the seed `rejected` for good.
- `unusedSeeds()` never offers a rejected seed again.
- `comparisonSet()` adds rejected topics to the dedupe set, so a rewording of the lost seed can also be skipped as a duplicate.

The cause of the writer error is a config/budget problem, not a property of the topic:
- All three roles share a single `cfg.maxTokens` (default 8000).
- Adaptive thinking counts against `max_tokens`.
- The writer emits a large structured script: 6-9 beats, each with visual, cast and labels.

The live run lost `life-001` exactly this way. With a finite pool of 100 seeds, every budget or parse hiccup permanently consumes one.
**Fix:**
1. Give each role its own output budget, e.g. `writerMaxTokens` (16000+), `verifierMaxTokens` and `classifierMaxTokens`, and pass the role's budget in `call()`.
2. Do not reject the topic for infrastructure-type failures. Hand it back instead:
```ts
// topic-loop.ts, after the voice loop
if (reason.startsWith('writer_error')) {
  await repo.topics.markNew(topic.id);           // retry the seed on a later run
  rejected.push({ topicId: topic.id, reason });  // still reported in this run's alert
} else {
  await repo.topics.markRejected(topic.id, reason.slice(0, MAX_REASON));
  rejected.push({ topicId: topic.id, reason });
}
```
Optionally, make one retry with a larger budget when `stopReason === 'max_tokens'`.

## Warnings

### WR-01: The loudness master stops after 2 passes, measures before the AAC encode, and never validates the result (cause of -14.7 LUFS)

**File:** `apps/pipeline/src/audio/ffmpeg.ts:245-265`
**Issue:**
- The gain loop breaks unconditionally at `passes >= 2`.
- Each pass applies `volume` and then a brick-wall `alimiter` at `limiterDb` (-2 dBFS). On a voice-only mix that needs about +7 dB (the voice render was -21.1 LUFS), the limiter removes part of every gain increase. So a one-step `gain += miss` correction undershoots again: pass 2 lands short, as in the live run (-14.7).
- `miss` is computed on `master.wav`, but the shipped file is the 192k AAC re-encode (`final`), which shifts integrated loudness and true peak slightly.
- `final` is returned but never compared with `targetLufs ± lufsTolerance`, so an out-of-band master ships silently.

**Fix:** Iterate until convergence with a small cap (e.g. 4 passes), and assert on the encoded file:
```ts
const MAX_PASSES = 4;
if (passes >= MAX_PASSES || !Number.isFinite(miss) || Math.abs(miss) <= mix.lufsTolerance / 2 || gain === 0) break;
gain += miss * 1.1; // slight over-correction compensates limiter loss
...
const final = await measureLoudness(out);
if (Math.abs(mix.targetLufs - final.integratedLufs) > mix.lufsTolerance) { /* warn alert with values */ }
```
Alternatively, use two-pass `loudnorm` (linear mode with measured_* values) followed by the limiter.

### WR-02: The final audio is mono, and the stereo music bed is downmixed

**File:** `apps/pipeline/src/audio/ffmpeg.ts:115, 224-240, 250-262`
**Issue:**
- `timeStretch` forces `-ac 1`, so the narration WAV is mono.
- The silent-voice path uses `anullsrc=…:cl=mono`.
- In the mix graph, `[v]` (mono) is the first `amix` input and nothing forces a layout, so the format negotiation settles on mono. The stereo bed is folded down.
- Neither the master pass nor the mux sets `-ac 2`, so the shipped AAC is mono (confirmed in the live run).

**Fix:** Force stereo before mixing and at the encode:
```ts
const voice = `[0:a]aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${fmt(D)},atrim=0:${fmt(D)}`;
// music chain: `[1:a]aresample=48000,aformat=channel_layouts=stereo,atrim=...`
// master + mux: add '-ac', '2'
```

### WR-03: The hook text is drawn twice on the first frames (title card and caption page)

**File:** `apps/pipeline/src/stages/props.ts:19`, `apps/video/src/TitleCard.tsx:9-13` (via `Eli5Short.tsx:18-19`), `apps/video/src/captions/CaptionPage.tsx:33-35`
**Issue:**
- `buildRenderProps` sets `hook = script.beats[0].narration`, the exact words spoken first.
- `TitleCard` shows `hook` from 0 to 2000 ms.
- `CaptionPage` shows the first caption page from its `startMs`, which is about 0 ms.
- Both render at once, so the same sentence appears twice for about 2 s.

The hook beat may be up to 14 words or two sentences. At 96 px inside a 50%-height box, it can also overflow.
**Fix:** Pick one of these:
- Suppress caption pages that start before `TITLE_CARD_MS` while the card is visible.
- Use `topic.question` (short) for the card and hide captions for the card's duration.
- Drop the TitleCard now that sentence captions carry the hook.

If the card stays, clamp its text, for example with `fitText` from `@remotion/layout-utils`.

### WR-04: fal HTTP 422 is classified as `content_policy`, so validation or config errors reject (burn) topics

**File:** `apps/pipeline/src/adapters/tts/fal.ts:95`, `apps/pipeline/src/orchestrator/topic-loop.ts:335-340`
**Issue:**
- Every 422 from fal maps to `TtsError('content_policy')`. fal (FastAPI) also uses 422 for request validation failures, such as an unknown `voice`, an unsupported `output_format` or a schema change on the model.
- In the topic loop, `content_policy` means "the script is the problem": the topic is marked `rejected` and the loop moves on.
- So a config typo or an upstream API change rejects up to `maxTopicsPerRun` seeds on every run, until the pool is drained.

**Fix:** Only classify as `content_policy` when the body identifies a content or moderation error, for example a `content_policy_violation` type in the detail. Treat any other 422 as `'unknown'`, which goes through D-03's `tts_failed` path: the slot is skipped and the topic handed back.

### WR-05: fal requests have no timeout, so a stalled connection hangs the run forever

**File:** `apps/pipeline/src/adapters/tts/fal.ts:127, 145, 192, 205-215`
**Issue:**
- `doFetch` is called without an `AbortSignal`.
- `pollTimeoutMs` is only checked between status calls, so a single hung submit, status, result or body `reader.read()` blocks indefinitely.
- On GitHub Actions this burns minutes until the 6 h job limit and leaves the job `running`.

**Fix:** Pass `signal: AbortSignal.timeout(30_000)` (configurable) on every fetch, and a larger timeout on the download. Map `TimeoutError` to `'transient'` so p-retry retries it.

### WR-06: The cached safety verdict is checked before the deterministic prefilter, so prefilter updates never apply to already-classified topics

**File:** `apps/pipeline/src/stages/safety.ts:17-32`
**Issue:**
- The docblock and T-02-09 say the prefilter "cannot be overridden by the model".
- But a topic once classified `ok` keeps that verdict cached on its row, and the cache is returned before `prefilterTopic` runs.
- Topics handed back with `markNew` (dry run, kill switch, `tts_failed`) and `--topic` re-runs keep their cached `ok`. Adding a word to `PREFILTER` therefore has no effect on them.

**Fix:** Run `prefilterTopic` first, and only then consult the cache:
```ts
const hit = prefilterTopic(topic.question);
if (hit) { ...; return unsafe; }
const cached = await repo.topics.getSafety(topic.id);
```

### WR-07: `audio.mix.truePeakDb` is never enforced or checked

**File:** `packages/core/src/schemas/config/audio.ts:24`, `apps/pipeline/src/audio/ffmpeg.ts:243-265`
**Issue:**
- The config declares a true-peak target (-1.5 dBTP, "at most -1.0") that no code reads.
- The limiter runs at `limiterDb` (-2 dBFS). The final true peak is measured after the AAC encode, which can overshoot, but it is only logged.
- A master above -1.0 dBTP would ship without any signal.

**Fix:** After `measureLoudness(out)`, compare `final.truePeakDb` with `mix.truePeakDb`. On a breach, lower the limiter by the overshoot and redo the master, or at least warn-alert. Otherwise, remove the dead config key.

### WR-08: The seed `exclude` list uses canonical ids, so a seed stored under another id can be re-picked in the same run

**File:** `apps/pipeline/src/orchestrator/topic-loop.ts:149-150, 182-186`, `apps/pipeline/src/adapters/topics/seed-file.ts:51-52`
**Issue:**
- `tried.push(cand.id)` records the canonical id returned by `repo.topics.ensure`. For a seed whose question is already stored under a `cli-…` id (the CR-02 scenario), that is the `cli-` id.
- `next()` filters `unused` by `s.id`, the seed id, so the seed is not excluded.
- When the safety check returns `error`, the topic stays `new`, so the same seed is offered again for every remaining candidate. That burns classifier calls up to `maxCandidatesPerRun`, and no other seed gets a chance that run.

**Fix:** Push both ids (`tried.push(seedId, cand.id)`, capturing the id from `topic.c${c}` before `ensure`), or exclude by question text in `next()`.

### WR-09: The Docker smoke real-mode guard misses fake music and topic providers, and has no audio assertions

**File:** `scripts/docker-smoke.sh:155-159, 175-189`
**Issue:**
- The guard only fails on fake `llm`, `tts` and `publisher.youtube`. A real run with `music.provider: fake` (the default when the overlay omits `music:`) would publish a 220/330 Hz test-tone bed and still report `DOCKER REAL OK`. The same applies to `topics.provider: fake`, which always yields "Why is the sky blue?".
- The MP4 check does not assert channel count or integrated loudness, so WR-01 and WR-02 pass the smoke.

**Fix:** Add `"music","topics"` to the fake-provider filter. Extend the probe to check `channels == 2`, then run an `ebur128` pass and assert `|I - (-14)| <= 0.5` and true peak `<= -1.0`.

### WR-10: fal cost accounting under-reports, and a retried submit can double-charge

**File:** `apps/pipeline/src/adapters/tts/fal.ts:144-152, 252-259`
**Issue:**
- When the first generation has unusable timings, `synthesize` generates a second time. `estimatedCostUsd` is still computed once from `text.length`, so the D-04 cost record is half the real spend.
- `submit` (a non-idempotent POST) is retried on network errors and 5xx. If the request reached fal but the response was lost, a second paid generation is queued and its cost is never recorded.

**Fix:** Multiply the estimate by `generations`. Do not retry the submit POST on network errors after the body was sent (retry only on 429/503 with Retry-After), or log the extra submit as a cost event.

## Info

### IN-01: `render.captions` config is now dead

**File:** `apps/video/src/captions/CaptionPage.tsx:33`, `config/default.yaml:56-60`, `packages/core/src/schemas/config/index.ts:39-50`
**Issue:** The switch to `toCaptionPages(captions, { mode: 'sentence' })` hard-codes the sentence-mode defaults (1400 ms, 5 words). `render.captions.windowMs/minWords/maxWords` is still validated and documented ("D-14: 3-5 words") but nothing reads it.
**Fix:** Pass the values through RenderProps, or delete the config block and its comment.

### IN-02: Duplicate `exists` helper

**File:** `apps/pipeline/src/orchestrator/run.ts:47-52`, `apps/pipeline/src/orchestrator/topic-loop.ts:385-390`
**Issue:** The same function is copy-pasted.
**Fix:** Export it once, for example from `checkpoint.ts`.

### IN-03: The length-revision word count mixes video length (with tail) and voiceover target

**File:** `packages/core/src/script/duration.ts:62-64`
**Issue:** `actualSec` includes `render.tailMs` (1.2 s), but `targetSec` is the voiceover target. Every revise request is biased by about 3-4 words toward "tighten".
**Fix:** Use `(durationMs - tail) / 1000` for `actualSec`.

### IN-04: The TTS stage inputSha ignores voice-shaping settings

**File:** `apps/pipeline/src/orchestrator/topic-loop.ts:374-383`
**Issue:** `voiceIdentity` for fal omits `stability`, `similarityBoost`, `seed` and `outputFormat`, and for edge it omits `outputFormat`. Changing them and resuming a job reuses the old take.
**Fix:** Include those fields in the identity object.

### IN-05: The fake music track's `file` does not match its real path

**File:** `apps/pipeline/src/adapters/music/fake.ts:38-42`
**Issue:** `file: 'music/fake-bed.wav'` is reported while the audio is written to `<runsDir>/<jobId>/music-fake-bed.wav`. That is misleading in logs and in the mix inputSha.
**Fix:** Use a descriptive sentinel (e.g. `generated/fake-bed.wav`), or document that `file` is a logical id for the fake source.

### IN-06: Music gain uses whole-file loudness, not the segment actually played

**File:** `apps/pipeline/src/stages/mix.ts:83`, `apps/pipeline/src/music-scan.ts:60-62`
**Issue:** `loudnessLufs` is measured over the full track. The mix uses `[startSec, startSec + D]`. Tracks with quiet intros or loud drops will sit at the wrong level under the voice.
**Fix:** Measure the trimmed segment at mix time (cheap), or store per-segment loudness.

### IN-07: The exhausted alert omits candidates skipped because of safety-classifier errors

**File:** `apps/pipeline/src/orchestrator/topic-loop.ts:182-186`, `apps/pipeline/src/orchestrator/run.ts:155-166`
**Issue:** `safety.status === 'error'` candidates are skipped silently: they are not in `gate.unsafe` or `rejected`. During a classifier outage the alert reads "No topic passed (0 fact-check, 0 lint, … 0 unsafe, 0 duplicate)", which hides the cause.
**Fix:** Track `gate.safetyErrors` and include the count in the alert.

### IN-08: `seeds check --llm` aborts on the first tie-break failure

**File:** `apps/pipeline/src/seeds-check.ts:73-78`
**Issue:** An `LlmOutputError` from `sameQuestion` throws and loses the whole report.
**Fix:** Catch `LlmOutputError` per pair and record `llm: null`, mirroring `stages/dedupe.ts`.

---

_Reviewed: 2026-12-03T11:49:13Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
