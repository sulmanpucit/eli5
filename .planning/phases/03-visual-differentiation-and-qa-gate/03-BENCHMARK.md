# Phase 3 Render Benchmark (D-05 / D-06)

**Measured:** 2026-12-09
**Fixture:** `apps/video/fixtures/bench`. This is the real narration from Phase 2 job `j_20261203095426_0ee289` ("Why is the ocean salty?", ElevenLabs Chris): 68.9 s, 7 beats, 211 words, with 1 synthetic cutaway clip.
**Command:** `pnpm eli5 bench --fixture apps/video/fixtures/bench --out <dir>`. No LLM, TTS, stock or upload calls are made.
**Runner run:** [48412950281](https://github.com/sulmanpucit/eli5/actions/runs/48412950281), started by workflow_dispatch with `x264Preset=veryfast` and `concurrency=2`. It finished with **success**.

## Verdict

**PASS. The render takes 3.2 min on a free GitHub Actions runner, against a 30 min budget (about 11% of it).** The whole job took about 7 min, including about 2.75 min of Docker image build. The pipeline stays on free GitHub Actions (D-05), so there is no need for the VPS fallback.

## Measured numbers

| | GitHub Actions runner (Docker) | Host (M3 Pro) | Docker `--cpus=2` on host |
|---|---|---|---|
| CPU | AMD EPYC 9V45 96-Core Processor | Apple M3 Pro | Apple M3 Pro (arm64, 2-CPU quota) |
| nproc / memory | 2 / 7,932 MB | 12 / 18,432 MB | 2 / 15,973 MB |
| Platform | linux/x64 | darwin/arm64 | linux/arm64 |
| GL | swangle | angle | swangle |
| x264 preset | **veryfast** | medium | medium |
| Concurrency | 2 | 2 | 2 |
| Frames | 2,067 | 2,067 | 2,067 |
| Frames by renderer | 3d 625 / diagram2d 1,442 (cutaway overlay 150) | same | same |
| bundleMs | 10,193 | 1,242 | 7,860 |
| renderMs | **194,923 (3.2 min)** | 64,853 | 175,026 |
| s/frame | **0.0943** | 0.0314 | 0.0847 |
| coverMs | 1,793 | 1,729 | 1,249 |
| mixMs | 8,354 (fake-bed) | 5,743 (yt-al-005) | 14,159 (fake-bed) |
| Loudness / true peak | -14.2 LUFS / -2.1 dBTP | -14.1 LUFS / -1.7 dBTP | -14.1 LUFS / -2.6 dBTP |
| QA | **passed, 10/10 checks; coverage 211/211 visible, 211 matched** | passed 10/10, 211/211 | passed 10/10, 211/211 |
| Total (bench) | 221.5 s | 77.7 s | 205.8 s |

The runner shows the same QA detail as the other two machines. Drift was median 37 ms and p90 83 ms. There was no black, no freeze and no dead air. The output was 1080x1920 h264 30 fps with AAC 2 ch at 48 kHz.

Note: the runner used x264 `veryfast` and the local runs used `medium`. Encoding is a small part of render time here: the Docker arm64 run with `medium` measured 0.0847 s/frame against the runner's 0.0943 with `veryfast`. So frame rendering (swangle software GL on 2 vCPU) dominates. Leaving the preset at `medium` on the runner would add an estimated 10-20%, and it would still finish well under 5 min.

## Against the D-06 projections

| | D-06 projection | Measured on runner |
|---|---|---|
| Lite 3D only (0.167 s/frame on Docker 2 CPU, x2-2.5) | about 13-17 min | n/a |
| Hybrid 2D (0.070 s/frame, x2-2.5) | about 5.5-7 min | n/a |
| Per-scene mix (D-05 estimate) | **about 8-12 min** | **3.2 min (0.094 s/frame)** |
| Docker-2-CPU-to-runner factor | 2-2.5x assumed | **about 1.1x** (0.0847 to 0.0943 s/frame) |

The real per-scene mix is about 3x faster than projected, for two reasons. The lite-3D beats are about 30% of frames (625 / 2,067). And the runner's EPYC cores come close to the M3 Pro under the same 2-CPU limit, instead of being 2-2.5x slower.

**Headroom:** at 0.094 s/frame, an 88 s video (2,640 frames) would take about 4.1 min, and an all-3D video would take an estimated 8-10 min. Both are inside the 30 min budget. At 2 videos/day, one ~7 min job each, usage is about 420 of the 2,000 free private-repo minutes per month.

## Workflow notes

- Assumption A6 (gha build cache with `load: true`) held: the first run built and loaded the image without error, so the cache lines stay.
- The artifact `render-benchmark` holds bench.json, bench.md, video.mp4 and cover.jpg, kept for 14 days. The workflow references no secrets and uses `permissions: contents: read`.
- Re-run: `gh workflow run render-benchmark.yml -f x264Preset=veryfast -f concurrency=2`

## Stock host allowlist (assumption A1)

**A1 pending until keys added.** In 03-05 the owner chose "skip keys", so stock stays on the fake provider and the live `ELI5_STOCK_PROVIDER=real pnpm eli5 stock search --query "ocean waves" --frame window` check has not run. The allowlist (`videos.pexels.com`, `player.vimeo.com`, `*.vimeocdn.com`) is unchanged and not yet verified against a live response. Run the check once both keys are in `.env` (SETUP.md step 3a).

## Owner sample

The sample was rendered with `pnpm eli5 bench --fixture apps/video/fixtures/bench --out runs/bench-sample --stock fixture` on the host: render 71.2 s, 0.0344 s/frame, QA passed, coverage 211/211. Covers were rendered for the style seeds `bench` (meadowDay), `bravo` (mintLab) and `alpha` (lavenderDusk); all three runs passed QA.
