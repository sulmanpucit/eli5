# Render benchmark fixture

Input for `pnpm eli5 bench --fixture apps/video/fixtures/bench --out <dir>` (D-05 / D-06), the Docker
smoke bench section (`scripts/docker-smoke.sh`) and `.github/workflows/render-benchmark.yml`.

The source is Phase 2 live job `j_20261203095426_0ee289` (topic `sci-002`, "Why is the ocean salty?").
It has 7 beats, 211 spoken words, and runs 68.9 s once the render tail is added.

| File | What it is |
|---|---|
| `script.json` | The approved script that was actually voiced (`script.t3.rev1.lint1.json`), with the Phase 3 fields added by hand: an `emoji` for each cast member, one added cast member (`puddle`, the labeled-diagram subject), `visual.diagram` on the four diagram beats (comparison, process_flow, scale_zoom, labeled_diagram; the only value is "2 tablespoons", which b5 says aloud) and one `cutaway` on b2 (`boiling pot water`, window frame). No narration text was changed, and it passes `lintScript` with zero errors (`apps/pipeline/test/bench.test.ts`). |
| `captions.json` | The word timings of the sped-up winning take (`speed.t3.v1.json`: factor 1.06, atempo), one caption per spoken word. |
| `narration.m4a` | The same sped-up take (`narration.t3.v1.wav`), re-encoded to AAC 112 kbps mono (about 1 MB). This is the owner's own ElevenLabs "Chris" output via fal, already approved for publishing. bench decodes it back to WAV. |
| `clip.mp4` | **Synthetic.** ffmpeg `testsrc2`, 720x540, 8 s, no audio. It stands in for the stock cutaway, so there are no licence questions. `--stock live` replaces it with a real Pexels/Pixabay search (needs the stock keys). |
| `topic.json` | Question and category, used for the style pick and the cover. |

Nothing in this folder ever triggers an LLM, TTS or upload call.
