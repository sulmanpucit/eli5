---
phase: 02-content-and-voice-quality
plan: 01
subsystem: content
tags: [script, lint, readability, variation, zod, drizzle, anthropic, checkpoint]

requires:
  - phase: 01-walking-skeleton-and-long-lead-setup
    provides: topic loop, checkpointed stages, Anthropic writer/verifier adapters, libSQL state
provides:
  - Beat ScriptSchema (roles hook..close, visual plan, summary; no onScreenText/estimatedWords)
  - lintScript/lintPasses/lintFeedback, readability port, targetWordRange, pickVariation (core, pure)
  - config/prompts/jargon.yaml single word-list source; config/variation.yaml catalogs
  - topic loop with variation.tN, lint.<key>, targeted lint revisions, revisions carrying the previous script
  - runStage inputSha (WR-04), sha256Json, migration 0001 (job_stages.inputSha/meta, job_variations)
affects: [02-02 topics, 02-03 voice/duration loop, 02-04 music/metadata, 03 scenes]

tech-stack:
  added: []
  patterns:
    - "Prompt templates with {{placeholders}} rendered per call; promptVersion = sha of rendered text"
    - "Stage input hashing: runStage(..., { inputSha }) re-runs a cached stage whose upstream input changed"
    - "Owner-edited YAML (jargon, variation) loaded and Zod-validated at run time; ConfigError names file and paths only"

key-files:
  created:
    - packages/core/src/script/lint.ts
    - packages/core/src/script/readability.ts
    - packages/core/src/script/targets.ts
    - packages/core/src/script/variation-pick.ts
    - packages/core/src/schemas/jargon.ts
    - packages/core/src/schemas/variation.ts
    - packages/core/src/schemas/config/audio.ts
    - config/prompts/jargon.yaml
    - config/variation.yaml
    - apps/pipeline/src/stages/lint.ts
    - apps/pipeline/src/stages/variation.ts
    - apps/pipeline/src/adapters/llm/fake-script.ts
    - apps/pipeline/drizzle/0001_spicy_paladin.sql
  modified:
    - packages/core/src/schemas/script.ts
    - packages/core/src/schemas/factcheck.ts
    - packages/core/src/ports/llm.ts
    - config/prompts/script.md
    - config/prompts/factcheck.md
    - config/default.yaml
    - apps/pipeline/src/orchestrator/topic-loop.ts
    - apps/pipeline/src/orchestrator/checkpoint.ts
    - apps/pipeline/src/adapters/llm/anthropic.ts
    - apps/pipeline/src/adapters/llm/prompts.ts
    - apps/pipeline/src/adapters/llm/fake.ts
    - apps/pipeline/src/db/schema.ts
    - apps/pipeline/src/db/repo.ts
    - .planning/REQUIREMENTS.md
    - .planning/ROADMAP.md

key-decisions:
  - "WriteScriptInput also carries structureRoles (the chosen structure's role list) so adapters never load variation.yaml"
  - "All lint rules are errors except total words inside the hard gate but outside the soft target (warning); errors left after maxLintRevisions reject the topic with 'lint: <codes>'"
  - "factcheck.md interpolates the banned list from jargon.yaml too ({{bannedWords}}), so prompt, verifier fixes and lint share one source"
  - "Fact-check feedback lines are ordered by beat and prefixed 'Beat bN (where)' so the writer can edit one beat"
  - "Fake writer fills surplus beats by repeating the role after the hook (picture or wrong_guess); every catalog structure lints clean"

patterns-established:
  - "lint.<key> stage before every factcheck.<key>; lint revisions use keys <key>.lintN; fact revisions tN.revR"
  - "Every writer call receives previous + {fact, lint, length} feedback blocks (WR-05)"

requirements-completed: [CONT-06]

duration: 21min
completed: 2026-12-02
---

# Phase 2 Plan 01: New Script Recipe Summary

**Beat-script recipe end to end in fake mode: role-based ScriptSchema with a visual plan, code lint (jargon, readability, structure, word targets) with targeted writer revisions that carry the previous script, a seeded per-video structure/hook/analogy pick recorded in job_variations, and input-hashed stage caching so an edited script is re-linted and re-fact-checked.**

## Performance

- **Duration:** 21 min
- **Started:** 2026-12-02T19:47:40Z
- **Completed:** 2026-12-02T20:09:14Z
- **Tasks:** 3
- **Files modified:** 55 (plus this summary)

## Accomplishments

