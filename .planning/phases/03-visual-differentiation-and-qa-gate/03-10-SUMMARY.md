---
phase: 03-visual-differentiation-and-qa-gate
plan: 10
subsystem: pipeline + video + CI (render benchmark, owner sample)
tags: [benchmark, github-actions, docker, remotion, qa-gate, owner-review, VID-02, VID-03, VID-04, VID-05, VID-06, D-05, D-06]
requires:
  - 03-02 (QA gate, markNew hand-back, qa_parked cap)
  - 03-05 / 03-09 (stock adapters, cutaway stage, fake clip source)
  - 03-04 / 03-06 / 03-07 / 03-08 (3D and 2D scenes, style pools, cover card)
provides:
  - "pnpm eli5 bench --fixture <dir> --out <dir> [--stock fixture|live] [--seed <s>] (apps/pipeline/src/bench.ts)"
  - "apps/video/fixtures/bench: real Chris narration from job j_20261203095426_0ee289, 7 beats, 211 words, 4 diagram types, 1 cutaway"
  - "scripts/docker-smoke.sh section 6: bench in the image with --cpus=2 --memory=7g, asserts qa.passed (--bench-only / --no-bench, BENCH_CPUS / BENCH_MEM)"
  - ".github/workflows/render-benchmark.yml (workflow_dispatch, contents: read, no secrets)"
  - "03-BENCHMARK.md: measured runner numbers replacing the D-06 projections"
affects:
  - Phase 4 (scheduled runs stay on GitHub Actions; no VPS fallback)
  - Gap-closure / follow-up work for the owner review items below
tech-stack:
  added: []
  patterns:
    - "Committed real-run fixture renders the full path (props, bundle, render, cover, mix, QA) with no LLM, TTS, stock or upload call"
    - "Runner benchmark via workflow_dispatch on the same Docker image, gha build cache with load: true"
key-files:
  created:
    - apps/pipeline/src/bench.ts
    - apps/pipeline/test/bench.test.ts
    - apps/video/fixtures/bench/script.json
    - apps/video/fixtures/bench/captions.json
    - apps/video/fixtures/bench/narration.m4a
    - apps/video/fixtures/bench/clip.mp4
    - apps/video/fixtures/bench/topic.json
    - apps/video/fixtures/bench/README.md
    - .github/workflows/render-benchmark.yml
    - .planning/phases/03-visual-differentiation-and-qa-gate/03-BENCHMARK.md
  modified:
    - apps/pipeline/src/cli.ts
    - scripts/docker-smoke.sh
    - .planning/REQUIREMENTS.md
decisions:
  - "Runner render is 3.2 min (0.0943 s/frame) against the 30-min budget: the pipeline stays on free GitHub Actions; the D-05 VPS fallback is not needed"
  - "Owner CONFIRMED: a QA-blocked job hands its topic back with markNew for a later retry"
  - "Owner CONFIRMED: a topic is parked (rejected, qa_parked) after qa.maxQaFailuresPerTopic = 2 qa_failed jobs"
  - "Owner CONFIRMED: a cutaway card covers min(5 s, 60% of its beat), then the beat's own scene plays"
  - "Assumption A6 (gha cache with load: true) held; the cache lines stay in the workflow"
  - "Assumption A1 (live Pexels host allowlist) stays pending until the owner adds stock keys"
metrics:
  duration: ~2 h across 3 sessions (Task 1 build, runner dispatch, owner review)
  completed: 2026-12-09
---

# Phase 3 Plan 10: Render benchmark and owner sample Summary

One command (`pnpm eli5 bench`) renders a committed real-narration fixture through props, render, cover, mix and QA with no paid calls. The same Docker image ran on a real 2-vCPU GitHub Actions runner and rendered the 68.9 s video in 3.2 min with QA 10/10 passing. The owner then approved a full verified sample and confirmed all three pending Phase 3 assumptions.

## Tasks

| Task | Name | Commit | Outcome |
|---|---|---|---|
| 1 | Bench command, real-run fixture, Docker smoke, benchmark workflow | 64aea2b | Bench passes on host and in Docker `--cpus=2` |
| 2 | Owner authorizes push + dispatch | (checkpoint) | **"go"**. Push fast-forward `0a84038..64aea2b`, workflow dispatched |
| 3 | Record runner benchmark, A1 check, verified owner sample | 2ab2c9d | 03-BENCHMARK.md written; A1 pending (keys skipped); sample on ~/Desktop |
| 4 | Owner reviews the sample | (checkpoint) | **"Approved"**, with 8 known follow-ups (below) |

Only `0a84038..64aea2b` was pushed. 2ab2c9d and later commits, including this SUMMARY, are local only.

## Benchmark (D-05 / D-06)

