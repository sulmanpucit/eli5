---
phase: 03-visual-differentiation-and-qa-gate
plan: 05
subsystem: pipeline (stock footage search, ranking and download)
tags: [stock, pexels, pixabay, ssrf, cache, VID-03, D-09]
requires:
  - 03-03 (stock cutaway beats / stockQuery lint)
  - 03-02 (repo.stockCache get/put)
provides:
  - StockSource port + StockCandidate / rendition types in @eli5/core
  - StockConfigSchema (stock config section, provider fake|real, ELI5_STOCK_PROVIDER override)
  - Pexels, Pixabay and fake StockSource adapters with 24 h DB cache
  - downloadClip guarded downloader (https, host allowlist per redirect hop, byte caps, timeout, atomic write)
  - rankClips pure ranking (aspect fit, duration, resolution, fps, seeded tie-break)
  - Deps.stock wired in container.ts
  - "`pnpm eli5 stock search --query <q> [--frame phone|window|polaroid]` CLI"
affects:
  - 03-09 (stock stage consumes Deps.stock, rankClips and downloadClip)
  - 03-10 (live Pexels host check, assumption A1, blocked until keys exist)
tech-stack:
  added: []
  patterns:
    - provider adapters mirror fal.ts (injected fetch/sleep/logger, Zod response schema, p-retry, AbortError on 401/403, capped Retry-After)
    - shared adapters/stock/common.ts for error/redaction/retry/cached GET to avoid circular imports
    - CLI report logic in a testable module (src/stock-search.ts), like music-scan.ts
key-files:
  created:
    - packages/core/src/schemas/config/stock.ts
    - apps/pipeline/src/adapters/stock/common.ts
    - apps/pipeline/src/adapters/stock/pexels.ts
    - apps/pipeline/src/adapters/stock/pixabay.ts
    - apps/pipeline/src/adapters/stock/fake.ts
    - apps/pipeline/src/adapters/stock/index.ts
    - apps/pipeline/src/adapters/stock/download.ts
    - apps/pipeline/src/stages/stock-rank.ts
    - apps/pipeline/src/stock-search.ts
    - apps/pipeline/test/stock-adapters.test.ts
  modified:
    - packages/core/src/ports/stock-media.ts
    - packages/core/src/schemas/config/index.ts
    - apps/pipeline/src/container.ts
    - apps/pipeline/src/config.ts
    - apps/pipeline/src/cli.ts
    - apps/pipeline/test/real-config.test.ts
    - config/default.yaml
    - config/real.example.yaml
    - .env.example
    - docs/SETUP.md
decisions:
  - "Owner chose 'skip keys' (2026-12-09): stock stays on the fake provider; no Pexels/Pixabay keys in .env (count check = 0)"
  - "Download redirects are followed manually (max 5 hops); every hop and the final res.url must be https on an allowlisted host"
  - "Fake source file:// renditions are copied only when downloadClip is given localFileRoot (<runsDir>/_stock-fake) and the path is inside it"
  - "Ranking's 720-1440 resolution preference uses the rendition's short side; fps above 30 is penalised, not rejected"
  - "Pixabay per_page = max(20, stock.perPage) (API minimum); Pexels uses stock.perPage (default 15)"
  - "config/real.example.yaml sets stock.provider: real, so a local.yaml copied from it needs both keys or stock.provider: fake"
metrics:
  duration: ~1 session (Task 1) + checkpoint resolution
  completed: 2026-12-09
---

# Phase 3 Plan 5: Stock footage search, ranking and guarded download Summary

The pipeline can now search Pexels (portrait filter, key in header) and then Pixabay (safesearch, key redacted from every error) for a cutaway query. Results are ranked deterministically by aspect fit to the frame, duration, resolution and fps, with no AI judging. A chosen clip is downloaded through an SSRF-guarded downloader. Search responses are cached in the DB for 24 h. A fake source, built on an ffmpeg testsrc2 clip, makes everything work with no keys. At the owner's request, the pipeline stays on that fake source for now.

## Tasks

| Task | Name | Commit |
| ---- | ---- | ------ |
| 1 | Pexels, Pixabay and fake stock sources with ranking, 24 h cache and a guarded download | e60ca55 |
| 2 | Owner creates free Pexels and Pixabay API keys (checkpoint:human-action) | n/a: owner replied "skip keys" |

## Task 2 resolution: skip keys

- Owner reply on 2026-12-09: **"skip keys"**. The pipeline continues with the fake stock source only.
- Count-only check, run without reading or printing any value: `grep -cE "^(PEXELS|PIXABAY)_API_KEY=.+" .env` returned **0**.
- Consequences:
  - `stock.provider` stays `fake` (the default). The stock stage in 03-09 will run against the fake source.
  - Plan 03-10 cannot run its real `stock search` check (`ELI5_STOCK_PROVIDER=real`) until both keys are added. That check confirms assumption A1: Pexels file hosts are `videos.pexels.com`, `player.vimeo.com` and `*.vimeocdn.com`. Until it runs, the allowlist is unverified against a live response.
  - `config/real.example.yaml` sets `stock.provider: real`. A `local.yaml` copied from it fails config with a ConfigError naming `PEXELS_API_KEY` / `PIXABAY_API_KEY` unless both keys are added or `stock.provider` is set back to `fake`.
  - To turn real stock on later, follow SETUP.md step 3a: add both keys to `.env` and GitHub Secrets, then run 03-10's check.

