---
phase: 02
slug: content-and-voice-quality
status: verified
threats_open: 0
asvs_level: 1
created: 2026-12-03
---

# Phase 02 - Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| LLM -> pipeline | Writer, verifier and classifier output is untrusted JSON | Narration, labels, descriptions |
| Owner-edited YAML/JSON -> pipeline | jargon.yaml, variation.yaml, seeds.json, music manifest | Config, topic text, file names, credit lines |
| CLI --topic -> pipeline | Free text from operator shell | Topic string |
| Disk artifacts -> resume | Cached stage JSON may be stale or edited | Stage artifacts |
| pipeline <-> fal.ai | FAL_KEY in Authorization header; result JSON and media URL | Secret, audio bytes |
| file names/config -> ffmpeg | Subprocess arguments | Paths, numeric filter params |
| Host/Docker -> fal/Anthropic/YouTube/Turso | Real credentials over HTTPS | Secrets |

---

## Threat Register

| Threat ID | Category | Component | Disposition | Mitigation / Evidence | Status |
|-----------|----------|-----------|-------------|-----------------------|--------|
| T-02-01 | Tampering | LLM writer/factcheck output | mitigate | `ScriptSchema.parse` apps/pipeline/src/stages/script.ts:24, `FactCheckSchema.parse` stages/factcheck.ts:13; `FORBIDDEN_CHARS = /[[\]/<>]/` packages/core/src/script/lint.ts:92, parentheses :97, error at :258; lint runs before TTS (orchestrator/topic-loop.ts:274) | closed |
| T-02-02 | Tampering | jargon.yaml / variation.yaml | mitigate | `loadValidatedYaml` safeParse, error names file + paths only, apps/pipeline/src/adapters/llm/prompts.ts:63-72 (Jargon/VariationCatalog schemas :77,:82) | closed |
| T-02-03 | Tampering | checkpoint cache | mitigate | inputSha match required for hit, sha256 file check, orchestrator/checkpoint.ts:60,83-87 | closed |
| T-02-04 | Integrity | stale fact-check | mitigate | `inputSha: sha256Json(checkedScript)` topic-loop.ts:305; lint `sha256Json(script)` :251 | closed |
| T-02-05 | Denial of wallet | revision loops | mitigate | maxLintRevisions 2 / maxRevisions 1 / maxTopicsPerRun 3 in config/default.yaml:97-101 and schema defaults (schemas/config/index.ts:77-80); loops bounded topic-loop.ts:197,274,321 | closed |
| T-02-06 | Info disclosure | prompt rendering errors | accept | See Accepted Risks Log | closed |
| T-02-07 | Tampering | seeds.json | mitigate | `SeedFileSchema.parse` adapters/topics/seed-file.ts:21; prefilter on gate path (stages/safety.ts:19) | closed |
| T-02-08 | Prompt injection | --topic/seed into classifier | mitigate | Closed enum `SafetyVerdictSchema` schemas/topic.ts:41; `TopicSafetySchema.parse` safety.ts; LlmOutputError -> status 'error', topic skipped (topic-loop.ts:178-182) | closed |
| T-02-09 | Spoofing of safety | classifier says ok | mitigate | `prefilterTopic` runs first, before cache and LLM, stages/safety.ts:19-23 (WR-06 ordering) | closed |
| T-02-10 | DoS | skip loop | mitigate | `while (candidate < maxCandidatesPerRun)` topic-loop.ts:131 (default 10, config default.yaml:104); verdict cached on topic row safety.ts:25-33 | closed |
| T-02-11 | Info disclosure | alerts listing questions | accept | See Accepted Risks Log | closed |
| T-02-12 | Info disclosure | FAL_KEY in errors/logs | mitigate | `redactFal` strips key, `Key \S+`, fal.media URLs adapters/tts/fal.ts:69-76, applied to every TtsError (:86, :285); key only in Authorization header (:85), not sent to media host (:208); test apps/pipeline/test/fal.test.ts:275 | closed |
| T-02-13 | SSRF/Tampering | audio.url download | mitigate | https + `.fal.media` check fal.ts:202; content-length and streamed byte cap :215-231; ResultSchema Zod :59; test fal.test.ts:216. Deviation: no explicit ffprobe of the raw download; the file is first decoded by ffmpeg in the speed stage (audio/ffmpeg.ts:119) which fails on non-audio data | closed (see note 1) |
| T-02-14 | Tampering | fal timestamps | mitigate | Equal-length refine packages/core/src/captions/fold.ts:14-19; 1:1 `alignCaptionsToScript` throws TtsError 'timings' (captions/align.ts:26,30); one regeneration then fail fal.ts:281 | closed |
| T-02-15 | Injection | ffmpeg invocation | mitigate | `execFile` arrays only audio/ffmpeg.ts:1,49; factor Zod min 0.9 max 1.2 (schemas/config/audio.ts:8) plus runtime assertFactor :91; engine `z.enum` :9; no shell usage found in apps/packages | closed |
| T-02-16 | Denial of wallet | fal retries / revisions | mitigate | `retries: cfg.retries` bounded p-retry fal.ts:133; paid submit no network retry (WR-10) :169; regeneration capped at 2 generations :281; cost logged :277; lengthRevisions 1 (config/index.ts:69, topic-loop.ts:355) | closed |
| T-02-17 | Repudiation | voice/settings provenance | mitigate | tts stage meta `ttsStageMeta` stages/tts.ts:34; speed meta factor/engine/words topic-loop.ts:454; tts inputSha includes voiceIdentity :435 | closed |
| T-02-18 | Path traversal | manifest `file` | mitigate | `StaticFileNameSchema` (no URL/abs/..) schemas/render-props.ts:17-22 + `startsWith('music/')` schemas/music.ts:15; `resolveTrackFile` re-check adapters/music/library.ts:28-33 | closed |
| T-02-19 | Arg injection | ffmpeg mix | mitigate | `execFile` argv arrays, file names as single entries after `-i`, audio/ffmpeg.ts:242-258; numeric params from Zod-bounded config (schemas/config/audio.ts:21-27) | closed |
| T-02-20 | Markup injection | description/credit | mitigate | `stripAngles` in `clean()` applied to title, credit, summary, category packages/core/src/metadata/limits.ts:17,54,62-72; `truncateBytes` + byte budget :41,66-67 | closed |
| T-02-21 | Licensing | music outside YouTube | mitigate | `allowedPlatforms` default ['youtube'] schemas/music.ts:25, scan writes ['youtube'] music-scan.ts:84; pick filters by platform library.ts:55; credit line when attributionRequired stages/metadata.ts:12 | closed |
| T-02-22 | DoS | missing/short tracks | mitigate | pick returns null when none usable library.ts:63; CR-01 pick/probe failure caught, voice-only + warn alert orchestrator/run.ts:206-213; missing files filtered library.ts:59-62 | closed |
| T-02-23 | Info disclosure | secrets in live run/SUMMARY/STATE | mitigate | `.env` and `config/local.yaml` in .gitignore:4-5; neither tracked (`git ls-files` empty); 02-05-SUMMARY and STATE contain no secret values (grep of key names only) | closed |
| T-02-24 | Unapproved spend/publish | real run | mitigate | Owner "go" recorded 02-05-SUMMARY "Owner approval"; one run only (job j_20261203095426_0ee289); privacy config `private` config/local.yaml:37 and real.example.yaml:39, requested privacy recorded stages/upload.ts:90; read-back privacyStatus=private for t_xFJm4DOO8 (SUMMARY + STATE:108); kill switch honoured stages/upload.ts:84 | closed |
| T-02-25 | Integrity | resuming Phase 1 job with new schema | mitigate | Closed 2026-12-03 by DB evidence: read-only query of the Turso jobs table returned no status='running' rows (published 3, failed 1, dry_run_complete 1), so no Phase 1 job can resume under the new schema. Original finding: Plan 02-05 line 77 requires marking running Phase 1 jobs failed ("superseded by Phase 2 schema") and reporting it. No such report or action is recorded in 02-05-SUMMARY.md, STATE.md or 02-VERIFICATION.md, and no code path found that does it (grep "superseded" only hits the PLAN). Mitigating context (not proof): checkpoint inputSha/schema validation (checkpoint.ts:83-92) makes a stale artifact re-run or fail parse, and the live run used a fresh job | CLOSED |
| T-02-26 | Repudiation | what was published | mitigate | STATE.md:108 records job, video id, privacy read-back, voice cost, factor, track, LUFS; per-stage meta persisted (T-02-17); 02-05-SUMMARY live-run table | closed |
| T-02-SC | Tampering | npm installs (02-03, 02-04) | accept | See Accepted Risks Log | closed |

