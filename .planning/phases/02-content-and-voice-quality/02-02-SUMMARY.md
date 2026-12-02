---
phase: 02-content-and-voice-quality
plan: 02
subsystem: topics
tags: [topics, rotation, dedupe, safety, classifier, jaccard, drizzle, anthropic, checkpoint]

requires:
  - phase: 02-content-and-voice-quality
    plan: 01
    provides: topic loop with variation.tN/script/lint/factcheck keys, runStage inputSha, jargon.yaml
provides:
  - normalizeQuestion / jaccard / classifyPair (core, pure, calibrated)
  - prefilterTopic per-category regex + TopicRejectedError (core)
  - seed-file category rotation (D-11), unusedCount() on the TopicSource port
  - stages/safety.ts (cached verdict > prefilter > Haiku classifier, fail closed)
  - stages/dedupe.ts (Jaccard vs comparisonSet, grey band tie-break cached in topic_pairs)
  - candidate stages topic.cN / dedupe.cN / safety.cN before variation.tN
  - low-topic warn alert, duplicate-list warn alert, exhaustion alert with per-reason counts
  - migration 0002 (topics.safety/safetyReason/duplicateOf, topic_pairs)
  - `pnpm eli5 seeds check [--llm]`
affects: [02-03 voice/duration loop, 02-04 music/metadata, run summaries and alerts]

tech-stack:
  added: []
  patterns:
    - "Candidate gating keyed by candidate number (cN), separate from topic attempt number (tN), so a resume replays the same candidates without new LLM calls"
    - "Deterministic prefilter runs before the model and cannot be overridden by it"
    - "Classifier verdicts cached on the topic row; grey-pair verdicts cached in topic_pairs with a < b"

key-files:
  created:
    - packages/core/src/topics/similarity.ts
    - packages/core/src/topics/safety-prefilter.ts
    - packages/core/test/similarity.test.ts
    - packages/core/test/safety-prefilter.test.ts
    - config/prompts/topic-safety.md
    - config/prompts/topic-dedupe.md
    - apps/pipeline/src/stages/safety.ts
    - apps/pipeline/src/stages/dedupe.ts
    - apps/pipeline/src/seeds-check.ts
    - apps/pipeline/drizzle/0002_motionless_raider.sql
    - apps/pipeline/test/seeds-check.test.ts
  modified:
    - packages/core/src/errors.ts
    - packages/core/src/index.ts
    - packages/core/src/ports/llm.ts
    - packages/core/src/ports/topics.ts
    - packages/core/src/schemas/topic.ts
    - packages/core/src/schemas/config/index.ts
    - packages/core/src/schemas/config/llm.ts
    - packages/core/src/schemas/config/topics.ts
    - config/default.yaml
    - apps/pipeline/src/adapters/llm/anthropic.ts
    - apps/pipeline/src/adapters/llm/fake.ts
    - apps/pipeline/src/adapters/llm/index.ts
    - apps/pipeline/src/adapters/llm/prompts.ts
    - apps/pipeline/src/adapters/topics/seed-file.ts
    - apps/pipeline/src/adapters/topics/fake.ts
    - apps/pipeline/src/adapters/topics/index.ts
    - apps/pipeline/src/orchestrator/topic-loop.ts
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/src/db/schema.ts
    - apps/pipeline/src/db/repo.ts
    - apps/pipeline/src/cli.ts
    - apps/pipeline/test/seeds.test.ts
    - apps/pipeline/test/topic-loop.test.ts
    - apps/pipeline/test/anthropic.test.ts
    - apps/pipeline/test/checkpoint.test.ts
    - apps/pipeline/test/container.test.ts

