---
phase: 01-walking-skeleton-and-long-lead-setup
plan: 06
subsystem: portability-and-setup
tags: [docker, smoke-test, setup-guide, secrets, config-overlay, legal]
requires: ["01-04", "01-05"]
provides:
  - "Dockerfile: node:24-bookworm-slim, non-root node user, ENTRYPOINT [pnpm, eli5] CMD [run], Chrome Headless Shell baked into /app/node_modules/.remotion"
  - "scripts/docker-smoke.sh [--dry-run] [--fresh], ENV_FILE=... real mode, PLATFORM=linux/amd64 parity build"
  - "ELI5_CONFIG_FILE overlay in loadConfig (replaces config/local.yaml; missing file -> ConfigError) and overlayPath(root, env)"
  - "config/real.example.yaml (anthropic + edge + youtube private, containsSyntheticMedia true)"
  - ".env.example listing every env var read by apps/pipeline/src (names only)"
  - "docs/SETUP.md steps 0-11 (SET-01), docs/legal/terms.md and privacy.md drafts"
affects: [01-07]
tech-stack:
  added: []
  patterns:
    - "Named volumes plus docker cp through a short-lived sleep helper; never bind-mount the project path"
    - "JSON parsing in shell scripts runs node from the image, so the host only needs Docker"
    - "Real-mode guard: outcome must be published (or dry_run_complete), no fake_ remoteId, no fake provider in the startup log"
key-files:
  created:
    - Dockerfile
    - .dockerignore
    - scripts/docker-smoke.sh
    - docs/SETUP.md
    - docs/legal/terms.md
    - docs/legal/privacy.md
    - .env.example
    - config/real.example.yaml
    - apps/pipeline/test/real-config.test.ts
  modified:
    - apps/pipeline/src/config.ts
decisions:
  - "The whole install runs as the non-root node user (/app owned by node), not just the runtime, because pnpm 12 writes node_modules/.pnpm-workspace-state-v1.json as 0600 and a root-owned install made every `pnpm eli5` re-install (and fail) as node"
  - "ensureBrowser runs with cwd /app so Chrome lands in /app/node_modules/.remotion, which is where Remotion looks when `pnpm eli5` runs from the repo root"
  - "ELI5_CONFIG_FILE replaces config/local.yaml (not merged in addition to it); env overrides still apply on top"
  - "docker-smoke.sh gained --fresh (drops runs/data volumes) because the named volumes otherwise make the next run resume an old job"
  - "SETUP.md uses `gh secret set --env-file <(grep -E '^[A-Z0-9_]+=.+' .env)` so only non-empty values become Actions secrets"
metrics:
  duration: ~20 min
  completed: 2026-10-30
  tasks: 2
  files: 10
---

# Phase 1 Plan 06: Docker image, smoke script and setup guide Summary

One Docker image (node:24-bookworm-slim, running as the non-root `node` user) runs the same `pnpm eli5 run` as the host. A repeatable smoke script builds it, runs it on named volumes, copies the MP4 out and checks for 1080x1920 h264 + aac. The script also has a real mode that carries `config/local.yaml` into the container through `ELI5_CONFIG_FILE` and refuses to report success if anything fake was used. `docs/SETUP.md` takes the operator from picking a channel name to a private YouTube upload, starts TikTok (prep only) and Meta (no review), and ends with a private GitHub repo plus Actions secrets.

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 | Docker image, .dockerignore, smoke script, ELI5_CONFIG_FILE overlay | f6d92cd |
| 2 | SETUP.md, .env.example, real.example.yaml, real-config test, legal drafts | 88ea78e |

## Docker measurements (arm64, Docker Desktop 29.0.1, Apple Silicon)

- **Image size:** 1343 MB (`docker image inspect .Size`).
- **Build:** about 2 min cold (apt, pnpm install 16 s, Chrome Headless Shell 93.6 MB download 27 s). 17 s after a source-only change, 1 s fully cached.
- **Fresh fake run** (`--fresh`, 720 frames = 24 s video at 1080x1920): **bundleMs 7175, renderMs 14285** (about 50 fps). A second `--dry-run` run took bundleMs 6819 and renderMs 16147.
- Extrapolating to a 75 s video (2,250 frames): about 45 s of render on this machine. The amd64 parity build (`PLATFORM=linux/amd64`) was not run. It is slow under emulation, and the real number should come from a GitHub runner in Phase 4.

## Verification

