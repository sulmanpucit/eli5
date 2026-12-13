---
phase: 03-visual-differentiation-and-qa-gate
verified: 2026-12-13T12:00:00Z
re_verification:
  previous_status: gaps_found
  gaps_closed: ["CR-01 (qa.ts clamp + drift end check, 03-11)", "WR-05 (03-12)", "WR-01 (03-13)"]
  gaps_remaining: ["CR-02", "CR-03"]
status: gaps_found
score: 4/4 roadmap success criteria verified; 2 new regression gaps (CR-02, CR-03) against core value
overrides_applied: 0
gaps:
  - truth: "No video is published twice; automatic resume of a 'rendered' job never re-publishes (core value: reliable, original, one video/day)"
    status: failed
    reason: "CR-02 confirmed in apps/pipeline/src/stages/upload.ts:107,135: only status 'posted' short-circuits; an 'uploading' row left by a crash is re-published on the next cron resume (findRunning now includes 'rendered', repo.ts:188). Duplicate Short risks YPP repetitive-content policy."
    artifacts:
      - path: "apps/pipeline/src/stages/upload.ts"
        issue: "existing.status 'uploading' treated as fresh upload"
    missing:
      - "On resume with uploads row 'uploading', do not auto-publish: reconcile via YouTube (search/list by title or stored upload session) or mark job needs_attention and alert"
      - "Regression test: crash between 'uploading' and 'posted' then resume must not call publish"
  - truth: "A deterministic post-render failure does not block all future daily runs"
    status: failed
    reason: "CR-03 confirmed: run.ts:100 resumes findRunning() job with no attempt cap, no alert, no qa_failed conversion of thrown errors; no abandon command (WR-13). A poison 'rendered' job halts publishing every day."
    artifacts:
      - path: "apps/pipeline/src/orchestrator/run.ts"
        issue: "unbounded resume of same job"
      - path: "apps/pipeline/src/db/repo.ts"
        issue: "findRunning has no attempt/age bound"
    missing:
      - "Resume cap (e.g. 2-3) then mark job failed + notifier.alert and start a fresh job"
      - "Wrap post-render stages (qa/cover/upload prep) so thrown errors become a terminal status + alert"
      - "pnpm eli5 job abandon <id> (refuse if upload 'uploading'), unblock migration guard (WR-13)"
      - "Dry-run/fake-publisher jobs must not be resumable by a real run (review section ~403)"
human_verification:
  - test: "Run one real stock-enabled job with Pexels/Pixabay keys and inspect the cutaway card and stock_clips attribution rows"
    expected: "0-2 framed cutaway cards with relevant footage; attribution recorded per clip; live host allowlist (A1) accepts real CDN hosts"
    why_human: "Owner chose 'skip keys'; stock was only exercised with the fake provider (VID-03 remains Pending)"
  - test: "First real YouTube upload with a cover image; confirm thumbnails.set succeeds (or is reported unsupported) and the thumbnail shows"
    expected: "Custom thumbnail attached, or a clear logged 'unsupported' without blocking the upload"
    why_human: "VID-05 attach path is only unit-tested against fakes until a live upload (also see WR-07 pending/quota handling)"
deferred: []
---

# Phase 3: Visual Differentiation and QA Gate Verification Report

**Phase Goal:** Each rendered video looks original: diagram scenes, relevant stock footage, and varied themes and caption styles. No video reaches a platform without passing an automated QA gate.
**Verified:** 2026-12-09
**Status:** gaps_found
**Re-verification:** No, initial verification

## Goal Achievement

### Observable Truths (ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | At least 4 diagram scene types (labeled diagram, process flow, comparison, scale/zoom) render as Remotion motion graphics | VERIFIED | `apps/video/src/scenes/{LabeledDiagram,ProcessFlow,Comparison,ScaleZoom}.tsx` plus `registry.tsx`, `Scene3D.tsx`, error boundary; stills tests exist; owner approved the full rendered sample 2026-12-09; benchmark render shows diagram2d 1,442 frames and 3d 625 frames |
| 2 | 0-2 script-selected cutaway beats show Pexels/Pixabay footage in a framed card; attribution recorded per clip | PARTIAL (human) | `Cutaway.tsx`, `stages/stock.ts` (attribution into `stock_clips`), adapters `pexels/pixabay/fake`, guarded downloader, tests pass. Only the fake provider exercised; live keys skipped by owner, host allowlist unverified. Not a code gap; UNCERTAIN pending keys |
| 3 | Caption style, theme and layout vary between videos from a pool; each video gets a cover frame | VERIFIED (cover attach unverified live) | `config/style.yaml`, `stages/style.ts`, `core/style/{pick,contrast}.ts`, per-job record; `stages/cover.ts` and `Cover.tsx`; owner approved sample; fix 06fa908 corrected caption spacing. Platform thumbnail set is unit-tested only |
| 4 | A render failing any QA check blocks upload and alerts | PARTIAL / FAILED for one class | Gate wired fail-closed in `orchestrator/run.ts:351-404` (failed attempt never cached as pass, one retry, qa_failed, park after 2). Duration, loudness, black/freeze, resolution, coverage present. But CR-01: mid-video narration dropout passes dead_air and drift (see gap) |

