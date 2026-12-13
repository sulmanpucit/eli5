---
phase: 03-visual-differentiation-and-qa-gate
plan: 12
subsystem: pipeline-orchestrator, stock, config
tags: [gap-closure, WR-05, publish-safety, stock, config]
requires: ["03-11"]
provides:
  - "assertNoFakeContentForPublish / fakeContentProviders (switches.ts)"
  - "stock.provider: off"
  - "pipeline.allowFakeContent (ELI5_ALLOW_FAKE_CONTENT)"
affects: [runPipeline, cli startup log, docker-smoke real mode, config/local.yaml (owner)]
tech-stack:
  added: []
  patterns: ["fail-closed config guard before job creation"]
key-files:
  created: []
  modified:
    - packages/core/src/schemas/config/stock.ts
    - packages/core/src/schemas/config/index.ts
    - apps/pipeline/src/adapters/stock/index.ts
    - apps/pipeline/src/stages/stock.ts
    - apps/pipeline/src/config.ts
    - apps/pipeline/src/orchestrator/switches.ts
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/src/cli.ts
    - scripts/docker-smoke.sh
    - config/default.yaml
    - .env.example
    - apps/pipeline/test/stock-adapters.test.ts
    - apps/pipeline/test/stock-stage.test.ts
    - apps/pipeline/test/publish-gate.test.ts
decisions:
  - "WR-05: a real publisher on a non-dry run refuses to start while any content provider (topics, llm, tts, music, stock) is fake; only pipeline.allowFakeContent / ELI5_ALLOW_FAKE_CONTENT=1 lifts it (with a warn log)"
  - "stock.provider off is the supported keyless setting: no sources, cutaway beats skipped with reason 'stock.provider off', one info log, no alert (D-10)"
  - "The guard runs in runPipeline before openJob, so a refused run creates no job and claims no topic"
metrics:
  duration: "~20 min"
  completed: 2026-12-13
  tasks: 3
  files: 14
---

# Phase 3 Plan 12: WR-05 fake-content publish guard Summary

A real publish now fails closed. `runPipeline` throws a ConfigError naming the fake providers before any job exists. The only way past it is the explicit `pipeline.allowFakeContent` opt-in. A new `stock.provider: off` lets the owner do keyless real runs without colour-bar cutaways.

## Tasks

| # | Task | Commits |
|---|------|---------|
| 1 | stock.provider off (no sources, no cutaways, no alerts) | 170ccb6 (RED), 07baf8c (GREEN) |
| 2 | Fail-closed guard against fake content on a real publish | f9ab7f7 (RED), ec1b21e (GREEN) |
| 3 | Stock in the startup log and docker-smoke FAKES list, full suite | ec5af4f |

## What changed

- `StockConfigSchema.provider` is now `['real', 'fake', 'off']`. The default is still `fake`, so a fresh clone still works with no keys (FND-01). `createStockSources` returns `[]` for `off`.
- `fetchCutaways` checks for an empty source list first. In that case it returns every cutaway beat as skipped with reason `stock.provider off` and writes one info log. It raises no alert and creates no `stock-tmp` or `public/clips` directory.
- `switches.ts` gains:
  - `fakeContentProviders(config)`, which returns the fake ones among topics, llm, tts, music and stock, in that fixed order.
  - `assertNoFakeContentForPublish(config, env, dryRunFlag, logger)`. It does nothing for a fake publisher or a dry run. With `allowFakeContent` set, it warns with `{ fakeProviders }` and continues. Otherwise it throws a ConfigError whose message contains config paths only.
- `runPipeline` calls the guard as its first statement, before `openJob`.
- `pipeline.allowFakeContent` was added to the schema, with the env override `ELI5_ALLOW_FAKE_CONTENT` (a boolean path).
- The cli.ts `eli5 run starting` log now includes `providers.stock` and `allowFakeContent`. The docker-smoke real-mode FAKES list now includes `stock`.

## Verification

- Task 1: stock-adapters, stock-stage and packages/core: 251/251 pass. Typecheck is clean.
- Task 2: publish-gate, container and real-config: 37/37 pass. Typecheck is clean.
- Task 3: `bash -n scripts/docker-smoke.sh` passes, and the grep acceptance checks print 1.
- Full `pnpm test`: 625 passed, 1 failed, 2 skipped. The one failure was the documented `duration-loop.test.ts > slowTakes 99` 30 s timeout flake. It passes when run alone (6/6). `pnpm typecheck` exits 0.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Documented ELI5_ALLOW_FAKE_CONTENT in .env.example**
- **Found during:** Task 2
- **Issue:** The test `real-config.test.ts > .env.example lists every env var read in apps/pipeline/src` failed once the new env override existed.
- **Fix:** Added `ELI5_ALLOW_FAKE_CONTENT=` with a WR-05 comment under the operating switches.
- **Files modified:** .env.example
- **Commit:** ec1b21e

## User setup (owner action required)

Your `config/local.yaml` (gitignored) sets `publisher.youtube.provider: youtube` and has no `stock` section. It **now refuses to run** (ConfigError: `real publisher with fake content provider(s): stock ...`). Add one of the following:

- `stock: { provider: off }` for no cutaways and no keys needed, or
- `stock: { provider: real }` with `PEXELS_API_KEY` and `PIXABAY_API_KEY` set in the environment.

The same applies to any other content provider still on `fake` in a real run. `config/local.yaml` was not edited, because it is the owner's file.

## Threat Flags

None. The change only narrows the publish surface (T-03-12-01..04 mitigated as planned).

## Known Stubs

None.

## Self-Check: PASSED

- Commits 170ccb6, 07baf8c, f9ab7f7, ec1b21e and ec5af4f exist in git log.
- All modified files exist. `assertNoFakeContentForPublish(` is on run.ts line 116, before `await openJob(` on line 117.
