---
phase: 03-visual-differentiation-and-qa-gate
plan: 11
subsystem: pipeline (QA gate)
tags: [qa-gate, gap-closure, CR-01, VID-06, dead-air, drift]
requires:
  - 03-02 (runQa QA gate, classifyQaFailures)
provides:
  - "runQa dead_air: silences clamped to [start, min(end, lastCaptionEnd)]; an EOF-reaching dropout mid-narration is measured, not dropped"
  - "runQa drift: end check |lastCaptionEnd - voiceEnd| <= maxEndMs always decides, even below minOnsets"
  - "CR-01 regression test (voice silent 20 s -> EOF fails dead_air + drift, class block) and end-tail no-false-positive test"
affects:
  - apps/pipeline/src/orchestrator/run.ts QA gate (unchanged wiring; mid-video narration dropout now blocks upload)
tech-stack:
  added: []
  patterns:
    - "Clamp measurement windows to the speech window instead of filtering by EOF"
key-files:
  created: []
  modified:
    - apps/pipeline/src/stages/qa.ts
    - apps/pipeline/test/qa-stage.test.ts
    - .planning/REQUIREMENTS.md
decisions:
  - "CR-01: dead_air clamps silences to the last caption end; drift end check is always evaluated (low-onset branch no longer passes unconditionally)"
  - "Low-onset drift value format is now 'insufficient onsets (N), end M ms'"
metrics:
  duration: ~30 min (dominated by e2e-fake and full-suite runtime)
  completed: 2026-12-13
  tasks: 2
  files: 3
---

# Phase 3 Plan 11: CR-01 QA Gap Closure Summary

Before this fix, narration that cut out mid-video still passed QA. Now dead_air measures every silence up to the last caption end, and the drift end check runs regardless of onset count. A voice track that goes silent at 20 s while captions run to 69 s fails dead_air and drift with class `block`, so run.ts never uploads it.

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 (RED) | CR-01 dropout regression + end-tail tests; existing fixture gated `lt(t,3.5)`; drift value regex | ba4b9fd |
| 1 (GREEN) | Clamp dead_air to speech window; `endOk` always decides drift | 64a1e08 |
| 2 | Full regression run; VID-06 back to Complete in REQUIREMENTS.md | be63c32 |

## RED evidence

On pre-fix qa.ts, `CR-01: narration that cuts out mid-video fails dead_air and drift` failed at `expect(byId.dead_air!.passed).toBe(false)` (received true). The existing synthetic test also failed on the new drift-value regex, because the old value was `'insufficient onsets (3)'`. The end-tail test passed both before and after the fix. Commit order: test (ba4b9fd), then fix (64a1e08).

## Verification

- Plan verify command (qa-stage, qa-detect, qa-drift, qa-coverage, e2e-fake): 5 files, 28/28 passed (e2e-fake shows no false positive)
- `pnpm typecheck`: exit 0
- `pnpm test`: 616 passed, 1 failed, 2 skipped (619). The single failure is described under Deviations.
- Acceptance greps: `Math.min(s.end, lastCaptionEndSec)` present; old EOF filter count 0; no unconditional `passed: true, value: \`insufficient onsets`; `endOk` x3; `CR-01`, `lt(t,20)`, `lt(t,69.1)` in the test
- REQUIREMENTS.md: `[x] **VID-06**` x1, `Pending (CR-01 gap)` x0, VID-03 Pending row count unchanged (1)

## Deviations from Plan

**1. [Rule 3 - Blocking] Full-suite flake was not the documented one**
- **Found during:** Task 2
- **Issue:** `duration-loop.test.ts > slowTakes 99` hit its 30 s timeout during the full parallel run (followed by ENOTEMPTY in cleanup). The plan only names the topic-loop exact-duplicate flake as acceptable.
- **Assessment:** this file mocks `runQa` (`vi.mock('../src/stages/qa.js')` returns a pass), so the qa.ts change cannot reach it. The failure is a load-induced timeout from a full run alongside ffmpeg-heavy QA/e2e tests.
- **Evidence:** re-ran alone with `pnpm vitest run apps/pipeline/test/duration-loop.test.ts`: 6/6 passed.
- **Action:** proceeded with the VID-06 flip; no code change. You may want to raise that test's timeout in a later cleanup.

**2. [Environment] Node version**: the shell defaults to Node 18, where corepack pnpm fails. All commands ran with Node 24.11.1 (`~/.nvm/versions/node/v24.11.1/bin` on PATH, which matches `.nvmrc`).

## Threat Model

T-03-11-01 (clamp), T-03-11-02 (end check always decides) and T-03-11-03 (end-tail passes) are all mitigated and each is covered by a test.

## Known Stubs

None.

## Self-Check: PASSED

- apps/pipeline/src/stages/qa.ts, apps/pipeline/test/qa-stage.test.ts, .planning/REQUIREMENTS.md modified and committed
- Commits ba4b9fd, 64a1e08, be63c32 present in git log
