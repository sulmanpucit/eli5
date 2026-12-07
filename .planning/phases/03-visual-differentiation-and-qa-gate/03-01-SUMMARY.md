---
phase: 03-visual-differentiation-and-qa-gate
plan: 01
subsystem: script
tags: [schema, lint, prompts, diagrams, cutaways, VID-02, VID-03]
requires: []
provides:
  - "ScriptSchema: visual.diagram (DiagramSchema/DiagramItemSchema), beat.cutaway (CutawaySchema), cast[].emoji"
  - "numbersInText / valueNumbersSpoken (D-04 number normalizer)"
  - "7 lint codes: diagram_missing, diagram_shape, diagram_value, cutaway_count, cutaway_hook, cutaway_query, cast_emoji"
  - "isSingleEmoji, hashSeed, mulberry32, cutawayTarget exported from @eli5/core"
  - "WriterInput.cutawayTarget"
affects: [03-02, 03-03, 03-04, 03-05, 03-06, 03-07, 03-09]
tech-stack:
  added: []
  patterns: ["required-but-nullable schema fields (no .optional())", "numeric rules in lint, not schema", "Intl.Segmenter grapheme check for emoji"]
key-files:
  created:
    - packages/core/src/script/numbers.ts
    - packages/core/test/numbers.test.ts
  modified:
    - packages/core/src/schemas/script.ts
    - packages/core/src/script/lint.ts
    - packages/core/src/script/variation-pick.ts
    - packages/core/src/ports/llm.ts
    - packages/core/src/index.ts
    - packages/core/test/fixtures/sky-blue-script.json
    - packages/core/test/lint.test.ts
    - packages/core/test/schemas.test.ts
    - packages/core/test/variation.test.ts
    - config/prompts/script.md
    - config/prompts/factcheck.md
    - apps/pipeline/src/adapters/llm/anthropic.ts
    - apps/pipeline/src/adapters/llm/fake-script.ts
    - apps/pipeline/src/stages/script.ts
    - apps/pipeline/src/orchestrator/topic-loop.ts
    - apps/pipeline/test/anthropic.test.ts
    - apps/pipeline/test/fixtures/anthropic-script-response.json
    - apps/pipeline/test/helpers/scripts.ts
    - apps/pipeline/test/prompts.test.ts
    - apps/pipeline/test/topic-loop.test.ts
decisions:
  - "Diagram beats must use visual.labels = []; diagram item labels are the single source of on-screen diagram text"
  - "Cutaway card label is checked under the existing 'labels' code (1-3 words)"
  - "Diagram subject/item cast ids are checked under the existing 'cast_missing' code"
  - "The fact-check payload already sends the full script JSON, so diagram and cutaway text reach the verifier without adapter changes; a test pins it"
metrics:
  duration: "~25 min"
  completed: 2026-12-07
  tasks: 2
  files: 22
---

# Phase 3 Plan 01: Writer plans the scenes (diagram, cutaway, emoji) Summary

Every script now carries typed diagram data on the 4 diagram scenes, 0-2 cutaway beats with a safe stock query, and one emoji per cast member. Code lint enforces D-04 (diagram numbers must be spoken in that beat, via a new number-word normalizer) and D-08 (at most 2 cutaways, never on the hook). The writer gets a job-seeded cutaway target, and the fact-checker is told to check on-screen diagram and cutaway text.

## What was built

**Task 1 (840dac3): schema + numbers + lint**
- `ScriptSchema`: `DiagramItemSchema {label, value|null, cast|null}`, `DiagramSchema {subject|null, items}`, `visual.diagram` (nullable), `CutawaySchema {stockQuery, frame: phone|window|polaroid, label}`, `beat.cutaway` (nullable), `cast[].emoji`. No `.optional()` and no min/max in the schema. Exported types `Diagram`, `DiagramItem`, `Cutaway`.
- `numbers.ts`: `numbersInText` handles digits (commas, decimals), 0-20, tens, hyphenated and spaced compounds, hundred/thousand/million/billion, "a/an <scale>", "and" inside a number, and half/twice/double/triple. `valueNumbersSpoken(value, narration)` returns true when every number in the value is said in the narration.
- `lint.ts`: 7 new codes and new `LINT_LIMITS` entries (maxCutaways, cutawayQueryWords, cutawayQueryMaxChars, diagramItems per type, maxDiagramLabelWords). Every message tells the writer what to do. For example, diagram_value says which numbers the beat actually speaks. `escapeRe`/`phraseRe` are now exported. `isSingleEmoji` uses Intl.Segmenter graphemes plus `\p{Extended_Pictographic}`.
- The sky-blue fixture now has diagram data on b2-b7 (process_flow, scale_zoom, labeled_diagram x2, comparison x2, with b5 value "5x" for "five times"). It also has one cutaway on b5 ("ocean waves beach", window, "Real ocean") and an emoji on every cast member. Diagram beats now have `labels: []`.

