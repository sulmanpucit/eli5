---
phase: 04-unattended-youtube-publishing
plan: 09
subsystem: ops / observability
tags: [OPS-04, OPS-07, OPS-08, D-15, D-17, D-18, heartbeat, token-health, backup, github-actions]
requires: ["04-01 (pipeline_runs, ops_state)", "04-02 (Telegram notifier)", "04-03 (withClients, sanitizeGoogleError)", "04-05 (plan/publish/catchup run kinds, ramp state)", "04-06 (workflow conventions, workflows.test.ts)"]
provides:
  - "HeartbeatConfigSchema (config key `heartbeat`: silenceHours 24, throttleHours 6, maxRunGapHours 14)"
  - "ops/heartbeat.ts: checkHeartbeat (pure), runHeartbeat (raw libSQL), heartbeatMessage"
  - "ops/dump.ts: dumpDatabase(client), sqlLiteral, writeDump(target, file)"
  - "ops/token-health.ts: runTokenCheck, firstSlotRunUtc"
  - "YoutubePublisher.checkHealth() + withClients forceRefresh/onTokens options; channels.list items carry id"
  - "CLI: heartbeat, db dump --out, token check"
  - ".github/workflows/heartbeat.yml, token-health.yml, backup.yml"
affects: ["04-10 live setup (secrets for the three crons)", "04-11 live run (first real token check / backup)"]
tech-stack:
  added: []
  patterns: ["pure decision with injected clock + raw-libSQL wrapper", "in-process SQL dump with bigint intMode for integer/real fidelity", "shared static checks for small cron workflows"]
key-files:
  created:
    - apps/pipeline/src/ops/heartbeat.ts
    - apps/pipeline/src/ops/dump.ts
    - apps/pipeline/src/ops/token-health.ts
    - .github/workflows/heartbeat.yml
    - .github/workflows/token-health.yml
    - .github/workflows/backup.yml
    - apps/pipeline/test/heartbeat.test.ts
    - apps/pipeline/test/db-dump.test.ts
    - apps/pipeline/test/token-health.test.ts
  modified:
    - packages/core/src/schemas/config/ops.ts
    - packages/core/src/schemas/config/index.ts
    - config/default.yaml
    - apps/pipeline/src/adapters/publish/youtube.ts
    - apps/pipeline/src/cli.ts
    - apps/pipeline/test/workflows.test.ts
    - docs/SETUP.md
decisions:
  - "A DB that has never had a posted upload or a schedule run counts as silent/stale (alerts, throttled), not as healthy"
  - "stale_run is reported even under the kill switch (the plan job still records a run then); only silence is muted by the kill switch"
  - "Ramp level falls back to schedule.ramp.startLevel when ops_state 'ramp' is absent"
  - "The dump opens its own client with intMode 'bigint', so integers and reals stay distinct (a JS number is always written as a REAL with a decimal point)"
  - "Data INSERTs follow each CREATE TABLE; indexes, triggers and views come after all data (sqlite3 .dump order); sqlite_sequence counters are kept if present"
  - "checkHealth runs channels.list through the existing listWithRetry, so a transient 5xx does not page the owner and invalid_grant aborts immediately"
  - "The token alert names the first slot-run time from config (slot 0 minus leadMinutes, 12:00 UTC by default) instead of a hard-coded 12:17"
  - "All three cron workflows also set ELI5_KILL_SWITCH from vars (same as publish.yml) for consistency"
metrics:
  duration: ~25 min
  completed: 2026-12-14
  tasks: 2
  files: 16
---

# Phase 4 Plan 09: Heartbeat, token health and nightly backup Summary

Three small cron workflows now cover the failures that no single run can report. They run without Docker and each has its own concurrency group.

- **Heartbeat** (`47 */6 * * *`): sends a Telegram warning when nothing has been published or scheduled for 24 h while publishing is on, or when no plan/publish/catch-up run has happened for 14 h. It sends at most one warning every 6 h.
- **Token check** (10:23 UTC): forces a YouTube token refresh about 2 h before the first slot run. If that fails, it alerts with the re-auth command.
- **Backup** (03:37 UTC): writes a gzip SQL dump of the whole state DB and keeps it as a private artifact for 30 days. docs/SETUP.md now has the restore steps.

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 | Heartbeat (OPS-04) and nightly backup (OPS-08) | a744890 |
| 2 | Daily YouTube token health check (OPS-07) | 7e9f311 |

## What was built

- **Heartbeat**
  - `checkHeartbeat` is a pure function that returns `{alert, reasons: silence|stale_run, suppressed}`.
  - `runHeartbeat` reads `max(updatedAt)` of posted uploads and `max(startedAt)` of plan/publish/catchup runs, plus ops_state `ramp` and `heartbeat`. All SQL is parameterised.
  - When there is something to report, it sends one alert that covers both reasons.
  - Every time it runs, it writes a `heartbeat` pipeline_runs row with outcome `ok`, `alert:<reasons>` or `suppressed:<reasons>`. It sets `lastAlertAt` only when it actually alerts.
  - If the Phase 4 tables are missing, it sends a "run `pnpm eli5 db migrate`" alert instead of throwing.
- **Dump**
  - `dumpDatabase` reads `sqlite_schema` and writes `PRAGMA foreign_keys=OFF; BEGIN;`, then each table's DDL followed by its rows, then indexes/triggers/views, then `COMMIT;`.
  - It includes `__drizzle_migrations`. Identifiers are double-quote escaped, text has its `'` doubled, blobs are written as `X'hex'`, and NULLs as NULL.
  - `writeDump` gzips the dump and writes it with mode 0600. It prints `{tables, rows, bytes, out}` and never the URL.
