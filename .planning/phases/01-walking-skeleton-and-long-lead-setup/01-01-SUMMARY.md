---
phase: 01-walking-skeleton-and-long-lead-setup
plan: 01
subsystem: foundation
tags: [pnpm, workspace, zod, ports, captions, vitest, e2e]
requires: []
provides:
  - pnpm workspace (packages/core, apps/video, apps/pipeline) with the full Phase 1 dependency set pinned and locked
  - "@eli5/core schemas: Caption, Theme, RenderProps, Script, FactCheck, RunOutcome/RunSummary, AppConfig (+ config/{topics,llm,tts}.ts sub-schemas)"
  - "@eli5/core ports: LlmClient, TtsProvider, TopicSource, Publisher, TokenStore, Notifier, StockMediaSource, MusicSource"
  - toCaptionPages (D-14 3-5 word paging)
  - RED e2e test apps/pipeline/test/e2e-fake.test.ts + ffprobe helper
affects: [01-02, 01-03, 01-04, 01-05, 01-06, 01-07]
tech-stack:
  added: [typescript 6.0.3, tsx 4.23.15, vitest 5.0.5, zod 4.5.4, remotion 4.0.539 (+@remotion/*), react 19.3.1, "@anthropic-ai/sdk 1.3.0", msedge-tts 2.1.1, "@googleapis/youtube 40.0.2", google-auth-library 11.3.2, "@libsql/client 0.18.0", drizzle-orm 0.45.4, drizzle-kit 0.31.11, yaml 2.9.1, pino 10.4.0, pino-pretty 13.0.0, p-retry 8.0.1]
  patterns: [packages export TS source, zod discriminated unions on provider, verdict-in-code, prefault defaults for nested config]
key-files:
  created:
    - package.json
    - pnpm-workspace.yaml
    - pnpm-lock.yaml
    - .nvmrc
    - .gitignore
    - tsconfig.base.json
    - vitest.config.ts
    - packages/core/src/index.ts
    - packages/core/src/captions/pages.ts
    - packages/core/src/schemas/config/index.ts
    - packages/core/src/ports/index.ts
    - packages/core/test/schemas.test.ts
    - packages/core/test/caption-pages.test.ts
    - apps/pipeline/test/helpers/ffprobe.ts
    - apps/pipeline/test/e2e-fake.test.ts
  modified: []
decisions:
  - "msedge-tts install script denied via allowBuilds (msedge-tts: false); it is only `npx only-allow pnpm` and dist ships prebuilt"
  - "RenderProps.audioFile rejects URLs, absolute paths and '..' segments (T-01-03 enforced in schema, not just documented)"
  - "RunSummary.uploads items typed as {platform, status, remoteId, url, privacyReported} to match Plan 03's planned shape"
  - "AppConfig nested defaults use zod 4 .prefault() so sub-schema defaults (msPerWord 400, failFactCheck false) apply from {}"
metrics:
  duration: ~10 min
  completed: 2026-10-29
  tasks: 2
  files: 37
---

# Phase 1 Plan 01: Workspace scaffold, core contracts and RED e2e test Summary

pnpm 12 workspace with every Phase 1 dependency pinned exactly under Node 24, the `@eli5/core` zod schemas and all eight FND-02 port interfaces, a deterministic 1600 ms-window caption pager that guarantees 3-5 words per page, and a failing `pnpm eli5 run` + ffprobe e2e test that defines Plan 02's finish line.

## Tasks

| # | Task | Commit(s) |
|---|------|-----------|
| 1 | Workspace scaffold with full pinned dependency set | 268d05d |
| 2 | Core schemas, ports, caption paging, RED e2e test | 0fb21e3 (test, RED), df99d78 (feat, GREEN) |

## Verification

- `pnpm install --frozen-lockfile` exits 0 under Node 24.11.1 / pnpm 12.16.1; all `remotion`/`@remotion/*` at 4.0.539, all `zod` at 4.5.4 (single resolved zod 4.5.4 in the tree).
- `pnpm vitest run --project core`: 2 files, 28 tests passed.
- `pnpm --filter @eli5/core run typecheck`: clean (covers src and test).
- `pnpm vitest run --project pipeline test/e2e-fake.test.ts`: fails (exit 1) with `ERR_MODULE_NOT_FOUND ... apps/pipeline/src/cli.ts`, the expected RED state for Plan 02.
- Acceptance greps: `"pipeline":` absent from root package.json; `combineTokensWithinMilliseconds` absent from core src; StockMediaSource/MusicSource interfaces present and re-exported.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Project `.gitignore` ignored by the user's global gitignore**
- **Found during:** Task 1 commit
- **Issue:** `~/.gitignore_global` line 3 ignores `.gitignore`, so `git add .gitignore` failed. Without it, a fresh clone would not ignore `.env`, `runs/`, `.data/`.
- **Fix:** `git add -f .gitignore` for that single file only (no `.planning/` content force-added).
- **Commit:** 268d05d

**2. [Rule 3 - Blocking] msedge-tts install script flagged as ignored build**
- **Found during:** Task 1 install
- **Issue:** pnpm 12 reported `Ignored build scripts: msedge-tts@2.1.1`. Its script is only `preinstall: npx only-allow pnpm`; dist is prebuilt.
- **Fix:** Added `msedge-tts: false` to `allowBuilds` (explicit deny, keeps T-01-SC "only esbuild runs scripts"). pnpm also auto-added `minimumReleaseAgeExclude: [google-auth-library@11.3.2]` (release is newer than pnpm 12's minimum release age); kept so the pinned version installs.
- **Commit:** 268d05d

**3. [Rule 2 - Security] audioFile relative-path enforcement**
- **Found during:** Task 2
- **Issue:** T-01-03 requires audioFile to be a relative staticFile name; a plain `z.string()` would not enforce it.
- **Fix:** `StaticFileNameSchema` refines out URLs, absolute paths and `..` segments; covered by a test.
- **Commit:** df99d78

## Known Stubs

- `StockMediaSource` and `MusicSource` are interface-only by design (adapters in Phase 3 VID-03 and Phase 2 AUD-05).
- Config unions in `config/{topics,llm,tts}.ts` contain only the `fake` variant; later plans add real variants to their own file.

## TDD Gate Compliance

RED `test(01-01)` commit 0fb21e3 precedes GREEN `feat(01-01)` commit df99d78. The e2e test stays RED by design until Plan 02.

## Self-Check: PASSED

- Files: packages/core/src/{index.ts,captions/pages.ts,schemas/config/index.ts,ports/index.ts}, apps/pipeline/test/{e2e-fake.test.ts,helpers/ffprobe.ts}, pnpm-lock.yaml exist.
- Commits 268d05d, 0fb21e3, df99d78 present in git log.
