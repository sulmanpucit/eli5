# Phase 2: Content and Voice Quality - Context

**Gathered:** 2026-12-02
**Status:** Ready for planning

<domain>
## Phase Boundary

Every video starts from a fresh, safe topic and a structurally varied script written in the approved simple-words recipe, is voiced reliably by the channel voice (ElevenLabs v4 "Chris" via fal.ai) with word timings for full captions, gets a music bed mixed under the voice with ducking, and lands inside the 62-88s window. Per-video metadata (title, description, hashtags) is generated within platform limits.

Out of this phase: the 3D scene system and visual variety (Phase 3), the QA render gate (Phase 3), scheduling and alerts delivery (Phase 4), affiliate links (Phase 5), TikTok/Meta (Phase 6).

**Roadmap/requirement changes the owner made in this discussion (planner must apply, and update REQUIREMENTS.md/ROADMAP.md wording):**
- AUD-01: the chain is no longer "Edge -> Azure -> alert". Primary and only publishing voice is ElevenLabs v4 Chris via fal.ai; on failure retry, then skip the slot and alert. Edge/Azure are not used for published videos.
- AUD-05: no voice rotation. Single configured voice (Chris); a pool stays possible in config but is not used.
- AUD-04: music comes from the YouTube Audio Library (free), not generated music.
- CONT-01: no LLM topic bank. Topics come only from the committed seed file the owner edits.
</domain>

<decisions>
## Implementation Decisions

### Voice (TTS)
- **D-01:** Channel voice is ElevenLabs Eleven v4 voice **"Chris"** through fal.ai (endpoint `elevenlabs/tts/eleven-v4`, auth `FAL_KEY`, request `timestamps: true`). Single voice for every video; no rotation (AUD-05 changed).
- **D-02:** Word timings come from the fal response: it returns chunks of `characters` with `character_start_times_seconds` / `character_end_times_seconds`; fold them into words (split on whitespace) and normalize to `@remotion/captions` `Caption[]`. Verified 2026-12-02: 220/220 script words matched 1:1, in order, for 4 voices. Keep a hard assertion that timed words equal script words in order.
- **D-03:** On fal.ai failure: retry with backoff (bounded), then **skip the slot and alert**. Never publish with a different-sounding voice. Edge TTS stays in the codebase only as the dev/test fallback provider, not for published videos.
- **D-04:** **No spend cap.** Log the estimated fal.ai cost per video (characters x rate; ~$0.08 per 1k chars, ~$0.09/video) in the job record.
- **D-05:** Chris should sound **slightly faster** (~5-8%). fal's v4 endpoint has no speed parameter, so research the best option (pitch-preserving time-stretch such as ffmpeg `atempo`/rubberband with timings scaled by the same factor, versus another model that exposes speed). The owner must approve a sample before the exact factor is locked.

### Script style and variety
- **D-06:** Adopt the rewritten script recipe in `.planning/research/video-quality/script-audit.md` section 2 as `config/prompts/script.md`: 6-9 beats (hook, picture, question, reveal, wow, optional callback, loop-back close), simple words, banned-jargon list, one central honest analogy, no CTA of any kind. Code lints banned words, sentence length and word count, and sends a targeted revision; revisions receive the previous script (fixes the Phase 1 revision bug). Banned list lives in one shared file used by prompt and code.
- **D-07:** Variety is chosen **in code**: hook style, structure order and analogy world are picked per video and the same combination may not repeat within the last 5 videos (CONT-06).
- **D-08:** Target length **~70-78s** of voiceover (hard window 62-88s). Word-count target is derived from Chris's measured pace after the speed-up (D-05); out-of-range audio triggers tighten/extend + re-voice, bounded attempts (AUD-03).
- **D-09:** On-screen text: **diagram labels only** (up to 4 per beat, 1-3 words). Drop the per-beat big summary text (`onScreenText`) from the schema. Full captions of every spoken word remain mandatory.

### Topics and safety
- **D-10:** Topic source is **seeds only** (`seeds/seeds.json`, 100 questions, 25 per category). The owner adds questions by hand. No LLM topic bank (CONT-01 changed).
- **D-11:** Pick order **rotates categories**: science-nature -> tech-how-things-work -> everyday-life-body -> history-society -> repeat, taking the next unused question in each.
- **D-12:** **Near-duplicates are auto-skipped**: compare each candidate with all used/queued topics; mark it `duplicate` and list it in the run log/alert so the owner can reword it. Exact and near matches both count.
- **D-13:** Safety: always reject medical/legal/financial advice, politics, NSFW and tragedy. **Body/health curiosity is allowed** ("Why do we yawn?"); anything telling people what to do about their health (treatments, diets, symptoms, dosages) is rejected. Rejection happens before any script is written (CONT-02).
- **D-14:** Alert when fewer than **20** unused topics remain; at 0, skip the slot and alert.

