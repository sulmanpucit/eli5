---
phase: 04-unattended-youtube-publishing
plan: 06
subsystem: ops / CI
tags: [OPS-01, OPS-05, D-07, D-11, D-12, D-16, github-actions, docker]
requires: ["04-05 (slot plan --json, publish --slot auto)", "04-01 (jobs.artifactRunId / artifactName columns)"]
provides:
  - ".github/workflows/publish.yml (4 off-the-hour crons + dispatch, plan job gating the Docker publish job)"
  - "scripts/ci/run-eli5.sh (docker create/cp/start, -e NAME passthrough, --in copy-in)"
  - "scripts/ci/collect-artifact.sh (final video/cover/props out of the container, job_id to GITHUB_OUTPUT)"
  - "config/actions.yaml (committed CI overlay)"
  - "repo.jobs.setArtifact; run.ts records GITHUB_RUN_ID + video-<jobId> once QA passes"
  - "apps/pipeline/test/workflows.test.ts (static checks for every workflow; 04-08/04-09 add describe blocks)"
affects: ["04-08 retry-upload workflow (reuses run-eli5.sh --in, reads artifactRunId)", "04-09 heartbeat/token/backup workflows (add to workflows.test.ts)", "04-10 live setup (secrets, variables)", "04-11 live run"]
tech-stack:
  added: []
  patterns: ["secrets passed by name only (-e NAME)", "cheap plan job gates the expensive job", "step timeout below job timeout + if: always() collection"]
key-files:
  created:
    - .github/workflows/publish.yml
    - scripts/ci/run-eli5.sh
    - scripts/ci/collect-artifact.sh
    - config/actions.yaml
    - apps/pipeline/test/workflows.test.ts
  modified:
    - apps/pipeline/src/db/repo.ts
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/test/real-config.test.ts
    - apps/pipeline/test/resume-guard.test.ts
    - docs/SETUP.md
decisions:
  - "The artifact location is recorded right after QA passes (before metadata), on every run that passes QA including resumes, so it always names the run that will upload the artifact"
  - "--trigger is passed only when github.event.schedule is non-empty (a manual dispatch sends none)"
  - "config/actions.yaml comments avoid the words api_key/secret/token: so the plan's no-secret grep and the new test stay strict; the stock comment is reworded accordingly"
  - "setup-node pinned to @v7 (latest release v7.2.0)"
metrics:
  duration: ~25 min
  completed: 2026-12-14
  tasks: 2
  files: 10
---

# Phase 4 Plan 06: Scheduled publish workflow Summary

Once this is merged to `main`, GitHub Actions publishes on its own. Four times a day (12:17, 15:17, 20:17 and 23:17 UTC) a cheap `plan` job runs `pnpm eli5 slot plan --json`, with no Docker and no Chrome. Only when that returns `run` does the `publish` job build the pipeline image and run `publish --slot auto` inside it. After every publish job, the final MP4, cover and props are kept for 14 days as `video-<jobId>`, and the job row records the Actions run id. The owner controls the kill switch, privacy and auto re-upload through Actions variables, never through a commit.

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 | CI overlay, container wrapper scripts and artifact run id recording | d65bc09 |
| 2 | publish.yml with a gating plan job, static workflow tests, SETUP step 11 | ce5ffe8 |

## What was built

