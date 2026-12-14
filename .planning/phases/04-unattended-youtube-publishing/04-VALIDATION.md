---
phase: 4
slug: unattended-youtube-publishing
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-12-14
---

# Phase 4 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest 5.0.5 (projects: core, pipeline, video) |
| **Config file** | `vitest.config.ts` |
| **Quick run command** | `PATH=$HOME/.nvm/versions/node/v24.11.1/bin:$PATH ./node_modules/.bin/vitest run --project pipeline apps/pipeline/test/<file>.test.ts` |
| **Full suite command** | `PATH=$HOME/.nvm/versions/node/v24.11.1/bin:$PATH ./node_modules/.bin/vitest run` |
| **Workflow lint** | `actionlint -ignore 'unexpected key "queue"' .github/workflows/*.yml` |
| **Typecheck** | `PATH=$HOME/.nvm/versions/node/v24.11.1/bin:$PATH ./node_modules/.bin/tsc --noEmit -p apps/pipeline/tsconfig.json` |
| **Estimated runtime** | quick ~10–30 s per file; full suite >10 min |

Note: the default shell Node is v18 and corepack pnpm is broken on this machine — always prefix PATH with Node 24 from nvm.

---

## Sampling Rate

- **After every task commit:** the quick-run test file(s) touched + pipeline `tsc --noEmit`
- **After every plan wave:** `vitest run --project pipeline` + `vitest run --project core` + actionlint
- **Before `/gsd-verify-work`:** Full suite green + owner live checkpoint done
- **Max feedback latency:** ~60 seconds (quick run + typecheck)

---

## Per-Task Verification Map

To be filled by the planner/executor per task. Requirement → test map from RESEARCH.md:

| Req ID | Behavior | Test Type | Automated Command | File Exists | Status |
|--------|----------|-----------|-------------------|-------------|--------|
| PUB-05 | classify timeout/5xx/no-status → interrupted; 4xx+reason/Reauth → failed | unit | `… apps/pipeline/test/publish-classify.test.ts` | ❌ W0 | ⬜ pending |
| PUB-05 | `posted` DB write failure → interrupted, never failed (WR-14) | unit | `… apps/pipeline/test/upload-resume.test.ts` | ✅ extend | ⬜ pending |
| PUB-05 | reconcile found → posted + published, no insert call | unit | `… apps/pipeline/test/reconcile.test.ts` | ❌ W0 | ⬜ pending |
| PUB-05 | D-04 timing (defer/second miss/re-upload once/needs_attention) | unit (injected clock) | `… reconcile.test.ts` | ❌ W0 | ⬜ pending |
| PUB-05 | check throws → needs_attention, no insert | unit | `… reconcile.test.ts` | ❌ W0 | ⬜ pending |
| PUB-05 | job-id tag first + description marker; survives 500-char cap | unit | `vitest run --project core packages/core/test/metadata.test.ts` | ✅ extend | ⬜ pending |
| PUB-05 | YouTube listRecentUploads; publishAt only for public+future slot; read-back compares sent privacy | unit | `… apps/pipeline/test/youtube.test.ts` | ✅ extend | ⬜ pending |
| PUB-06 | sent AI-disclosure JSON persisted on upload row + logged | unit | `… upload-resume.test.ts` / `youtube.test.ts` | ✅ extend | ⬜ pending |
| PUB-07 | disabled platform skipped + logged; enabled-without-adapter → ConfigError | unit | `… apps/pipeline/test/platforms.test.ts` | ❌ W0 | ⬜ pending |
| OPS-01 | workflows: off-hour crons, shared `pipeline` group, `queue: max`, timeouts, minimal perms, `if: always()` artifact | static + actionlint | `… apps/pipeline/test/workflows.test.ts` | ❌ W0 | ⬜ pending |
| OPS-01 | resolveSlot incl. delayed cron and catch-up | unit | `… apps/pipeline/test/slots.test.ts` | ❌ W0 | ⬜ pending |
| OPS-01 | CR-03: missing job dir → retired, not resumed | unit | `… apps/pipeline/test/resume-guard.test.ts` | ✅ extend | ⬜ pending |
| OPS-02 | evaluateRamp up/down + alert on change | unit | `… apps/pipeline/test/ramp.test.ts` | ❌ W0 | ⬜ pending |
| OPS-03 | Telegram: escaping, 4096 cap, token never logged, 429, fallback, never throws | unit (mock fetch) | `… apps/pipeline/test/telegram.test.ts` | ❌ W0 | ⬜ pending |
| OPS-04 | heartbeat 24 h silence / stale run; 6 h throttle | unit | `… apps/pipeline/test/heartbeat.test.ts` | ❌ W0 | ⬜ pending |
| OPS-05 | `upload retry` from artifact: sha mismatch refused; video_log metadata; check-first | integration (fake publisher, tmp DB) | `… apps/pipeline/test/upload-retry.test.ts` | ❌ W0 | ⬜ pending |
| OPS-06 | video_log row, costs, fact-check counts, `log --json` | unit | `… apps/pipeline/test/video-log.test.ts` | ❌ W0 | ⬜ pending |
| OPS-07 | forced refresh saves rotated token; invalid_grant → alert + exit≠0 | unit | `… apps/pipeline/test/token-health.test.ts` | ❌ W0 | ⬜ pending |
| OPS-08 | dump round-trip equality (quotes, NULL, blobs) | integration | `… apps/pipeline/test/db-dump.test.ts` | ❌ W0 | ⬜ pending |
| WR-02 | run lease refuses second holder; expires | unit | `… apps/pipeline/test/lock.test.ts` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `apps/pipeline/test/publish-classify.test.ts`, `reconcile.test.ts`, `platforms.test.ts` — PUB-05/07
- [ ] `slots.test.ts`, `ramp.test.ts`, `heartbeat.test.ts`, `workflows.test.ts`, `telegram.test.ts` — OPS-01..04
- [ ] `upload-retry.test.ts`, `video-log.test.ts`, `token-health.test.ts`, `db-dump.test.ts`, `lock.test.ts` — OPS-05..08, WR-02
- [ ] Fake publisher gains `findExisting` + configurable throw kinds (`adapters/publish/fake.ts`)
- [ ] Injectable clock (`now: () => Date`) on Deps or the functions under test

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Scheduled private run publishes end to end in Actions | OPS-01 | Needs real repo secrets + YouTube account | Owner sets secrets, `gh workflow run publish.yml`, confirm video + Telegram message |
| Reconcile finds a real private/scheduled upload | PUB-05 | Undocumented playlist visibility delay | `eli5 youtube find --job <id>` after a real upload; then decide `reconcile.autoReupload` |
| Unlisted/private read-back matches sent privacy | PUB-05 | STATE blocker; live API only | Inspect upload row + YouTube Studio after first real upload |
| Telegram/Discord message received with link | OPS-03 | Real bot token | Trigger a run, confirm message on phone |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 60s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