- Core: new `ScriptSchema` (beats with roles hook/picture/question/wrong_guess/reveal/wow/callback/close, visual scene/cast/motion/labels/emphasis, top-level `summary`), `countWords`, readability port matching `readability.py` (sky-blue: 220 words, 27 sentences, FK 1.80), `targetWordRange` (208-232 words at factor 1.06, hard 198-243), `lintScript` with the full script-audit rule set, deterministic `pickVariation` (no combo repeat within 5 jobs, no structure+hook repeat back to back, wrong_answer only with B-myth-first).
- Pipeline: `variation.tN` → `script.<key>` → `lint.<key>` (≤2 lint revisions) → `factcheck.<key>`; fact-check revisions are linted again; lint hard errors reject the topic with a `lint:` reason before any verifier cost. The Anthropic writer message carries Structure, Hook style, Analogy world, Target words and, on revisions, `Previous script (JSON)` plus the non-null feedback blocks (WR-05). Word counts are computed in code everywhere (WR-06).
- WR-04: `runStage` takes `inputSha`; lint/factcheck are keyed to `sha256Json(script)` and variation to `{jobId, topicId}`. A resume after editing `script.t1.json` re-runs `lint.t1` and `factcheck.t1` (tested).
- Config: `config/prompts/script.md` and `factcheck.md` rewritten (no onScreenText; diagram labels only; `summary` required; claims carry `beatId`/`where`), `jargon.yaml`, `variation.yaml`, `audio.speed` (1.06 provisional), `pipeline.maxLintRevisions`, `pipeline.duration`, `paths.variationFile`.
- Migration `0001_spicy_paladin.sql` (generated by drizzle-kit): `job_stages.inputSha`, `job_stages.meta`, `job_variations`.
- REQUIREMENTS.md (CONT-01/02/05/06, AUD-01..05) and ROADMAP.md Phase 2 (goal, criteria 1/2/3/5, research flag) reworded to the owner's decisions.

## Task Commits

1. **Task 1: Core script recipe** - `ebb7099` (feat)
2. **Task 2: Pipeline wiring** - `d8559bc` (feat)
3. **Task 3: Stage input hashing (WR-04) and requirement/roadmap rewording** - `495ed56` (fix)

## Files Created/Modified

See frontmatter `key-files`. Also: tests `packages/core/test/{lint,readability,variation,schemas}.test.ts`, fixtures `packages/core/test/fixtures/{sky-blue-script.json,phase1-script.t1*.json,jargon.ts}`, `apps/pipeline/test/{prompts,topic-loop,anthropic,checkpoint,container,publish-gate,e2e-fake}.test.ts`, `apps/pipeline/test/helpers/scripts.ts`, updated Anthropic response fixtures; `stages/props.ts` (hook = first beat narration), `stages/metadata.ts` (description = summary), `stages/script.ts`, `config.ts` (variationFile resolved, `readYaml` exported).

## Decisions Made

See frontmatter `key-decisions`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `structureRoles` added to `WriteScriptInput`**
- **Found during:** Task 2
- **Issue:** The Anthropic message needs `Structure: <id> (<roles>)` and the fake writer must fit the structure, but `Variation` holds ids only.
- **Fix:** `WriteScriptInput.structureRoles` filled by `stages/script.ts` from the catalog.
- **Commit:** `d8559bc`

**2. [Rule 1 - Bug] Duplicate say text in lint feedback**
- **Found during:** Task 2 (topic-loop test)
- **Issue:** `banned_word` messages already include the `say` text, so `lintFeedback` printed it twice.
- **Fix:** `lintFeedback` appends `(say: ...)` only when the message does not already contain it.
- **Commit:** `d8559bc`

**3. [Rule 3 - Blocking] Other Phase 1 schema consumers updated**
- **Found during:** Task 2 typecheck
- **Issue:** `container.test.ts` and `publish-gate.test.ts` (not listed in the plan) used the old script shape and `feedback: string`.
- **Fix:** Moved them to the new schema via a shared `test/helpers/scripts.ts` (`writerInput`, `skyBlue`).
- **Commit:** `d8559bc`

**4. Fake script role fill simplified**
- The plan described a walk that reassigns roles beat by beat. The implementation repeats the role after the hook for the surplus beats. This meets the same constraints (beat 1 hook, last beat close, exactly one reveal, collapsed roles equal the structure), and a test confirms all four catalog structures lint clean.

**5. Syllable test expectation**
- `molecule` counts 4 syllables in the reference `readability.py` (the `le` ending is not stripped). The port matches the reference, so the test asserts 4.

## TDD Gate Compliance

Tests and implementation were committed together, one commit per task (the plan asks for atomic task commits), so there are no separate `test(...)` RED commits. The new behaviour tests (lint golden tests, variation simulation, lint-revision loop, WR-04 resume) failed against the old code and pass now.

## Issues Encountered

- Fake runs now narrate 220 words at the fake TTS's 400 ms/word, about 89 s of video. Tests are not affected. RESEARCH Pitfall 2 suggests `msPerWord: 340`; that belongs to the duration loop in plan 02-03.
- Seed `life-025` ("Why do kids lose their baby teeth?") will fail the `kid_directed` lint if the hook restates it (RESEARCH Pitfall 3). The seed rewording is in plan 02-02.

## Verification

- `pnpm typecheck`: 0 errors.
- `pnpm vitest run`: 22 files passed, 1 skipped (live Edge test); 196 tests passed.
- The e2e fake CLI run produces a 1080x1920 H.264/AAC MP4, `variation.t1.json` and `lint.t1.json`, and a `job_variations` row.

## Next Phase Readiness

Plan 02-02 (topics) and 02-03 (voice/duration) can use `WriteScriptInput.feedback.length`, `pipeline.duration`, `audio.speed`, `job_stages.meta` and `job_variations.musicTrackId` (repo helpers `lastMusicTrackId`/`setMusicTrack` exist).

## Self-Check: PASSED
