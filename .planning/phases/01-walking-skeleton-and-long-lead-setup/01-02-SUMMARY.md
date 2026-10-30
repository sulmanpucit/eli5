---
phase: 01-walking-skeleton-and-long-lead-setup
plan: 02
subsystem: walking-skeleton
tags: [remotion, render, captions, config, adapters, cli, e2e]
requires: ["01-01"]
provides:
  - "Eli5Short Remotion composition (1080x1920@30, gradient, 2s question title card, 3-5 word highlight captions, local Inter fonts)"
  - "renderVideo({jobDir, props, logger}) -> {videoPath, bundleMs, renderMs} with per-job publicDir"
  - "loadConfig({root, env}) + ConfigError + ENV_OVERRIDES + deepMerge; config/default.yaml (all fakes)"
  - "createLogger (pino to stderr, redaction)"
  - "AdapterDeps {config, logger, env}; createTopicSource/createLlmClient/createTtsProvider factories"
  - "buildContainer -> Deps {config, logger, env, topics, llm, tts, notifier}"
  - "runPipeline(deps, {topicOverride}) -> RunSummary; `pnpm eli5 run` CLI"
affects: [01-03, 01-04, 01-05, 01-06, 01-07]
tech-stack:
  added: []
  patterns:
    - "per-port factory createX(cfg, deps: AdapterDeps) with exhaustive switch + never default"
    - "stages take Deps and use ports only; container.ts is the only adapter importer"
    - "webpack resolve.extensionAlias {'.js': ['.ts','.tsx','.js']} for nodenext-style workspace TS sources"
    - "RunSummary JSON as the last stdout line; logs on stderr"
key-files:
  created:
    - apps/video/src/index.ts
    - apps/video/src/Root.tsx
    - apps/video/src/Eli5Short.tsx
    - apps/video/src/TitleCard.tsx
    - apps/video/src/captions/CaptionPage.tsx
    - apps/video/src/fonts.ts
    - apps/video/remotion.config.ts
    - apps/video/public/fonts/Inter-Black.woff2
    - apps/video/public/fonts/Inter-Bold.woff2
    - apps/video/public/fonts/LICENSE.txt
    - apps/pipeline/src/stages/render.ts
    - apps/pipeline/src/stages/script.ts
    - apps/pipeline/src/stages/factcheck.ts
    - apps/pipeline/src/stages/tts.ts
    - apps/pipeline/src/stages/props.ts
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/src/cli.ts
    - apps/pipeline/src/repo-root.ts
    - apps/pipeline/src/config.ts
    - apps/pipeline/src/logger.ts
    - apps/pipeline/src/container.ts
    - apps/pipeline/src/adapters/deps.ts
    - apps/pipeline/src/adapters/llm/index.ts
    - apps/pipeline/src/adapters/llm/fake.ts
    - apps/pipeline/src/adapters/tts/index.ts
    - apps/pipeline/src/adapters/tts/fake.ts
    - apps/pipeline/src/adapters/tts/wav.ts
    - apps/pipeline/src/adapters/topics/index.ts
    - apps/pipeline/src/adapters/topics/fake.ts
    - apps/pipeline/src/adapters/notify/console.ts
    - config/default.yaml
    - apps/pipeline/test/render.test.ts
    - apps/pipeline/test/container.test.ts
  modified:
    - package.json
    - .planning/phases/01-walking-skeleton-and-long-lead-setup/SKELETON.md
decisions:
  - "Root `eli5` script is `tsx apps/pipeline/src/cli.ts`, not `pnpm --filter @eli5/pipeline exec ...`: the filtered exec collapsed every non-zero exit to 1, breaking exit 2 (exhausted) and 64 (usage)"
  - "Webpack (render bundle and Remotion Studio) maps `.js` specifiers to `.ts` via resolve.extensionAlias, because @eli5/core uses nodenext-style `./x.js` imports"
  - "<root>/.env is loaded into process.env (no overwrite) only when loadConfig uses process.env; tests pass an explicit env and stay hermetic"
  - "Stages and orchestrator import the `Deps` type from container.ts (type-only) plus ports/schemas from @eli5/core; no adapter imports"
  - "Job IDs use UTC: j_<yyyyMMddHHmmss>_<6 hex>"
metrics:
  duration: ~12 min
  completed: 2026-10-30
  tasks: 3
  files: 35
---

# Phase 1 Plan 02: Walking skeleton (composition, render, config, fakes, CLI) Summary

`pnpm eli5 run` on a clone with no keys now runs topic → script → code-computed fact-check gate → blip-WAV narration → props → Remotion render. It writes a 1080x1920 H.264/AAC MP4 with a gradient background, a 2s question title card and 3-5 word Inter captions where the active word is highlighted. Every port is chosen by a zod-validated `provider` through one `createX(cfg, deps)` factory per port.

## Tasks

