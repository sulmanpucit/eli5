---
phase: 03-visual-differentiation-and-qa-gate
verified: 2026-12-13T18:00:00Z
re_verification:
  previous_status: gaps_found
  previous_score: "4/4 roadmap SC; 2 regression gaps (CR-02, CR-03)"
  gaps_closed: ["CR-01 (03-11)", "WR-05 (03-12)", "WR-01 (03-13)", "CR-02 (03-14/15/16)", "CR-03 (03-16)", "WR-13 (03-17)", "IN-08 (03-16)", "live migration 0004 (03-18)"]
  gaps_remaining: []
  regressions: []
status: human_needed
score: 4/4 roadmap success criteria verified in code (SC2 and SC3 cover/thumbnail live parts need human)
overrides_applied: 0
gaps: []
deferred: []
warnings_accepted_pending_owner:
  - id: WR-14
    note: "Error-path (not kill-path) unknown publish outcome recorded 'failed'; manual `--job <id>` re-run could re-post. Not reachable by unattended cron (failed jobs are not resumed). Owner decision requested: fix in Phase 4 start or accept."
  - id: WR-12/WR-02 residuals, WR-15, WR-16, WR-17
    note: "Hardening residuals; none breaks a roadmap success criterion."
human_verification:
  - test: "Run one real stock-enabled job with Pexels/Pixabay keys and inspect the cutaway card and stock_clips attribution rows"
    expected: "0-2 framed cutaway cards with relevant footage; attribution recorded per clip; live host allowlist accepts real CDN hosts"
    why_human: "Owner chose 'skip keys'; stock only exercised with the fake provider (VID-03 remains Pending)"
  - test: "First real YouTube upload with a cover image; confirm thumbnails.set succeeds (or is reported unsupported) and the thumbnail shows"
    expected: "Custom thumbnail attached, or a clear logged 'unsupported' without blocking the upload"
    why_human: "VID-05 attach path only unit-tested against fakes"
  - test: "Owner decision on WR-14 (fix classification of ambiguous publish errors as 'interrupted' before first live upload, or accept)"
    expected: "Decision recorded"
    why_human: "Risk-acceptance call on core-value edge case"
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


## Re-verification 2026-12-13 (gap closure 03-14..03-18)

Verified against code, not SUMMARY claims.

| Gap | Status | Evidence |
|-----|--------|----------|
| CR-02 duplicate publish after crash | CLOSED | `apps/pipeline/src/stages/upload.ts:118-136` branch (a2): an `uploading` or `interrupted` row is never re-posted on any path; it is marked `interrupted`, an alert is sent, and the job ends `needs_attention`. Regression tests `upload-resume.test.ts`, `resume-guard.test.ts` (per review). |
| CR-03 poison job blocks all runs | CLOSED | `run.ts:67` `MAX_AUTO_RESUMES = 2`, enforced at `run.ts:192-193` (retire plus alert); post-render stages wrapped with `settleAfterThrow` (`run.ts:592-602`); `jobs.resumeAttempts` and `runMode` columns (migration 0004). |
| WR-13 no abandon command | CLOSED | `apps/pipeline/src/db/abandon.ts` exists, wired in `cli.ts`; refuses `uploading` and `posted`. |
| IN-08 QA input versioning | CLOSED | Per 03-16 and the re-review. |
| WR-12 mixed-mode resume | PARTIAL | `canResumeUnder` at `run.ts:176,187` blocks publish runs from resuming dry-run, fake and legacy jobs. Mode is never updated afterwards (WR-16). Warning only. |
| Live migration 0004 | DONE | 03-18-SUMMARY: `db status` reports `pending: []`, `safeToMigrate: true`; applied with owner consent. I did not touch the DB. |

Test evidence from orchestrator: typecheck clean; 673 pass, 2 fail, 2 skipped. Both failures were timeouts under concurrent load and pass in isolation. I did not rerun them.

### WR-14 judgement against "No video is published twice"

I confirmed in the review text that the residual is real. A `videos.insert` that throws after YouTube received the body, or a DB blip on the `posted` write, is recorded `failed`. An owner who responds to the "upload failed" alert with `pnpm eli5 run --job <id>` could then re-post. The automatic cron path never resumes `failed` jobs, so the unattended daily loop cannot duplicate. The exposure needs a manual operator action after an ambiguous error. I rate it WARNING, not BLOCKER. The fix is small (classify errors as `interrupted` unless the rejection is definite). I recommend doing it before the first live upload. Because it is a core-value risk acceptance, it is listed as an owner decision.

WR-15 (parking counts non-content failures), WR-16, WR-17 (3 silent runs before a pre-render poison job is retired) and IN-10..12 are hardening items. None breaks a roadmap success criterion, and the first two are bounded by the cap.

### Requirements

VID-02 SATISFIED, VID-04 SATISFIED, VID-06 SATISFIED (CR-01 closed in 03-11). VID-03 and VID-05 remain Pending in REQUIREMENTS.md; this is accurate and awaits live keys and a live upload. All five IDs are mapped to Phase 3 and none are orphaned.

### Status

All code-level gaps are closed. `human_needed` is set because live-credential verifications (VID-03, VID-05) and the WR-14 decision remain.

_Re-verified: 2026-12-13_
_Verifier: Claude (gsd-verifier)_