key-decisions:
  - "Owner chose keep-all for the seed file: seeds.json is unchanged. life-025 ('Why do kids lose their baby teeth?') stays even though it is kid-directed, and the grey pairs tech-006/hist-012, tech-012/tech-014 and sci-017/sci-021 stay as distinct videos"
  - "Candidate stages are keyed topic.cN / dedupe.cN / safety.cN; only a candidate that passes both gates gets a topic attempt number tN"
  - "--topic override topics do not advance the category rotation"
  - "Dedupe tie-break returning unusable output counts as 'different' and is not cached; safety classifier returning unusable output skips the candidate for this run without storing a verdict (fail closed)"
  - "Topic exhaustion is handled in run.ts: the job is marked exhausted, an error alert is sent, and the slot is skipped"

patterns-established:
  - "Gating stages before any writer cost: dedupe.cN then safety.cN, bounded by pipeline.maxCandidatesPerRun"
  - "Owner-facing alerts list ids and questions so the seed file can be fixed by hand"

requirements-completed: [CONT-01, CONT-02]

duration: 61min
completed: 2026-12-02
---

# Phase 2 Plan 02: Fresh, Safe Topics Summary

**Seeds-only topic selection with category rotation, Jaccard near-duplicate detection (Haiku tie-break for the grey band, cached), a deterministic per-category safety prefilter plus a cached Haiku classifier that rejects unsafe topics before any script stage runs, low-topic and duplicate alerts, and a `pnpm eli5 seeds check` report. The owner kept the seed file as it is.**

## Performance

- **Duration:** about 61 min across two agents (checkpoint pause included)
- **Started:** 2026-12-02T19:56Z (approx.; first task commit 20:15Z)
- **Completed:** 2026-12-02T21:00Z
- **Tasks:** 3 (2 auto, 1 owner decision)
- **Files modified:** 41

## Accomplishments

- Core: `normalizeQuestion` (stopwords removed before a hand-rolled suffix stemmer), `jaccard`, `classifyPair` (duplicate at 1, grey at >= 0.30). The calibration is in the doc comment: the refrigerator mechanism/history pair scores 0.80 and is two real videos, and ocean/sea salty scores 0.33. `prefilterTopic` covers medical/legal/financial advice, politics, nsfw, tragedy and dangerous instructions, and lets body-curiosity questions through (yawn, goosebumps, baby teeth). All 100 seeds pass the prefilter. `TopicRejectedError`.
- Pipeline: the seed source rotates science-nature -> tech-how-things-work -> everyday-life-body -> history-society and takes the next unused seed in file order. `dedupe.cN` compares against used/in_progress/rejected topics, and `safety.cN` uses the cached verdict first, then the prefilter (`unsafe:<cat>:prefilter`), then the classifier (`unsafe:<cat>:classifier`). Unsafe topics never get a `script.*` stage row and do not count toward `maxTopicsPerRun`. The loop result carries `duplicates` and `unsafe`.
- run.ts: a warn alert (stage `topic`) when unused seeds drop below `topics.lowWater` (20). One warn alert lists the duplicates found. The exhaustion message gives counts per reason (fact-check, lint, unsafe, duplicate).
- `--topic` override (D-21): still goes through the safety gate. A duplicate only logs a warning.
- Config: `topics.lowWater`, `topics.rotation`, `topics.dedupe.grey`, `pipeline.maxCandidatesPerRun` (10), `llm.classifierModel` (claude-haiku-5-5), `llm.classifierEffort` (low). Each is commented with its decision id.
- Migration `0002_motionless_raider.sql`: `topics.safety`, `topics.safetyReason`, `topics.duplicateOf`, table `topic_pairs`.
- `pnpm eli5 seeds check [--llm]` prints JSON with `duplicates`, `grey`, `prefilter`, `kidDirected`.

## Task Commits

1. **Task 1: Core similarity and safety prefilter** - `dfc95e5` (feat)
2. **Task 2: Topic gating: rotation, safety classifier, dedupe, low-topic alerts, seeds check** - `12a94c4` (feat)
3. **Task 3: Owner rewords flagged seeds** - no commit. The owner chose **keep-all**, so seeds/seeds.json is unchanged.

## Owner Decision (Task 3): keep-all

`pnpm eli5 seeds check` output (fake LLM, exit 0):

