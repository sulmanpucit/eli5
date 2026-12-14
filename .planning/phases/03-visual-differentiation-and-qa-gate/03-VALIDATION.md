---
phase: 03
slug: visual-differentiation-and-qa-gate
status: validated
nyquist_compliant: true
wave_0_complete: true
created: 2026-12-14
---

# Phase 03 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Reconstructed retroactively (State B) from 18 PLAN/SUMMARY pairs on 2026-12-14.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest 5.0.x (projects: `core`, `pipeline`, `video`) |
| **Config file** | `vitest.config.ts` (pipeline `testTimeout: 30000`) |
| **Quick run command** | `pnpm vitest run --project <core\|pipeline\|video> <file-filter>` |
| **Full suite command** | `pnpm test && pnpm typecheck` |
| **Estimated runtime** | ~740 s full suite (render tests dominate); 2–15 s per targeted file |

Node 24 via `source ~/.nvm/nvm.sh && nvm use 24`.

---

## Sampling Rate

- **After every task commit:** targeted `pnpm vitest run <test file>` + `pnpm typecheck`
- **After every plan wave:** `pnpm test && pnpm typecheck`
- **Before `/gsd-verify-work`:** full suite green, `pnpm eli5 run --dry-run` exits 0
- **Max feedback latency:** ~15 s targeted, ~13 min full

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Test Type | Automated Command / Test File | Status |
|---------|------|------|-------------|-----------|-------------------------------|--------|
| 03-01-01 | 01 | 1 | VID-02, VID-03 | unit | `packages/core/test/{schemas,lint,numbers,variation}.test.ts` | ✅ green |
| 03-01-02 | 01 | 1 | VID-02, VID-03 | unit | `apps/pipeline/test/{anthropic,prompts,topic-loop}.test.ts` | ✅ green |
| 03-02-01 | 02 | 1 | VID-06 | unit | `packages/core/test/{qa-coverage,qa-drift,caption-pages}.test.ts` | ✅ green |
| 03-02-02 | 02 | 1 | VID-06 | integration | `apps/pipeline/test/qa-detect.test.ts` | ✅ green |
| 03-02-03 | 02 | 1 | VID-06 | integration | `apps/pipeline/test/db.test.ts` | ✅ green |
| 03-02-04 | 02 | 1 | VID-06 | integration | `apps/pipeline/test/{qa-stage,e2e-fake}.test.ts` | ✅ green |
| 03-03-02 | 03 | 2 | VID-02 | unit | `packages/core/test/{beats,render-props}.test.ts`, `apps/pipeline/test/{props,render}.test.ts` | ✅ green |
| 03-03-03 | 03 | 2 | VID-02 | e2e | `apps/pipeline/test/e2e-fake.test.ts`; `pnpm eli5 run --dry-run` | ✅ green |
| 03-04-01 | 04 | 3 | VID-02 | render | `apps/pipeline/test/render-3d.test.ts` | ✅ green |
| 03-04-02 | 04 | 3 | VID-02 | render | `apps/pipeline/test/render-3d.test.ts` (non-flat still), `e2e-fake.test.ts` | ✅ green |
| 03-05-01 | 05 | 3 | VID-03 | integration (HTTP mocked) | `apps/pipeline/test/stock-adapters.test.ts` | ✅ green |
| 03-06-01 | 06 | 4 | VID-02 | unit | `apps/video/test/layout.test.ts` | ✅ green |
| 03-06-02 | 06 | 4 | VID-02 | render | `apps/pipeline/test/render-3d.test.ts` (stills of every scene type) | ✅ green |
| 03-07-01 | 07 | 4 | VID-04 | unit | `packages/core/test/{contrast,style-pick}.test.ts`, `apps/pipeline/test/{style-stage,real-config}.test.ts` | ✅ green |
| 03-07-02 | 07 | 4 | VID-04 | render | `apps/pipeline/test/palette-black.test.ts`, `apps/video/test/style-render.test.ts` | ✅ green |
| 03-08-01 | 08 | 4 | VID-05 | render | `apps/pipeline/test/cover.test.ts` | ✅ green |
| 03-08-02 | 08 | 4 | VID-05 | integration (API mocked) | `apps/pipeline/test/youtube.test.ts` | ✅ green |
| 03-09-01 | 09 | 5 | VID-03 | integration | `apps/pipeline/test/stock-stage.test.ts` | ✅ green |
| 03-09-02 | 09 | 5 | VID-03 | unit/render | `packages/core/test/metadata.test.ts`, `apps/video/test/cutaway.test.ts` | ✅ green |
| 03-10-01 | 10 | 6 | VID-02..06 | integration | `apps/pipeline/test/bench.test.ts`; `bash -n scripts/docker-smoke.sh` | ✅ green |
| 03-11-01 | 11 | 1 | VID-06 | regression | `apps/pipeline/test/qa-stage.test.ts`, `packages/core/test/qa-drift.test.ts` (CR-01) | ✅ green |
| 03-12-01 | 12 | 2 | VID-06 | integration | `apps/pipeline/test/{stock-adapters,stock-stage}.test.ts` (provider off) | ✅ green |
| 03-12-02 | 12 | 2 | VID-06 | integration | `apps/pipeline/test/{publish-gate,container}.test.ts` (fail-closed) | ✅ green |
| 03-12-03 | 12 | 2 | VID-06 | static | `grep` checks on `scripts/docker-smoke.sh` / `cli.ts` + full suite | ✅ green |
| 03-13-01 | 13 | 3 | VID-06 | integration | `apps/pipeline/test/{db,checkpoint}.test.ts` (WR-01) | ✅ green |
| 03-14-01 | 14 | 1 | VID-06 | integration | `apps/pipeline/test/db.test.ts` (migration 0004) | ✅ green |
| 03-14-02 | 14 | 1 | VID-06 | typecheck | `pnpm typecheck` (needs_attention exit code) | ✅ green |
| 03-15-01 | 15 | 2 | VID-06 | integration | `apps/pipeline/test/upload-resume.test.ts` (CR-02) | ✅ green |
| 03-16-01 | 16 | 3 | VID-06 | integration | `apps/pipeline/test/resume-guard.test.ts` (CR-03, WR-02, WR-12) | ✅ green |
| 03-16-02 | 16 | 3 | VID-06 | integration | `apps/pipeline/test/{resume-guard,e2e-fake}.test.ts` (IN-08) | ✅ green |
| 03-17-01 | 17 | 2 | VID-06 | integration | `apps/pipeline/test/abandon.test.ts` | ⚠️ flaky (full suite only) |
| 03-17-02 | 17 | 2 | VID-06 | e2e (CLI subprocess) | `apps/pipeline/test/abandon.test.ts` | ⚠️ flaky (full suite only) |
| 03-18-01 | 18 | 4 | VID-06 | live read-only | `pnpm eli5 db status` | ✅ done (live, owner-gated) |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