## Verification

- At Task 1: stock-adapters tests passed, the pipeline suite had 282 passed / 3 skipped, typecheck was clean, and the fake `pnpm eli5 stock search --query "ocean waves"` exited 0.
- On main after the merge (as of a5026c4): the full suite had 540 passed / 2 skipped.
- Re-run during this continuation (2026-12-09, main): `pnpm vitest run --project pipeline stock-adapters` gave 29/29 passed. `pnpm eli5 stock search --query "ocean waves"` exited 0 and printed JSON: the fake-testsrc2 candidate, rank 1, frame phone, needSec 5.
  - Note: the Task 1 hand-off reported "38" stock-adapters tests. The file contains 29 `it(...)` cases and has not changed since e60ca55, so 29 is the correct count. The 38 was a miscount, not lost tests.
- Acceptance greps from the plan are met by e60ca55: `res.url` in download.ts, `orientation` portrait in pexels.ts, `safesearch` in pixabay.ts, both key names in .env.example, `PIXABAY_API_KEY` in SETUP.md, and URLSearchParams/encodeURIComponent in both adapters.

## Deviations from Plan

### Auto-fixed / scope additions

1. **[Rule 3 - Blocking] Three files outside `files_modified`**
   - `apps/pipeline/src/adapters/stock/common.ts`: shared StockError, `redactStock`, `normalizeQuery`, retry with Retry-After, and a cached GET. Putting these in one place avoids a circular import between index.ts and the provider adapters.
   - `packages/core/src/schemas/config/stock.ts`: `StockConfigSchema`, re-exported from `schemas/config/index.ts`.
   - `apps/pipeline/src/stock-search.ts`: testable CLI report logic, following the music-scan.ts pattern.
2. **[Rule 2 - Security] Stricter redirect handling.** Redirects are followed manually up to 5 hops. Every hop, plus the final `res.url`, is checked against the https host allowlist.
3. **[Rule 2 - Security] Fake file:// URLs are confined.** They are copied only when `localFileRoot` (`<runsDir>/_stock-fake`) is set and the resolved path is inside it. Otherwise they are rejected.
4. **Ranking detail.** The 720-1440 resolution preference uses the rendition's short side, so portrait and landscape are treated alike.
5. **Ranking detail.** fps above 30 is penalised rather than rejected, so a good 60 fps clip can still win.
6. **Provider detail.** Pixabay `per_page = max(20, stock.perPage)` because of the Pixabay API minimum. Pexels uses `stock.perPage` (default 15).
7. **Config.** `config/real.example.yaml` sets `stock.provider: real`, as the plan specified. This is recorded here because of the skip-keys consequence above.
8. **Logging.** Search logs carry `{provider, query, cache: hit|miss}`. The cache field was added. No keys or URLs are logged.

## TDD Gate Compliance

Task 1 was `tdd="true"`, but tests and implementation landed together in one `feat(03-05)` commit (e60ca55). There is no separate `test(03-05)` RED commit, so the RED gate is not visible in git history. The tests (stock-adapters.test.ts) cover every behaviour bullet in the plan.

## Threat Coverage

| Threat | Mitigation in code |
|--------|--------------------|
| T-03-28 key disclosure | Keys are read from env and checked by name only. The Pexels key goes in the Authorization header. `redactStock` strips the raw key, `key=` values and URLs and caps message length. A unit test asserts the fake key is absent from thrown messages. |
| T-03-29 SSRF via download | https only. Host allowlist (suffix match for `*.vimeocdn.com`) on the request URL, every redirect hop and `res.url`. Look-alike host tests. Content-length and streamed byte caps. `AbortSignal.timeout`. `.tmp` write, then rename; rm on failure. |
| T-03-31 stockQuery injection | `normalizeQuery`, plus URLSearchParams for the query string (on top of the 03-01 lint charset whitelist). |
| T-03-33 rate limits / Pixabay cache rule | 24 h `repo.stockCache` for both providers. p-retry with Retry-After capped at 60 s. 401/403 abort without retry. |

## Known Stubs

- The fake stock source is intentional. It returns one local testsrc2 clip with `pageUrl: https://example.invalid/fake-stock` and stays the active provider until the owner adds keys (skip-keys decision). It is not a defect: real adapters exist and are tested with injected fetch.

## Requirements

VID-03 stays **Pending**. This plan delivers the search, rank and download building blocks. Fetching footage for script-selected cutaway beats, with attribution logged, lands in the stock stage in 03-09.

## Self-Check: PASSED

- Commit e60ca55 exists on main. All key-files listed above exist (created in e60ca55).
- The fake stock search and the stock-adapters tests pass on main (2026-12-09).