- `bash scripts/docker-smoke.sh` printed `DOCKER SMOKE OK outcome=published ... 1080x1920 h264+aac`. `--fresh` and `--dry-run` (outcome `dry_run_complete`) also passed. Host ffprobe on `.smoke/*.mp4` agrees.
- `ENV_FILE=/nonexistent bash scripts/docker-smoke.sh` exits 1 and names ENV_FILE. With ENV_FILE set but no `config/local.yaml`, it exits 1 and names config/local.yaml.
- Real-mode guard, negative test: a temporary fake-only `config/local.yaml` (channel "Guard Test") with an empty env file. The startup log inside the container showed `"channel":"Guard Test"`, which proves the overlay reached the container through the eli5-smoke-config volume. The script then failed with `real mode produced 1 upload(s) with a fake_ remoteId`. The temporary file was deleted afterwards.
- `pnpm vitest run`: 125 passed, 1 skipped (edge-live, opt-in). real-config.test.ts adds 7 tests. `pnpm typecheck` is clean.
- Acceptance greps: `node:24-bookworm-slim` 1, `libasound2t64` 0, `"eli5"` 1, `pipeline"` 0 in the Dockerfile. Bind mounts in the smoke script 0. `ELI5_CONFIG_FILE` 2 and `fake_` 3 in the smoke script. Values in `.env.example` 0. `pnpm pipeline run` / `pnpm run pipeline` in SETUP.md 0. In SETUP.md, "In production" is at line 86 and the first `pnpm eli5 oauth youtube` at line 111. `gh repo create ... --private`, `gh secret set`, the Phase 4 cron note and `eli5-smoke-config` are all present.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Install runs as node, not just the runtime**
- **Found during:** Task 1
- **Issue:** With a root-owned install and `USER node` at the end, `pnpm eli5` hit pnpm 12's verify-deps-before-run check. That check could not read the 0600 `.pnpm-workspace-state-v1.json`, tried to re-install as node and failed on the esbuild postinstall. Separately, the host checkout's 0600 files (pnpm-lock.yaml, pnpm-workspace.yaml) were unreadable for node.
- **Fix:** `chown node:node /app` and `USER node` before the install, with every `COPY --chown=node:node`. apt and the global pnpm install still run as root. The container still never runs as root (T-01-28).
- **Commit:** f6d92cd

**2. [Rule 1 - Bug] Chrome Headless Shell location**
- **Found during:** Task 1
- **Issue:** `pnpm --filter @eli5/pipeline exec` downloads into `apps/pipeline/node_modules/.remotion`. At runtime Remotion looks under `<cwd>/node_modules/.remotion` with cwd `/app`, so the first render tried to download Chrome again (and was denied write access).
- **Fix:** The one-liner requires `@remotion/renderer` from the pipeline package, then `process.chdir('/app')` before `ensureBrowser()`.
- **Commit:** f6d92cd

**3. [Rule 2 - Missing functionality] `--fresh` flag on the smoke script**
- **Found during:** Task 1
- **Issue:** The persistent named volumes made the next smoke run resume a leftover job, which skews timings and hides first-run failures.
- **Fix:** `--fresh` removes eli5-smoke-runs and eli5-smoke-data before the run.
- **Commit:** f6d92cd

**4. Smoke-script implementation details**
- ffprobe runs inside the helper container (the image ships ffmpeg), so the host needs no ffprobe. The MP4 is still copied to `.smoke/<jobId>.mp4`.
- The container's stderr is kept in `.smoke/last-run.stderr.log` (gitignored) for the provider check and for debugging.

## Known Stubs

- `docs/legal/*.md` contain `{{channel.name}}`, `{{date}}` and `{{contact.email}}` tokens on purpose. The operator fills them in during SETUP.md step 6a.
- `config/real.example.yaml` keeps `channel.name: ELI5 Channel (placeholder)` until the operator picks a name (D-01, SETUP step 0/5).

## Left for Plan 07 (operator, human checkpoint)

- `ENV_FILE=.env bash scripts/docker-smoke.sh` real mode against real Anthropic, Edge TTS, Turso and YouTube. Only the negative guard path was exercised here.
- Every account step in SETUP.md (Google In production + OAuth, first private/unlisted uploads and read-back privacyStatus, TikTok app + sandbox, Meta token test, GitHub private repo + `gh secret set`). Nothing was pushed and no secrets were created.
- Optional amd64 parity build (`PLATFORM=linux/amd64 bash scripts/docker-smoke.sh --fresh`).

## Threat Flags

None beyond the plan's threat model. T-01-27 (.dockerignore excludes .env, .env.*, config/local.yaml, .data, runs, .git and .planning; secrets only via --env-file), T-01-28 (non-root node, no privileged flags, named volumes only), T-01-29 (.env.example names only, test-enforced), T-01-30 (In production ordered before the helper), T-01-31 (TikTok audit not submitted, Meta review not required), T-01-37 (private repo, `gh secret set`, `gh secret list` names only) and T-01-38 (overlay via ELI5_CONFIG_FILE plus the fake_ and fake-provider guards, negative-tested) are mitigated.

## Self-Check: PASSED

- All created files listed above exist on disk.
- Commits f6d92cd and 88ea78e are present in git log.
