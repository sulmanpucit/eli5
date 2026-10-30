---
phase: 01-walking-skeleton-and-long-lead-setup
plan: 04
subsystem: content-brain-and-voice
tags: [anthropic, structured-output, fact-check, topic-loop, edge-tts, captions, prompts]
requires: ["01-03"]
provides:
  - "runTopicLoop(deps, ctx, {topicOverride, crashCheck?}) -> passed {topic, script, factCheck, attempt} | exhausted {rejected[]}"
  - "buildFeedback(fc) / rejectionReason(fc) (orchestrator/topic-loop.ts)"
  - "LlmOutputError(stopReason, role) and TtsError in @eli5/core (packages/core/src/errors.ts)"
  - "llm.provider anthropic: AnthropicLlmConfigSchema {writerModel claude-haiku-5-5, verifierModel claude-sonnet-5-5, writerEffort low, verifierEffort high, maxTokens 8000}"
  - "createAnthropicLlmClient(cfg, {apiKey, prompts, logger, fetch?}) via messages.parse + zodOutputFormat"
  - "loadPrompt(promptsDir, 'script'|'factcheck') -> {text, version = sha256[0:12]}"
  - "config/prompts/script.md and config/prompts/factcheck.md (versioned system prompts)"
  - "tts.provider edge: EdgeTtsConfigSchema {voice en-US-AndrewMultilingualNeural, outputFormat audio-24khz-48kbitrate-mono-mp3}"
  - "createEdgeTtsProvider(cfg, {retryMinTimeoutMs?}); edgeToCaptions(meta | meta[]); xmlEscape(text)"
affects: [01-05, 01-06, 01-07]
tech-stack:
  added: []
  patterns:
    - "Topic loop stage keys topic.tN / script.tN[.revR] / factcheck.tN[.revR], all checkpointed, so a crash resumes mid-loop with zero repeated LLM calls"
    - "Verifier LlmOutputError is checkpointed as {claims: [], summary: 'verifier_error: <stop>'}: a failed check, never a pass"
    - "LLM adapters take an injectable fetch; tests answer with recorded-shape Messages API JSON"
    - "msedge-tts writes into <outDir>/.edge-tts/ scratch, audio renamed to narration.mp3, scratch removed"
key-files:
  created:
    - apps/pipeline/src/orchestrator/topic-loop.ts
    - apps/pipeline/src/adapters/llm/anthropic.ts
    - apps/pipeline/src/adapters/llm/prompts.ts
    - apps/pipeline/src/adapters/tts/edge.ts
    - apps/pipeline/src/adapters/tts/edge-captions.ts
    - apps/pipeline/src/adapters/tts/xml-escape.ts
    - packages/core/src/errors.ts
    - config/prompts/script.md
    - config/prompts/factcheck.md
    - apps/pipeline/test/topic-loop.test.ts
    - apps/pipeline/test/anthropic.test.ts
    - apps/pipeline/test/captions.test.ts
    - apps/pipeline/test/edge-live.test.ts
    - apps/pipeline/test/fixtures/edge-metadata.json
    - apps/pipeline/test/fixtures/anthropic-script-response.json
    - apps/pipeline/test/fixtures/anthropic-factcheck-response.json
  modified:
    - apps/pipeline/src/orchestrator/run.ts
    - apps/pipeline/src/adapters/llm/index.ts
    - apps/pipeline/src/adapters/tts/index.ts
    - packages/core/src/schemas/config/llm.ts
    - packages/core/src/schemas/config/tts.ts
    - packages/core/src/index.ts
    - apps/pipeline/test/container.test.ts
decisions:
  - "LlmOutputError and TtsError live in @eli5/core (not in an adapter) so the orchestrator and test stubs can use them without importing adapters"
  - "A writer LlmOutputError rejects the topic immediately (no revision) with reason 'writer_error: <stop_reason>'; network/auth errors propagate and leave the job resumable"
  - "If the seed list runs out mid-loop after at least one rejection, the loop returns exhausted instead of leaving a job stuck in 'running'"
  - "jobs.topicId follows the topic currently being tried, so an exhausted job points at the last topic attempted"
  - "Default Edge voice en-US-AndrewMultilingualNeural (warm, conversational) for the D-02 smart-friend narrator"
  - "Anthropic SDK APIError subclasses (HTTP, auth, rate limit, connection) propagate; every other parse/validation failure becomes LlmOutputError('parse_error')"
metrics:
  duration: ~25 min
  completed: 2026-10-30
  tasks: 3
  files: 23
---

# Phase 1 Plan 04: Real writer, verifier and voice Summary

The fake LLM and TTS now have real counterparts behind the same ports. With `llm.provider: anthropic`, Claude Haiku 5.5 writes a structured script and Claude Sonnet 5.5 labels every claim, using structured output with no sampling parameters. With `tts.provider: edge`, msedge-tts produces narration.mp3 and word-accurate captions. The topic loop enforces the fact-check policy in code: one revision with the verifier's feedback, at most 3 topics, rejected topics stored with their reason and never offered again, and an exhausted run that alerts and stops before TTS.