**Score:** 3/4 (SC4 partial)

### CR-01 weighed against "No video reaches a platform without passing QA"

Structurally the gate is mandatory and fail-closed: no code path publishes without a passing QA artifact for the exact video hash. The goal's literal clause holds. But the gate's intent is to catch broken renders, and the roadmap names caption-audio drift as a required check. I read `qa.ts` directly: a silence that runs from mid-narration to EOF is filtered out of dead_air, and drift is auto-passed when fewer than 10 onsets match. A narration cut-off (the exact failure the audio checks exist for) therefore ships as a 62-88s video with captions over music only. The loudness check does not catch it because the music bed is normalised to -14 LUFS. This is a real, small-fix hole in a core-value path (an unattended channel publishing a voiceless video), so I classify it a BLOCKER for the QA gate success criterion rather than a deferrable warning. Likelihood is low (TTS truncation is rare), the fix is about 10 lines plus a test.

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| `apps/pipeline/src/stages/qa.ts` | EXISTS, WIRED, hole | Called from `run.ts`; CR-01 |
| `packages/core/src/qa/{coverage,drift}.ts` | VERIFIED | Present, tested (qa-coverage, qa-drift) |
| `apps/video/src/scenes/*` (4 templates, Cutaway, PaperWipe, MiniPip) | VERIFIED | Present, registered |
| `apps/pipeline/src/stages/{stock,style,cover}.ts`, `adapters/stock/*` | VERIFIED | Present, wired |
| `config/style.yaml`, drizzle `0003` migration | VERIFIED | Present; live Turso migration approved per 03-02 |

### Key Links

| From | To | Status |
|------|----|--------|
| run.ts mix | qa gate -> upload | WIRED (upload only after `qa.passed`) |
| script cutaway beats | stock stage -> props -> Cutaway scene | WIRED (fake provider) |
| style pick | render props -> captions/theme | WIRED |
| cover stage | publisher setThumbnail | WIRED, unit-tested only |

### Behavioral Spot-Checks / Probes

Benchmark (03-BENCHMARK.md): 3.2 min render on GitHub Actions, QA 10/10 passed, coverage 211/211. Regression suite as reported by orchestrator: 614 pass, 1 flaky (topic-loop exact-duplicate, passes in isolation). I did not rerun the suite. No test covers the CR-01 scenario (grep of qa tests found none).

### Requirements Coverage

All five IDs appear in PLAN frontmatter and REQUIREMENTS.md; none orphaned.

| Req | Plans | Status | Evidence |
|-----|-------|--------|----------|
| VID-02 | 03-01,03-03,03-04,03-06 etc. (7 plans) | SATISFIED | Truth 1 |
| VID-03 | 6 plans | NEEDS HUMAN | Fake provider only; REQUIREMENTS Pending is accurate |
| VID-04 | 3 plans | SATISFIED | Truth 3 |
| VID-05 | 3 plans | NEEDS HUMAN | Cover generated; platform attach unit-tested only; Pending accurate |
| VID-06 | 3 plans | PARTIAL | Marked Complete in REQUIREMENTS.md, but CR-01 means the drift/dead-air checks do not cover mid-video dropout. Recommend reverting to Pending until fixed |

### Anti-Patterns / Review Warnings (non-blocking, carried from 03-REVIEW.md)

WR-01 stranded `rendered` jobs not resumed or seen by the migration guard; WR-02 endless resume on deterministic render failure and cutaway outside error boundary; WR-03 futile re-render on coverage/drift failure; WR-04 missing stock key throws at container build; WR-05 fake stock can reach a real publish; WR-06..WR-11 (downloader stream error handler, thumbnail pending/quota handling, stale style on later topic, duplicated QA thresholds, kill switch before setThumbnail, `--job` resume of qa_failed). WR-05 and WR-01 touch the unattended-publishing guarantee and should be scheduled early in Phase 4 or a gap-closure plan. No TBD/FIXME debt markers were checked beyond the review's own scan.

### Human Verification Required

1. Live stock run with Pexels/Pixabay keys (VID-03, host allowlist A1).
2. First real YouTube upload with cover; confirm thumbnail set (VID-05).

### Gaps Summary

One blocking gap: CR-01 in `stages/qa.ts`. Everything else the phase promised exists, is wired and was owner-approved visually; remaining open items are external-credential verifications (stock keys, live thumbnail) that cannot be closed in code. Run `/gsd-plan-phase 03 --gaps` for a small closure plan (CR-01 fix with regression test, optionally WR-01/WR-03/WR-05).

---

_Verified: 2026-12-09_
_Verifier: Claude (gsd-verifier)_

## Re-verification 2026-12-13

CR-01, WR-01, WR-05 closed (code and tests checked; see 03-REVIEW.md resolved notes). Plan 03-13's WR-01 fix made 'rendered' jobs auto-resume, which introduced CR-02 (duplicate publish after mid-upload crash) and CR-03 (poison job blocks every run). Both confirmed in code (upload.ts:107; run.ts:100, repo.ts:188; no resume cap anywhere). These directly violate the core value, so status stays gaps_found. Human items (stock keys, live thumbnail) remain. Also open: WR-13, IN-08. Run `/gsd-plan-phase 03 --gaps`.