- **Token check**
  - `withClients(ctx, fn, { forceRefresh, onTokens })` drops `access_token` and sets `expiry_date: 0`.
  - `checkHealth()` returns `{ok, channelId, refreshed}`. A rotated token is merged and saved through the token store before it resolves.
  - `runTokenCheck` checks the Google client env and `TOKEN_ENC_KEY` before it opens the DB. On any error it sends one `token` alert, containing only the message and the `pnpm eli5 oauth youtube` instruction, and exits 1.
  - It is skipped (exit 0) when the provider is fake.
- **CLI**
  - `heartbeat`: exit 0 when it ran; a DB error exits 1 through main.
  - `db dump --out <file>`: a missing `--out` exits 64.
  - `token check`: the report is the last stdout line.
- **Workflows**
  - Each has `permissions: contents: read`, checkout with `persist-credentials: false`, setup-node 24 and pnpm 12.16.1 with a frozen install.
  - Secrets are passed by name to the single `pnpm eli5` step. The backup job never receives `TOKEN_ENC_KEY`.
- **workflows.test.ts** gains a shared `cronWorkflowChecks` that is applied to all three workflows. It checks:
  - an off-the-hour cron plus dispatch
  - its own group, never `pipeline`
  - read-only permissions
  - no Docker and no `${{` inside `run`
  - exactly the expected secret names on exactly one step
- Each workflow also has its own specific tests:
  - heartbeat: the cron
  - backup: retention 30, error if no files, artifact name
  - token-health: it runs at least 90 min before the first publish cron
- **docs/SETUP.md**: new sections for the Heartbeat (what both alerts mean, plus the accepted Actions-outage limit), the Daily token check, and Backups and restore (`gh run download`, `turso db create --from-dump`, the sqlite3 local restore, and the ciphertext note).

## Verification

- `pnpm typecheck`: clean on all 3 projects.
- Tests:
  - heartbeat (17), db-dump (4, including a CLI spawn), token-health (9) and workflows (46).
  - youtube, publish-classify, oauth-helper and real-config also pass, for 137 in the last combined run.
  - core: 217/217.
- `actionlint -ignore 'unexpected key "queue"'` on all 6 workflows exits 0.
- Manual checks on a scratch DB:
  - `db migrate` then `db dump --out` printed `{"tables":14,"rows":6,...}`.
  - `gunzip -c | sqlite3 restore.db` worked, and `.tables` lists video_log and __drizzle_migrations.
  - `heartbeat` on the empty DB reported silence and stale_run (console-only alert).
  - `token check` with the fake provider printed the skipped report and exited 0.
- All acceptance greps match. `group: pipeline` appears 0 times in heartbeat.yml and backup.yml.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Correctness] Integer/real fidelity in the dump**
- **Issue:** By default, libSQL returns integers and reals as JS numbers. A REAL `2.0` would then be dumped as `2` and could come back as an INTEGER in an untyped column.
- **Fix:** `writeDump` opens its own client with `intMode: 'bigint'`. Integers are written from bigint, and every JS number is written as a REAL with a decimal point. The round-trip test compares the storage type of every value.
- **Commit:** a744890

**2. [Rule 2 - Robustness] The token check retries transient errors**
- **Issue:** The plan called channels.list directly, so a single Google 5xx would have sent a false "token failed" alert.
- **Fix:** The call goes through the adapter's existing `listWithRetry`. That retries only 5xx/408/429 and network errors, aborts on invalid_grant and other 4xx, and sanitizes errors.
- **Commit:** 7e9f311

**3. [Rule 1 - Output contract] The heartbeat report is the last stdout line**
- **Issue:** An extra pino log line from `runHeartbeat` was printed after the JSON report.
- **Fix:** I removed that log line. The CLI prints the report last, as the other commands do.
- **Commit:** a744890

### Design notes
- The slot time in the token alert comes from config (`firstSlotRunUtc`: slot 0 minus leadMinutes, 12:00 UTC by default), not the literal "12:17" from the plan.
- The plan's optional `makePublisher` seam is implemented as `clientFactory` plus `retryMinTimeoutMs`, which is the seam the plan's action text names.

### Environment notes
- The worktree started at 64aea2b and was reset to the required base b1ac5b3, as the startup check instructs. The tree was clean.
- All commands ran inside the worktree. Nothing was pushed. No workflow, Turso, YouTube or Telegram call was made: the tests use tmp DBs, stubbed Google clients and spied notifiers.

## TDD Gate Compliance

Both tasks are `tdd="true"`. Each was committed as one `feat` commit together with its tests, with no separate RED commit. The new tests exercise modules and methods that did not exist at the base (`checkHeartbeat`, `dumpDatabase`, `checkHealth`, `runTokenCheck`), so they would have failed there.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model:
- T-04-09-01: the dump holds only ciphertext, the backup job has no key, the file mode is 0600, and the URL is never printed.
- T-04-09-02: alerts and logs carry the message and ids only, which the token-health test checks against the token, the secret and the key.
- T-04-09-03: silence, a stale schedule and the 6 h throttle are covered. A total Actions outage is an accepted limit.
- T-04-09-04: SQL is parameterised, and identifiers come only from sqlite_schema and are escaped.
- T-04-09-05: each workflow has its own group, no Docker and a timeout of 20 min or less.

## Self-Check: PASSED

- FOUND: apps/pipeline/src/ops/heartbeat.ts, dump.ts, token-health.ts; .github/workflows/heartbeat.yml, token-health.yml, backup.yml; apps/pipeline/test/heartbeat.test.ts, db-dump.test.ts, token-health.test.ts
- FOUND: commits a744890, 7e9f311