### Flaky under full-suite load

On 2026-12-14, two full runs (673/677 and 674/677 passing) each hit one timeout. Both tests pass when run alone:

- `apps/pipeline/test/duration-loop.test.ts` › "slowTakes 99" (Phase 2 test, 30 s timeout; 4 s alone)
- `apps/pipeline/test/abandon.test.ts` › "WR-13 … abandon exits 0 and db status reports safeToMigrate" (60 s timeout; 6 s alone)

Cause: CPU contention from the parallel Remotion render tests. This is not a behavior gap. Possible follow-up: run the render tests in their own serial project, or raise the timeouts on subprocess tests.

---

## Wave 0 Requirements

Existing infrastructure covers all phase requirements.

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Live stock fetch → cutaway card → author credit | VID-03 | Needs real Pexels/Pixabay keys and network; CI uses the fake provider | 03-HUMAN-UAT item 1: real run with keys, check cutaway in MP4 and credit in description |
| Cover applied as YouTube thumbnail | VID-05 | Needs live OAuth upload; `thumbnails.set` is only mocked in tests | 03-HUMAN-UAT item 2: first real upload, confirm custom thumbnail on channel |
| Owner reviews full rendered sample | VID-02, VID-04 | Visual quality judgment | 03-10 Task 4 (done; sample on Desktop) |
| npm package approval, API key creation, Turso migrations 0003/0004 | — | Owner-gated setup checkpoints | 03-02 T5, 03-03 T1, 03-05 T2, 03-18 T2 (done) |
| GitHub runner render benchmark | VID-02..06 | Needs push + workflow dispatch | 03-10 Task 2/3; see 03-BENCHMARK.md |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references (none missing)
- [x] No watch-mode flags
- [x] Feedback latency < 15 s targeted
- [x] `nyquist_compliant: true` set in frontmatter

**Approval:** approved 2026-12-14

---

## Validation Audit 2026-12-14

| Metric | Count |
|--------|-------|
| Gaps found | 0 |
| Resolved | 0 |
| Escalated | 0 |
| Flaky (load-only) | 2 |