## Tasks

| # | Task | Commits |
|---|------|---------|
| 1 | Fact-check topic loop (D-09..D-12) | 1611912 (test, RED), b689b1d (feat, GREEN) |
| 2 | Anthropic writer/verifier adapter and versioned prompts | faee1a0 (test, RED), 8979d1c (feat, GREEN) |
| 3 | Edge TTS adapter with word-boundary captions | c862ee2 (test, RED), 6394f1e (feat, GREEN) |

## Verification

- `pnpm vitest run`: 12 files passed and 1 skipped (edge-live, opt-in); 99 tests passed and 1 skipped.
- `pnpm typecheck`: clean across core, video and pipeline.
- `EDGE_LIVE=1 pnpm vitest run --project pipeline test/edge-live.test.ts`: passed on this host. The Edge endpoint is reachable and returned at least 6 increasing word timings.
- Host smoke on a throwaway DB and runs dir (`ELI5_TTS_PROVIDER=edge ELI5_DRY_RUN=1 pnpm eli5 run`, fake LLM): outcome `dry_run_complete`. The MP4 has an h264 video stream and an aac audio stream (18.5 s, because the fake script is short), and the job dir holds narration.mp3 with no leftover `.edge-tts/` scratch dir.
- Acceptance greps: `factCheckPasses(` = 1, `markRejected(` = 1, `maxTopicsPerRun` = 3 and `maxRevisions` = 3 in topic-loop.ts. temperature/top_p/top_k outside comments in adapters/llm = 0. claude-haiku-5-5 and claude-sonnet-5-5 are each in llm.ts. `wordBoundaryEnabled: true` = 1 and `xmlEscape(` = 1 in edge.ts.
- No real Anthropic call was made. Every Anthropic test goes through an injected fetch mock. The real run is Plan 07's job once ANTHROPIC_API_KEY exists.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] LlmOutputError and TtsError placed in @eli5/core**
- **Found during:** Task 1
- **Issue:** The plan did not say where these classes live. The orchestrator and the test stubs both need them, and importing from an adapter would break the ports/adapters boundary.
- **Fix:** New `packages/core/src/errors.ts`, exported from the core index.
- **Commit:** 1611912

**2. [Rule 1 - Bug] Existing container test expected the exhausted job's topicId to be sci-001**
- **Found during:** Task 1
- **Issue:** With the 3-topic loop the job now records the last topic attempted (life-001).
- **Fix:** Updated the expectation in `apps/pipeline/test/container.test.ts`. The rejection assertions on sci-001 still hold.
- **Commit:** b689b1d

**3. [Rule 2 - Missing functionality] Seeds running out mid-loop**
- **Found during:** Task 1
- **Issue:** A TopicsExhaustedError on attempt 2 or 3 would have left the job 'running' forever, so every later run would resume into the same error.
- **Fix:** When at least one topic was already rejected, the loop stops and returns exhausted. With no rejections the error still propagates as before.
- **Commit:** b689b1d

**4. Fixture source**
- `edge-metadata.json` was copied from the earlier live probe (12 WordBoundary entries). The Anthropic fixtures are hand-built in the recorded Messages API response shape, because no API key is available yet.

## Known Stubs

- `config/default.yaml` still selects `llm.provider: fake` and `tts.provider: fake`, by design (FND-01, a fresh clone runs offline). Use `ELI5_LLM_PROVIDER=anthropic` plus `ANTHROPIC_API_KEY`, and `ELI5_TTS_PROVIDER=edge`, to switch.
- `diagramCue` is produced by the writer but unused until Phase 3.
- Edge strips punctuation from caption tokens (accepted for Phase 1, per the plan).

## Threat Flags

None beyond the plan's threat model. T-01-12 (zodOutputFormat plus schema re-validation, LlmOutputError on anything that is not end_turn), T-01-13 (xmlEscape, unit-tested), T-01-14 (verdict computed in code; verifier errors and zero claims fail; exhausted runs stop before TTS), T-01-15 (key read from env only, and ConfigError names only the variable), T-01-16 (Sonnet verifier, bounded revision, rejected topics persisted) and T-01-18 (promptVersion sha256 prefix plus model on each stage row) are mitigated. T-01-17 is accepted (TtsError names the fake fallback).

## TDD Gate Compliance

Every task has a RED `test(...)` commit followed by a GREEN `feat(...)` commit: 1611912 then b689b1d, faee1a0 then 8979d1c, and c862ee2 then 6394f1e. No refactor commits were needed.

## Self-Check: PASSED

- All created files listed above exist on disk.
- Commits 1611912, b689b1d, faee1a0, 8979d1c, c862ee2 and 6394f1e are present in git log.