Runner run [48412950281](https://github.com/sulmanpucit/eli5/actions/runs/48412950281): AMD EPYC 9V45, nproc 2, x264 `veryfast`, GL `swangle`, concurrency 2.

| Metric | Runner | Host (M3 Pro) | Docker `--cpus=2` (arm64) |
|---|---|---|---|
| bundleMs | 10,193 | 1,242 | 7,860 |
| renderMs | **194,923 (3.2 min)** | 64,853 | 175,026 |
| s/frame | **0.0943** | 0.0314 | 0.0847 |
| QA | 10/10, coverage 211/211 | 10/10, 211/211 | 10/10, 211/211 |
| Loudness | -14.2 LUFS | -14.1 LUFS | -14.1 LUFS |
| Total bench | 221.5 s | 77.7 s | 205.8 s |

**Verdict: PASS** against the 30-min budget, using about 11% of it. D-06 projected 8-12 min for the per-scene mix. The measured time is about 3x faster, because 3D is only about 30% of frames and the Docker-to-runner factor is about 1.1x, not the assumed 2-2.5x. Full detail is in `03-BENCHMARK.md`.

## Owner review (Task 4, 2026-12-09)

**Verdict: Approved.** The owner reviewed `~/Desktop/TinyBigQuestions-phase3-sample.mp4`, its contact sheet and 3 covers (seeds `bench`/meadowDay, `bravo`/mintLab, `alpha`/lavenderDusk). Before it was shown, the sample was checked frame by frame and for every-word caption coverage (211/211). The frames also confirmed the orchestrator's post-merge caption spacing fix 06fa908: there are visible gaps around stroked and active words.

Assumption decisions:
- (a) markNew hand-back of QA-blocked topics (retry later): **CONFIRMED**
- (b) park cap `qa.maxQaFailuresPerTopic = 2`: **CONFIRMED**
- (c) cutaway length min(5 s, 60% of beat): **CONFIRMED**

No config changes were needed. All three are already the shipped defaults.

## Follow-ups (approved without fixing; deferred, not blockers)

1. Comparison bars are drawn at equal height when the sides have no numeric values. The writer prompt should ask for an amount on every comparison side.
2. The scale-zoom scene shows both the subject label "Two tablespoons" and the value pill "2 tablespoons", which is redundant.
3. The b1 hanging title card shows the full hook while the captions also show the question for about 2 s (the WR-03 window).
4. Pip's antenna tip touches the cutaway card's lower-left edge.
5. The close-up (character moment) camera with the middle caption position can put captions across Pip's mouth and chin (bravo variant, b7).
6. The overhead camera in the space setting shows a lot of plain grey ground.
7. The Phase 2 live mix measured -14.7 LUFS. A similar real run would take the free re-mix retry. This is expected behaviour, but worth watching in Phase 4 logs.
8. Stock keys were skipped, so A1 (live Pexels host allowlist) stays pending. Run `ELI5_STOCK_PROVIDER=real pnpm eli5 stock search --query "ocean waves" --frame window` once the keys are in `.env` and GitHub Secrets (SETUP.md step 3a).

Items 1-6 are candidates for one small visual-polish gap-closure plan. None of them affects QA, upload or accuracy.

## Requirements status (REQUIREMENTS.md updated conservatively)

| ID | Status | Why |
|---|---|---|
| VID-02 | **Complete** | All 4 diagram types (labeled_diagram, process_flow, comparison, scale_zoom) are rendered in the owner-approved sample. Follow-ups 1-2 are polish only. |
| VID-04 | **Complete** | Palette, caption style and position, setting, prop and camera are picked per video from `config/style.yaml`. Three seeds produced three different looks and all passed QA. The owner approved. |
| VID-06 | **Complete** | 03-02 left this Pending until 03-10's live verification and owner confirmation. Both now exist: the gate passed 10/10 on the runner, host and Docker, and the owner confirmed the block/hand-back/park behaviour. |
| VID-03 | Pending | The cutaway card, stage and attribution work, but only on the fake source. 03-05 and 03-09 left real Pexels/Pixabay fetching waiting on keys, and A1 is unverified. |
| VID-05 | Pending | The cover is generated per video and approved. Attaching it (`thumbnails.set` after upload) is only unit-tested. No live upload has set a thumbnail yet, and that needs a verified channel. Mark it complete after the first real upload records `thumbnail='set'` (or `'unsupported'` with the channel verified). |

## Deviations from Plan

1. **[Rule 1 - Bug] Fixture script.** The plan named `script.t3.rev1.json` (220 words), but it fails lint. The fixture uses `script.t3.rev1.lint1.json` (211 words), which is the script that was actually voiced. No narration was changed.
2. **[Rule 3 - Blocking] Fixture extras.** `topic.json` was added, plus one extra cast member, `puddle`, as the labeled-diagram subject. This needed no narration change.
3. **[Rule 2] docker-smoke.sh options.** Added `--bench-only` / `--no-bench` and `BENCH_CPUS` / `BENCH_MEM` so the bench section can run alone or be skipped.
4. **Minor.** On Linux arm64 the bench reports the CPU model as "unknown" (no model name in /proc/cpuinfo). The runner (x64) reports it correctly.
5. **Not modified.** `apps/pipeline/src/adapters/stock/download.ts` and `config/default.yaml` were left as they were, because the A1 live check did not run (keys skipped). `.dockerignore` already allowed `apps/video/fixtures/bench`.

## Threat Flags

None. The workflow references no secrets and runs with `permissions: contents: read`. It uses only actions/* and docker/* actions. The push happened only after the owner said "go".

## Known Stubs

- Stock still uses the fake testsrc2 source (owner chose "skip keys" in 03-05). This is intentional, and it is the reason VID-03 is Pending.

## Self-Check: PASSED

- Files exist: apps/pipeline/src/bench.ts, apps/pipeline/test/bench.test.ts, apps/video/fixtures/bench/script.json, .github/workflows/render-benchmark.yml, 03-BENCHMARK.md.
- Commits exist: 64aea2b, 2ab2c9d.