| # | Task | Commit(s) |
|---|------|-----------|
| 1 | Eli5Short composition, local fonts, renderVideo, render.test.ts | efc0609 |
| 2 | Config, logger, AdapterDeps, fake adapters, container | afcb533 (test, RED), 4d44cc2 (feat, GREEN) |
| 3 | Stages, orchestrator, CLI; e2e GREEN | 242c442 (test, RED), 79e35f9 (feat, GREEN) |

## Measured render timings (host: Apple Silicon macOS, Node 24.11.1)

| Run | Video length | bundleMs | renderMs |
|-----|--------------|----------|----------|
| `pnpm eli5 run` (fake script, 57 words at 400 ms + 1.2 s tail) | 24.0 s | 1114 | 14255 |
| `pnpm eli5 run` (repeat) | 24.0 s | 1001 | 16583 |
| render.test.ts fixture (5 s, no audio), first run incl. cold bundle | 5.0 s | n/a | about 20 s test total |

Bundles were warm (webpack cache) on the measured runs. The cold first bundle took about 10 s. CI numbers (2 vCPU ubuntu-latest) still need to be measured in Phase 4.

## Verification

- `pnpm vitest run`: 5 files, 38 tests passed (core 28; pipeline: render, container x8, e2e-fake).
- `pnpm typecheck`: clean across core, video and pipeline.
- `ELI5_RUNS_DIR=$tmp/runs pnpm eli5 run | tail -1` gives `"outcome":"rendered"`, exit 0. ffprobe: h264 1080x1920 + aac, 24.0 s. Audio mean -21.3 dB, max -12.0 dB (blips present).
- Exit codes through pnpm: unknown subcommand 64, ConfigError (`ELI5_TTS_PROVIDER=nope`) 1, with the message `tts.provider: invalid_union` (no values echoed).
- Visual spot-check of frames at 1 s and 9 s: Inter Black renders (no serif fallback), the title card shows the question in the upper half, the gradient is visible, and the caption pages hold 4 words with the active word in #FFD400 at the lower third.
- `remotion compositions src/index.ts` lists `Eli5Short 30 1080x1920`, so Studio can bundle using remotion.config.ts.
- Acceptance greps: no `combineTokensWithinMilliseconds`, network URLs, google-fonts, `Math.random` or `Date.now` in apps/video/src. container.ts imports factories only. Stages and orchestrator have no adapter imports. default.yaml has no key/secret/token strings.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Webpack could not resolve `.js` specifiers in @eli5/core**
- **Found during:** Task 1 (render.test.ts)
- **Issue:** `Module not found: Can't resolve './schemas/caption.js'`. Core uses nodenext `.js` specifiers for its TS sources. The RESEARCH spike used extensionless imports, so it never hit this.
- **Fix:** `webpackOverride` adding `resolve.extensionAlias {'.js': ['.ts','.tsx','.js']}` in render.ts. Added `apps/video/remotion.config.ts` with the same override so `pnpm studio` works (an extra file not listed in the plan).
- **Commits:** efc0609, 4d44cc2 (typed with `WebpackOverrideFn`)

**2. [Rule 1 - Bug] `pnpm eli5` collapsed CLI exit codes to 1**
- **Found during:** Task 3
- **Issue:** `pnpm --filter @eli5/pipeline exec tsx src/cli.ts` exits 1 for any failure, so the exit 2 (exhausted) and exit 64 (usage) contract was lost.
- **Fix:** Root script changed to `tsx apps/pipeline/src/cli.ts`. The CLI already resolves every path against the repo root via findRepoRoot, so the cwd change has no effect. Updated the CLI-entry row in SKELETON.md.
- **Commit:** 79e35f9

**3. [Rule 1 - Bug] render.ts webpack override typing**
- **Found during:** Task 2 (`pnpm --filter @eli5/pipeline typecheck`)
- **Issue:** `Parameters<typeof bundle>[0]` is `string | BundleOptions`, so the derived override type failed to compile.
- **Fix:** Use the exported `WebpackOverrideFn` type.
- **Commit:** 4d44cc2

## Known Stubs

- All adapters are fakes by design (FND-01). Real LLM, Edge TTS and seed topics arrive in later Phase 1 plans and plug into the existing factories.
- The fake LLM script is generic filler around the question. It is intentionally not content.
- `paths.seedsFile` and `paths.promptsDir` are resolved but unused until the seed-topic and Anthropic plans.

## Threat Flags

None. No new network endpoints, auth paths or trust-boundary schema changes beyond the plan's threat model. T-01-01 through T-01-04 are mitigated as planned (zod unions plus a path-only ConfigError, pino redaction, RenderPropsSchema.parse before render plus local-only assets, and the in-code fact-check gate covered by container.test.ts).

## TDD Gate Compliance

Task 2: RED afcb533 then GREEN 4d44cc2. Task 3: RED 242c442 then GREEN 79e35f9. Plan 01's e2e RED test is now GREEN.

## Self-Check: PASSED

- All key files listed above exist on disk.
- Commits efc0609, afcb533, 4d44cc2, 242c442 and 79e35f9 are present in git log.