*Status: open · closed*
*Disposition: mitigate (implementation required) · accept (documented risk) · transfer (third-party)*

Notes:
1. T-02-13: closed on the https/host/size/Zod controls (all verified). The plan also named an ffprobe step; the equivalent decode check happens downstream in ffmpeg. Optional hardening: add an explicit `probe()` right after download.
2. Informational (not a declared threat): fal `status_url` / `response_url` returned by the submit response are fetched with the Authorization header without a host check (fal.ts:141-146, 250-253). Both come from fal over HTTPS, so risk is low; consider restricting to `queue.fal.run`.

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-02-01 | T-02-06 | Prompts contain no secrets; render errors name the placeholder only | Plan 02-01 threat model (owner-approved plan) | 2026-12-03 |
| AR-02-02 | T-02-11 | Seed questions are not sensitive; alert text carries no secrets | Plan 02-02 threat model | 2026-12-03 |
| AR-02-03 | T-02-SC | Plans 02-03 and 02-04 install no packages (plain fetch, p-retry already present) | Plans 02-03 / 02-04 threat models | 2026-12-03 |

*Accepted risks do not resurface in future audit runs.*

---

## Unregistered Flags

None raised in SUMMARY Threat Flags that lack a mapping.

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-03 | 27 | 26 | 1 | gsd-security-auditor (Claude) |
| 2026-12-03 | 27 | 27 | 0 | orchestrator: T-02-25 closed via Turso jobs query (0 running) |

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed (T-02-25 closed by DB evidence)
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-03