**Task 2 (278b3dd): prompts, nudge, fake writer**
- `hashSeed`/`mulberry32` are now exported (no behaviour change; a test pins that pickVariation still uses them). `cutawayTarget(jobId) = hashSeed % 3`.
- `WriterInput.cutawayTarget` is forwarded by `stages/script.ts`. `topic-loop.ts` passes `cutawayTarget(ctx.jobId)` through the single `write()` helper, which every draft and revision path (first draft, lint, fact-check, length) goes through.
- The Anthropic writer message has a new line: `Cutaways: aim for N cutaway beat(s) (0 to 2 allowed)`.
- `script.md` explains `visual.diagram` (counts per type, 1-3 word labels, spoken values written the way they are said), cutaways and cast emoji. The "no emoji" hard rule now allows the cast emoji. `factcheck.md` treats diagram item labels/values and cutaway labels as claims.
- `fake-script.ts` and `anthropic-script-response.json` were regenerated from the updated fixture, and the fake-writer equality test still holds.

## Verification

- `pnpm vitest run`: 37 files passed, 2 skipped (380 tests passed).
- `pnpm typecheck`: clean across all 3 packages.
- `pnpm eli5 run --dry-run` (default all-fake config, no `.env` and no overlay): `dry_run_complete`. Lint passed with no codes, and the fact-check passed. `runs/<job>/script.t1.json` contains `"cutaway"` (8x) and `"diagram"` (8x).
- Acceptance greps: script.ts has 6 matches for CutawaySchema|DiagramSchema and 0 `.optional()`. lint.ts contains all 7 codes. variation-pick.ts has the 3 exported functions. The `Cutaways: aim for` line appears once in anthropic.ts.

## Deviations from Plan

**1. [Rule 2 - Missing check] Diagram cast ids and cutaway label are linted.** Diagram `subject`/item `cast` ids must exist in the top-level cast (reported as `cast_missing`). A cutaway `label` must be 1-3 words (reported as `labels`). Both are on-screen or renderer inputs that the plan described but had no lint code for.

**2. [Rule 3 - Blocking] Updated fixtures beyond the listed files.** These also construct or parse scripts and needed the new fields: `packages/core/test/fixtures/sky-blue-script.json`, `apps/pipeline/test/fixtures/anthropic-script-response.json` and `apps/pipeline/test/helpers/scripts.ts` (`cutawayTarget: 1` in `writerInput`).

**3. numbers.ts does not import escapeRe/phraseRe.** The tokenizer-based normalizer has no regex-escaping need, and importing from lint.ts would create a lint.ts <-> numbers.ts cycle. `escapeRe`/`phraseRe` are still exported from lint.ts as planned, and nothing was duplicated.

**4. Script prompt "no emoji" hard rule amended.** Without the change it would contradict the new `emoji` field.

## TDD Gate Compliance

Both tasks were `tdd="true"`, but each was committed as one `feat` commit containing both the tests and the implementation. There are no separate RED `test(...)` commits. The new tests cover every `<behavior>` bullet and pass.

## Known Stubs

None.

## Threat Flags

None. T-03-01 (cutaway_query `^[A-Za-z0-9 ]+$`, 2-4 words, at most 60 chars), T-03-02 (diagram labels at most 3 words), T-03-03 (diagram_value plus the fact-check prompt) and T-03-05 (cast_emoji) are implemented as planned. T-03-04 is respected: no real-provider runs.

## Notes for downstream plans

- Pitfall 6 still applies. Cached `script.*.json` files from older jobs no longer parse (the new keys are required). 03-02 owns the migration guards.
- The fake script's cutaway is on b5. `fakeScriptFor` relabels roles but never makes b5 a hook, so lint stays clean for every catalog structure.

## Self-Check: PASSED

- FOUND: packages/core/src/script/numbers.ts
- FOUND: packages/core/test/numbers.test.ts
- FOUND: commit 840dac3
- FOUND: commit 278b3dd
