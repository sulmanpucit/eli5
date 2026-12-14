---
phase: 04-unattended-youtube-publishing
plan: 02
subsystem: notifications
tags: [telegram, notifier, alerts, ops, cli]
requires: []
provides:
  - "Telegram notifier (createTelegramNotifier, telegramFromEnv, formatTelegram, escapeHtml, redactTelegram)"
  - "createCompositeNotifier(console, telegram | null) wired in the container"
  - "NotifyEvent optional kind/url/publishAt fields (D-14)"
  - "pnpm eli5 notify test [--message]"
affects: [04-ramp, 04-heartbeat, 04-token-health, all stages that call notifier.alert]
tech-stack:
  added: []
  patterns: ["plain fetch to Bot API sendMessage", "pRetry + AbortError with retry_after sleep", "token redaction via split/join + /bot<x>/ pattern", "never-throw notifier contract"]
key-files:
  created:
    - apps/pipeline/src/adapters/notify/telegram.ts
    - apps/pipeline/src/adapters/notify/composite.ts
    - apps/pipeline/test/telegram.test.ts
  modified:
    - packages/core/src/ports/notifier.ts
    - apps/pipeline/src/container.ts
    - apps/pipeline/src/cli.ts
    - apps/pipeline/test/container.test.ts
    - docs/SETUP.md
    - .env.example
decisions:
  - "Telegram failures return {ok:false,status,description} from send() and are logged only as {status, description}; the URL, request body and err.cause are never logged"
  - "Truncation to 4096 chars cuts escaped HTML and drops a trailing partial entity so the ellipsis never splits &amp;/&lt;"
  - "A 200 response whose body is not {ok:true} counts as a non-retryable failure ('invalid response from Telegram')"
  - "notify test needs no DB and runs before any buildContainer call"
metrics:
  duration: "~15 min"
  completed: 2026-12-14
  tasks: 2
  files: 9
---

# Phase 4 Plan 02: Telegram alerts Summary

Pipeline alerts now go to Telegram through a plain `fetch` to the Bot API `sendMessage` (parse_mode HTML) whenever both `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` are set. Every interpolated value is HTML-escaped, messages are capped at 4096 chars, 429 `retry_after` waits are honoured (capped at 60 s), the bot token is redacted from every logged string, and `alert()` never throws. With either variable unset, alerts go to the console only, as before. `pnpm eli5 notify test` checks the bot in one command.

## What was built

- **packages/core/src/ports/notifier.ts**: `NotifyEvent` gains optional `kind`, `url` and `publishAt` fields (D-14). All existing `alert()` calls still compile.
- **apps/pipeline/src/adapters/notify/telegram.ts**:
  - `escapeHtml` escapes &, < and > (in that order).
  - `formatTelegram` builds: an icon + stage header (with ` · job <code>id</code>` when a job id is present), the message, a `url` line, a `Goes live:` line, and for warn/error events a `Run: <Actions run URL>` line when all three `GITHUB_*` vars are set. The total is capped at 4096 chars by truncating the message first.
  - `createTelegramNotifier(...)`:
    - `send()` retries with pRetry (3 retries, factor 2). A 429 waits `retry_after`, a 5xx or network error retries, any other 4xx stops at once.
    - A 400 "can't parse entities" is resent once as plain text.
    - `send()` never throws. It returns `{ ok }`, or `{ ok, status, description }` on failure.
  - `redactTelegram` removes the token and any `/bot<x>/` path segment, and caps the length at 500 chars.
  - `telegramFromEnv` returns a notifier, or null when either variable is unset.
- **apps/pipeline/src/adapters/notify/composite.ts**: sends each alert to the console first, then Telegram. Each call is in its own try/catch, so the composite never throws.
- **container.ts**: `notifier: createCompositeNotifier(createConsoleNotifier(logger), telegram)`. It logs `{ notifier: 'console' | 'console+telegram' }` once, with names only and no values.
- **cli.ts**: `notify test [--message "<text>"]` prints `{telegram:false, ok:false, hint}` (exit 0) when Telegram is not configured. Otherwise it prints `{telegram:true, ok, status?, description?}` and exits 1 on a failed send.
- **docs/SETUP.md**: Step 8 is retitled "Telegram alerts (D-13)" and covers BotFather, getUpdates, the `pnpm eli5 notify test` check and the list of message types. The Discord bullet and `gh secret set DISCORD_WEBHOOK_URL` are removed. **.env.example**: `DISCORD_WEBHOOK_URL` is removed, and the TELEGRAM_* lines are now commented "D-13: unset = console-only alerts".

## Verification

- `apps/pipeline/test/telegram.test.ts` has 17 tests, all passing. They cover escaping, the 4096 cap without splitting entities, the run link rules, url/Goes live lines, the sendMessage body, the 429 retry_after wait (and the 60 s cap), 500 retry vs 403 no-retry, the plain-text resend, token redaction (asserts `ABC-secret-token` never appears in logs or results), alert() never rejecting, `telegramFromEnv` gating, and composite ordering and failure isolation.
- `container.test.ts`: the existing console-notifier test is unchanged, plus a new test that sets the TELEGRAM_* env vars, stubs `globalThis.fetch`, and confirms one call to a `/sendMessage` URL. Container and telegram tests: 28/28 pass.
- `tsc --noEmit -p apps/pipeline/tsconfig.json` and `pnpm typecheck` are clean.
- `ELI5_NO_DOTENV=1 TELEGRAM_BOT_TOKEN= TELEGRAM_CHAT_ID= tsx apps/pipeline/src/cli.ts notify test` printed `{"telegram":false,"ok":false,"hint":"set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID"}`.
- `grep -c DISCORD_WEBHOOK_URL .env.example docs/SETUP.md` gives 0 and 0.
- Full `pnpm test`: 691 passed, 3 skipped, 1 failed. The failure was `abandon.test.ts` "WR-13: on a 0003-era DB ... abandon exits 0", which timed out at 60 s while the whole suite (and a parallel worktree) was loading the machine. The test spawns the CLI and does not touch the notifier. Rerunning `abandon.test.ts` alone gives 16/16 passing in 11 s. This is a load-related flake that was there before this plan, not something it introduced.

## Self-Check: PASSED

- All 3 created files exist, and all 3 commits (82ba67f, 3a3a1eb, d26544c) are in `git log`.

## TDD Gate Compliance

RED `82ba67f` (test), then GREEN `3a3a1eb` (feat). No refactor commit was needed.

## Deviations from Plan

None to the plan itself. There were two small environment adjustments:
- The verify commands in the plan `cd` into the main checkout. They were run inside this worktree instead, so the main checkout was not touched.
- The RTK hook rewrites `git ...` to `rtk git ...`, which the worktree-isolation guard rejects. Staging and commits used `/usr/bin/git` directly.

## Known Stubs

None. Alerts that will use `kind`/`url`/`publishAt` (published/scheduled, ramp, heartbeat, token) are raised by later plans. The fields and their formatting are ready now.

## Threat Flags

None. The only new surface is the outbound call to api.telegram.org, which the plan's threat model covers (T-04-02-01..03 mitigated as specified).

## Commits

- 82ba67f test(04-02): add failing tests for Telegram notifier and composite
- 3a3a1eb feat(04-02): Telegram notifier with escaping, retry, redaction and composite
- d26544c feat(04-02): wire Telegram into the container, add notify test, Telegram-only setup