- **config/actions.yaml**: channel "Tiny Big Questions" (taken from config/local.yaml), seed-file topics, anthropic with haiku-5-5 and sonnet-5-5, fal Chris as the only voice (with the fal-failure path explained in comments), library music, `stock: off` until plan 04-10, `render.gl: swangle`, YouTube private with containsSyntheticMedia, YouTube as the only enabled platform, `reconcile.autoReupload: false`. The Dockerfile copies it in through `COPY . .`, since .dockerignore excludes only local.yaml.
- **run-eli5.sh**: validates the container name, collects the `--in host:container` pairs, and passes `-e NAME` for each of 18 fixed names, but only when that name has a value. It then runs `docker create`, `docker cp` for each input, and `docker start -a`, and exits with the container's exit code. The container is not created with `--rm`, so its files can still be collected afterwards. The script never uses an env file or xtrace.
- **collect-artifact.sh**: takes the job id from `.run.jobId` in the summary line, falling back to the newest `j_*` dir, and validates it against `^j_[0-9]{14}_[0-9a-f]{6}$`. It copies the video named by the summary's `videoPath` basename, falling back to `video.r2.mp4` and then `video.mp4`, plus `cover.jpg`, `props.json` and `meta.json`, and writes `job_id` to `$GITHUB_OUTPUT`. If there is no job dir it prints a warning and exits 0.
- **publish.yml**: permissions are `contents: read` and `actions: read`. Concurrency is `pipeline`, with no cancel and `queue: max`. Workflow env sets `ELI5_CONFIG_FILE` plus the three switches from `vars.*`, each with its default. Plan job: 15 min timeout. Publish job: 100 min timeout; its Publish step has an 80 min timeout, so collection and upload still run if the pipeline overruns. The upload-artifact step uses `if: always() && job_id != ''` and keeps files 14 days. Both jobs write their JSON to the step summary. Inputs and event fields reach the scripts only through `env:`.
- **D-16 recording**: `repo.jobs.setArtifact(id, runId, name)`. In `run.ts`, when `GITHUB_RUN_ID` is set (read by destructuring, as in telegram.ts and publish-run.ts), the code calls `setArtifact(jobId, runId, 'video-' + jobId)` right after QA passes.
- **SETUP.md step 11**: the secrets list (FAL_KEY added; Pexels and Pixabay optional) and `ELI5_KILL_SWITCH` moved from secrets to variables, alongside `ELI5_YOUTUBE_PRIVACY` and `ELI5_RECONCILE_AUTO_REUPLOAD`. It also covers the cron table, a manual `gh workflow run publish.yml -f slot=0`, reading the summary, `gh run download -n video-<jobId>`, and the estimate of about 1,500 of 2,000 minutes a month. Step 10 and step 3a were updated to match.

## Verification

- `bash -n` passes on both scripts, and both are executable.
- Ran collect-artifact.sh against a stub `docker` in the scratchpad:
  - With a summary: it picked `video.mp4`, the file the summary names.
  - Without a summary: it fell back to the newest job dir and `video.r2.mp4`.
  - In both cases `job_id` was written to the GITHUB_OUTPUT file.
- `actionlint -ignore 'unexpected key "queue"'` run over all workflows: clean. A shellcheck SC2086 finding on `exit $rc` was fixed.
- Tests:
  - workflows.test.ts: 14/14.
  - real-config + resume-guard: 40/40, including 4 new actions.yaml tests and 2 new artifact-recording tests.
- `pnpm typecheck` passes for all 3 projects.
- Acceptance greps:
  - No `env-file` or `set -x` in the scripts.
  - `grep -ciE "api_key|secret|token:" config/actions.yaml` returns 0.
  - `setArtifact(` is present in run.ts.
  - No cron starts at minute 0.
  - `queue: max`, `group: pipeline`, `retention-days: 14` and `vars.ELI5_KILL_SWITCH` are all present.
  - `gh variable set ELI5_KILL_SWITCH` appears in SETUP.md.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Contradiction in plan] The stock comment wording**
- **Issue:** The plan asked for the comment "flip to real after PEXELS_API_KEY and PIXABAY_API_KEY are Actions secrets". That text itself fails the plan's own acceptance check (`grep -ciE "api_key|secret|token:"` must be 0).
- **Fix:** Reworded it to "flip to real after the Pexels and Pixabay keys are stored in the repo's Actions settings (decided in plan 04-10)". The other comments were reworded the same way.
- **Commit:** d65bc09

**2. [Rule 2 - Correctness] An empty `--trigger` is never passed**
- **Issue:** A `workflow_dispatch` run has no `github.event.schedule`, so the plan's literal command would have passed `--trigger ""`.
- **Fix:** Both run scripts build an args array and add `--trigger` only when there is a value.
- **Commit:** ce5ffe8

**3. [Rule 2 - Hardening] Additional static checks**
- **Change:** workflows.test.ts now also checks that every secret the Publish step receives is in run-eli5.sh's PASS_ENV list, that the plan job's env holds only the four DB/Telegram secrets plus SLOT/TRIGGER, and that no CI script uses `set -x`.

### Environment notes
- The worktree started at 64aea2b and was reset to the required base bc00493, as the startup check instructs. The tree was clean.
- All verification ran inside the worktree, not the main checkout.
- Nothing was pushed. No workflow run was started, and no gh variables or secrets were set.

## Known Stubs

None. `stock: off` is intentional; plan 04-10 decides it.

## Threat Flags

None beyond the plan's threat model:
- T-04-06-01: name-only passthrough, with a test that rejects `--env-file`.
- T-04-06-02: inputs reach scripts only through env, with a test that rejects `${{ inputs.` and `${{ github.event.` in `run:`.
- T-04-06-03: read-only permissions, and checkout uses `persist-credentials: false`.
- T-04-06-04: the switches are set explicitly from vars, with defaults.
- T-04-06-05: `queue: max`, the plan gate, and the step timeout set below the job timeout.

## Self-Check: PASSED