| Flag | Seeds | Questions | Owner decision |
|---|---|---|---|
| kidDirected | life-025 | "Why do kids lose their baby teeth?" (word: kids) | Keep as is |
| grey 0.80 | tech-006 / hist-012 | refrigerator mechanism / keeping food cold before refrigerators | Keep both (distinct videos) |
| grey 0.40 | tech-012 / tech-014 | elevators up and down / submarines up and down | Keep both (distinct videos) |
| grey 0.33 | sci-017 / sci-021 | how clouds float / why ice floats | Keep both (distinct videos) |
| duplicates | none | | |
| prefilter | none | | |

**Known consequence:** life-025 will probably fail the `kid_directed` lint whenever the hook restates the question. That burns one topic attempt in its slot. The topic loop rejects it with a `lint:` reason and moves on to the next candidate, so a slot is not lost unless the attempt budget is already tight. The Task 3 acceptance criterion (zero kidDirected hits) is therefore met by the owner's explicit choice to keep the seed, not by the seed file. The three grey pairs are listed here as pairs the owner chose to keep.

## Deviations from Plan

### Auto-fixed Issues (previous agent, committed in 12a94c4)

**1. [Rule 1 - Bug] Candidate stage keys**
- Candidate stages are `topic.cN` / `dedupe.cN` / `safety.cN`, so a candidate that is rejected and one that passes never share a `tN` key. Resumes replay the same candidates without new LLM calls.

**2. [Rule 3 - Blocking] `repo.topics.ensure()`**
- A candidate needs a topic row before its safety verdict or duplicate mark can be stored, so `ensure()` was added.

**3. [Rule 1 - Bug] `--topic` topics do not advance rotation**
- Override topics no longer count as the last rotation category. The CR-02 tests now expect `sci-002` after an override run.

**4. [Rule 3 - Blocking] `TopicNextInput.exclude`**
- Lets the loop skip candidates already rejected in this run, together with `afterCategory`.

**5. [Rule 2 - Missing critical] Exhaustion handled in run.ts**
- When there are no topics left, the job is marked exhausted, an error alert is sent and the slot is skipped (D-14). Before this, the error was thrown out of the run.

**6. [Rule 2 - Fail closed] Unusable classifier output**
- Unusable dedupe tie-break output is treated as "different" and not cached. Unusable safety output skips the candidate for this run, stores no verdict, and leaves the topic `new`.

**7. [Rule 1 - Bug] Dedupe stopwords**
- "work" and "works" were added to the stopwords so "how does X work" frames do not inflate scores.

**Total deviations:** 7 auto-fixed. All stay inside the plan's scope.

## TDD Gate Compliance

Tests and implementation were committed together, one commit per task, as in plan 02-01. There are no separate `test(...)` RED commits.

## Issues Encountered

- First full `pnpm vitest run` on this continuation: 235 passed, 3 failed, 1 skipped (239). All three failures were `Test timed out in 300000ms` in the Remotion render tests: `checkpoint.test.ts` (resume), `container.test.ts` and `e2e-fake.test.ts`. At the time, the machine's load average was about 68 because a Remotion render from another project (psychology-explained) was running. Run serially with a longer timeout (`--no-file-parallelism --test-timeout=900000`), those three files passed 23/23. This is environmental, not a regression. No code was changed.

## Verification

- Commits `dfc95e5` and `12a94c4` are on main.
- `git status` shows seeds/seeds.json unchanged. `pnpm eli5 seeds check` exits 0.
- `pnpm typecheck`: 0 errors.
- `pnpm vitest run`: 26 files, 239 tests. 235 passed in the parallel run plus the 3 render tests passed when rerun serially (238 passed, 1 skipped: the live Edge test). This includes the 3 Anthropic classifier tests added at the end of Task 2.

## Next Phase Readiness

Plan 02-03 (voice/duration loop) can rely on gated topics: every topic that reaches `variation.tN` has passed dedupe and safety. The run summary and alerts carry `duplicates` and `unsafe` lists.

## Self-Check: PASSED