### Music and metadata
- **D-15:** Music comes from the **YouTube Audio Library** (free). The owner downloads ~8 calm/gentle electronic tracks by hand once (planner provides a short checklist: genre/mood filters, "no attribution required" preferred); tracks are committed with a manifest recording title, artist, source and any required credit line. YouTube-only licensing: TikTok/Meta music is revisited in Phase 6.
- **D-16:** Mix settings approved in the prototype: music about **17 dB under the voice** before ducking, sidechain ducking under speech, 0.8 s fade-in / 3 s fade-out, final loudness **-14 LUFS, -1.5 dBTP**. Rotate tracks so the same one doesn't repeat back to back.
- **D-17:** Title = **the question itself** (as spoken in the hook), within platform limits, `#Shorts` handling as in Phase 1.
- **D-18:** Description = 1-2 sentence summary, music credit line if the track requires one, a line saying the voice is AI-generated, then 3-5 topic hashtags (#Shorts, #ELI5, category tag...). Affiliate links come in Phase 5.

### Post-research decisions (2026-12-02)
- **D-19:** Loudness: keep the approved voice/music balance (music ~17 dB under voice, ducking), then reach **-14 LUFS integrated, -1.5 dBTP** with a gentle peak limiter (the plain loudnorm graph only reached ~-15.8 LUFS). Owner hears the result at the end-of-phase check.
- **D-20:** AUD-02 reworded: word timings come from the fal.ai response (verified 1:1); no whisper.cpp fallback in this phase. The 1:1 script-word assertion stays.
- **D-21:** The dev `--topic` override still goes through the safety check; duplicate detection only warns for it.
- **D-22:** Port the prototype's sentence-aware, full-coverage caption paging into core in this phase; caption styling stays with Phase 3.

### Claude's Discretion
- Exact hook-style / analogy-world catalogs and the structure variants.
- Near-duplicate method (normalized text + similarity threshold, or a cheap LLM/embedding check) and threshold.
- Retry counts and backoff for fal.ai and for the duration loop.
- Whether the music mix is done in ffmpeg after render or inside Remotion, as long as D-16 levels hold.
- Emoji in titles: none by default.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Script recipe and schema
- `.planning/research/video-quality/script-audit.md` — diagnosis of Phase 1 scripts, the rewritten prompt (section 2), beat schema draft (section 3), automated guards (section 4), fact-check prompt changes (4.5), revision bug.
- `.planning/research/video-quality/sky-blue-example.json` — worked example of the new beat schema (the script the owner approved in the prototype).

### Visual / prototype context (consumes Phase 2 output)
- `.planning/research/video-quality/architecture.md` — scene architecture the script beats feed.
- `.planning/research/video-quality/visual-direction.md` — approved visual direction.
- Prototype branch `worktree-agent-ae3732b01cbe8780a` (`apps/video/src/proto3d/`): `Overlay.tsx` (full-caption builder with 1:1 word assertion and sentence paging), `timeline.ts` (word-cue timing). Captions logic should be reused.

### Project state
- `.planning/STATE.md` — decisions 2026-12-01/02 (voice, music, visuals), carried review findings WR-04, WR-05, WR-06 for Phase 2.
- `.planning/phases/01-walking-skeleton-and-long-lead-setup/01-CONTEXT.md` — D-02 persona, D-03 question hook, D-04 loop-back ending, D-09..D-12 fact-check rules (still in force).
- `.planning/phases/01-walking-skeleton-and-long-lead-setup/01-REVIEW.md` — WR-04..06 details.
- `.planning/REQUIREMENTS.md` — CONT-01, CONT-02, CONT-05, CONT-06, AUD-01..05 (update wording per Phase Boundary changes).

### External APIs
- fal.ai Eleven v4 OpenAPI: `https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=elevenlabs/tts/eleven-v4` (input: text, voice, stability, similarity_boost, seed, timestamps, output_format; no speed).

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `packages/core/src/ports/tts.ts`, `ports/music.ts`, `ports/topics.ts`, `ports/llm.ts`: provider interfaces to implement (fal TTS adapter, music library adapter).
- `apps/pipeline/src/adapters/tts/edge.ts` + `edge-captions.ts`: pattern for a TTS adapter returning audio + `Caption[]`; `fake.ts` for tests.
- `apps/pipeline/src/adapters/llm/anthropic.ts` + `prompts.ts`: prompt loading with `promptVersion`; `config/prompts/script.md` and `factcheck.md` get replaced.
- `apps/pipeline/src/adapters/topics/seed-file.ts`: seed picking (currently file order) to change to category rotation + duplicate skip.
- `apps/pipeline/src/stages/metadata.ts`: metadata stage to extend (title/description/hashtags).
- `packages/core/src/schemas/script.ts`: to be replaced by the beat schema (minus `onScreenText`).
- `packages/core/src/captions/pages.ts`: caption paging.

### Established Patterns
- Ports/adapters selected by config (`config/default.yaml`, `ELI5_*` env overrides); `.env.example` must list every env var (test-enforced), so add `FAL_KEY`.
- Stage checkpoints with sha256 + schema validation enable resume; new stages (music mix, duration loop) must follow it.
- Tests are hermetic: fakes by default, no network; real-provider tests opt-in.

### Integration Points
- Orchestrator stage order: topic -> script -> factcheck -> tts -> (new: duration check, music mix) -> render -> upload.
- Alerts: Phase 1 logs + non-zero exit; real notifications arrive in Phase 4. Skip/alert conditions here (voice failure, duplicates, low topics) should use the existing notifier port.

</code_context>

<specifics>
## Specific Ideas

- The approved prototype ("Why is the sky blue?", `~/Desktop/TinyBigQuestions-why-is-the-sky-blue-prototype-v4-music.mp4`) is the quality bar for narration style, voice and mix.
- Owner compared Brian, Chris, Eric, Sarah and Daniel; chose Chris. Daniel was too slow (89-94 s for 220 words).
- Captions must show every spoken word; this was a past failure and is a hard rule.

</specifics>

<deferred>
## Deferred Ideas

- LLM-generated topic bank (original CONT-01) — owner prefers adding seeds manually for now.
- Generated music via fal.ai `elevenlabs/music/v2` (tested; "gentle electronic" style approved) — fallback if the YouTube Audio Library route doesn't work, and a candidate for TikTok/Meta music in Phase 6.
- Voice pool / rotation — config keeps the option, unused.
- fal.ai spend cap — not wanted now; cost is logged.

</deferred>

---

*Phase: 02-content-and-voice-quality*
*Context gathered: 2026-12-02*
