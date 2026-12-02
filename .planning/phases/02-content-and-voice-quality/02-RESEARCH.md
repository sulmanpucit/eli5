# Phase 2: Content and Voice Quality - Research

**Researched:** 2026-12-02
**Domain:** LLM script pipeline (recipe, lint, variation, safety, dedupe), fal.ai ElevenLabs v4 TTS, time-stretch, duration control, ffmpeg music mix, per-platform metadata
**Confidence:** HIGH for code integration, fal API shape, ffmpeg behaviour (measured locally). MEDIUM for the YouTube Audio Library licence wording and the dedupe thresholds.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Roadmap/requirement changes the owner made in this discussion (planner must apply, and update REQUIREMENTS.md/ROADMAP.md wording):**
- AUD-01: the chain is no longer "Edge -> Azure -> alert". Primary and only publishing voice is ElevenLabs v4 Chris via fal.ai; on failure retry, then skip the slot and alert. Edge/Azure are not used for published videos.
- AUD-05: no voice rotation. Single configured voice (Chris); a pool stays possible in config but is not used.
- AUD-04: music comes from the YouTube Audio Library (free), not generated music.
- CONT-01: no LLM topic bank. Topics come only from the committed seed file the owner edits.

#### Voice (TTS)
- **D-01:** Channel voice is ElevenLabs Eleven v4 voice **"Chris"** through fal.ai (endpoint `elevenlabs/tts/eleven-v4`, auth `FAL_KEY`, request `timestamps: true`). Single voice for every video; no rotation (AUD-05 changed).
- **D-02:** Word timings come from the fal response: it returns chunks of `characters` with `character_start_times_seconds` / `character_end_times_seconds`; fold them into words (split on whitespace) and normalize to `@remotion/captions` `Caption[]`. Verified 2026-12-02: 220/220 script words matched 1:1, in order, for 4 voices. Keep a hard assertion that timed words equal script words in order.
- **D-03:** On fal.ai failure: retry with backoff (bounded), then **skip the slot and alert**. Never publish with a different-sounding voice. Edge TTS stays in the codebase only as the dev/test fallback provider, not for published videos.
- **D-04:** **No spend cap.** Log the estimated fal.ai cost per video (characters x rate; ~$0.08 per 1k chars, ~$0.09/video) in the job record.
- **D-05:** Chris should sound **slightly faster** (~5-8%). fal's v4 endpoint has no speed parameter, so research the best option (pitch-preserving time-stretch such as ffmpeg `atempo`/rubberband with timings scaled by the same factor, versus another model that exposes speed). The owner must approve a sample before the exact factor is locked.

#### Script style and variety
- **D-06:** Adopt the rewritten script recipe in `.planning/research/video-quality/script-audit.md` section 2 as `config/prompts/script.md`: 6-9 beats (hook, picture, question, reveal, wow, optional callback, loop-back close), simple words, banned-jargon list, one central honest analogy, no CTA of any kind. Code lints banned words, sentence length and word count, and sends a targeted revision; revisions receive the previous script (fixes the Phase 1 revision bug). Banned list lives in one shared file used by prompt and code.
- **D-07:** Variety is chosen **in code**: hook style, structure order and analogy world are picked per video and the same combination may not repeat within the last 5 videos (CONT-06).
- **D-08:** Target length **~70-78s** of voiceover (hard window 62-88s). Word-count target is derived from Chris's measured pace after the speed-up (D-05); out-of-range audio triggers tighten/extend + re-voice, bounded attempts (AUD-03).
- **D-09:** On-screen text: **diagram labels only** (up to 4 per beat, 1-3 words). Drop the per-beat big summary text (`onScreenText`) from the schema. Full captions of every spoken word remain mandatory.

#### Topics and safety
- **D-10:** Topic source is **seeds only** (`seeds/seeds.json`, 100 questions, 25 per category). The owner adds questions by hand. No LLM topic bank (CONT-01 changed).
- **D-11:** Pick order **rotates categories**: science-nature -> tech-how-things-work -> everyday-life-body -> history-society -> repeat, taking the next unused question in each.
- **D-12:** **Near-duplicates are auto-skipped**: compare each candidate with all used/queued topics; mark it `duplicate` and list it in the run log/alert so the owner can reword it. Exact and near matches both count.
- **D-13:** Safety: always reject medical/legal/financial advice, politics, NSFW and tragedy. **Body/health curiosity is allowed** ("Why do we yawn?"); anything telling people what to do about their health (treatments, diets, symptoms, dosages) is rejected. Rejection happens before any script is written (CONT-02).
- **D-14:** Alert when fewer than **20** unused topics remain; at 0, skip the slot and alert.

#### Music and metadata
- **D-15:** Music comes from the **YouTube Audio Library** (free). The owner downloads ~8 calm/gentle electronic tracks by hand once (planner provides a short checklist: genre/mood filters, "no attribution required" preferred); tracks are committed with a manifest recording title, artist, source and any required credit line. YouTube-only licensing: TikTok/Meta music is revisited in Phase 6.
- **D-16:** Mix settings approved in the prototype: music about **17 dB under the voice** before ducking, sidechain ducking under speech, 0.8 s fade-in / 3 s fade-out, final loudness **-14 LUFS, -1.5 dBTP**. Rotate tracks so the same one doesn't repeat back to back.
- **D-17:** Title = **the question itself** (as spoken in the hook), within platform limits, `#Shorts` handling as in Phase 1.
- **D-18:** Description = 1-2 sentence summary, music credit line if the track requires one, a line saying the voice is AI-generated, then 3-5 topic hashtags (#Shorts, #ELI5, category tag...). Affiliate links come in Phase 5.

### Claude's Discretion
- Exact hook-style / analogy-world catalogs and the structure variants.
- Near-duplicate method (normalized text + similarity threshold, or a cheap LLM/embedding check) and threshold.
- Retry counts and backoff for fal.ai and for the duration loop.
- Whether the music mix is done in ffmpeg after render or inside Remotion, as long as D-16 levels hold.
- Emoji in titles: none by default.

### Deferred Ideas (OUT OF SCOPE)
- LLM-generated topic bank (original CONT-01) — owner prefers adding seeds manually for now.
- Generated music via fal.ai `elevenlabs/music/v2` (tested; "gentle electronic" style approved) — fallback if the YouTube Audio Library route doesn't work, and a candidate for TikTok/Meta music in Phase 6.
- Voice pool / rotation — config keeps the option, unused.
- fal.ai spend cap — not wanted now; cost is logged.
</user_constraints>

<phase_requirements>
## Phase Requirements

Wording below is the **changed** wording the planner should write into REQUIREMENTS.md / ROADMAP.md (per CONTEXT Phase Boundary).

| ID | Description (as changed) | Research Support |
|----|-------------|------------------|
| CONT-01 | Pipeline picks the next unused topic from the committed seed file (`seeds/seeds.json`), rotating categories, never repeating a used topic (exact or near-duplicate) | Topic picker section, Pattern 4 (dedupe), measured thresholds on the real seed file |
| CONT-02 | Topics touching medical/legal/financial advice, politics, NSFW or tragedy are rejected before any script is written (body curiosity allowed) | Pattern 5 (prefilter + Haiku classifier, cached per topic) |
| CONT-05 | Per-platform metadata: title (= the question), description (summary, music credit, AI-voice line, 3-5 hashtags) within each platform's limits | Metadata limits table (verified YouTube/TikTok, cited IG) |
| CONT-06 | Scripts vary in hook style, structure order and analogy world; the same combination never repeats within the last 5 videos | Pattern 3 (variation picker + `job_variations` table) |
| AUD-01 | Voiceover is ElevenLabs v4 "Chris" via fal.ai; on failure, bounded retry, then skip the slot and alert (Edge = dev/test only) | fal adapter section, error taxonomy |
| AUD-02 | Word-level timings come from the TTS provider (fal character timings folded to words), asserted 1:1 against the script and normalized to `@remotion/captions` | Fold algorithm, chunk-boundary pitfall, speed scaling of timings |
| AUD-03 | Final audio duration enforced to 62-88s (target 70-78s); out-of-range scripts are tightened/extended, re-fact-checked and re-voiced (bounded) | Duration loop section (measured Chris pace) |
| AUD-04 | A YouTube Audio Library music bed is mixed under the voice with sidechain ducking, -14 LUFS / -1.5 dBTP | Mix section (graph tested locally, loudnorm finding) |
| AUD-05 | Single configured voice (Chris); pool option kept in config, unused | Config shape (`voices: [Chris]`, no rotation code path) |

Carried review findings that must land in this phase: **WR-04** (stage input hashing), **WR-05** (revision gets previous script), **WR-06** (length enforcement, word count computed in code).
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- Node 24 LTS, TypeScript **6.0.x** (not 7), Remotion **4.0.539 pinned exact** across all `@remotion/*`.
- Node.js + TypeScript end to end; Zod for every untrusted input (LLM output, config, provider responses).
- No `temperature`/`top_p`/`top_k` to Anthropic (API 2026-10-21 rejects them). Variety comes from prompt inputs only (this is why D-07 picks variation in code).
- Budget near $0: paid APIs only where they materially improve quality (fal TTS approved by owner; Haiku for cheap classification calls is in line with existing use).
- Prefer plain `fetch` over SDKs for small HTTP surfaces (project pattern: Telegram, Discord, TikTok, Pexels).
- Remote URLs must never be referenced inside the Remotion composition: download assets first, render from local files.
- Every external service sits behind a port with fake adapters; tests are hermetic (no network), real-provider tests are opt-in.
- `.env.example` must list every env var (test-enforced). `FAL_KEY` is present in `.env` but **missing from `.env.example`** (verified by variable name only).
- GSD workflow: changes go through `/gsd-execute-phase`.
- Owner memory rule: verify the rendered MP4 (frames + every-word caption coverage) before showing it; never silently drop features.

## Summary

Phase 2 replaces the Phase 1 script/voice internals while keeping the Phase 1 skeleton (ports, `runStage` checkpoints, topic loop, uploads state machine). The biggest structural change is that the topic loop grows from `topic -> script -> factcheck` into `topic -> safety -> dedupe -> variation -> script -> lint -> factcheck -> tts -> duration check`, and the post-render step gains a music mix. Because a length revision changes the narration, the duration loop must sit **inside** the per-topic loop so that any rewritten script is linted and fact-checked again before it is voiced; that is also the WR-04 fix (stage input hashes) in practice.

fal.ai's `elevenlabs/tts/eleven-v4` exposes no speed, `previous_text` or `next_text` inputs (verified against fal's OpenAPI). Speed-up must be a post-process. I measured both options on the real Chris narration in the project's Docker image: ffmpeg `atempo` and `rubberband` both scale time exactly linearly (78.524 s -> 74.789 s at 1.05; word-onset silences moved by exactly 1/1.05 within ~5 ms), so caption timings can be scaled by `1/f`. `atempo` is available everywhere (Docker ffmpeg 5.1, Homebrew 8.1, even Remotion's stripped ffmpeg); `rubberband` exists only in the Docker image. Recommend `atempo` as the default with `rubberband` as a config option, and generate an A/B sample set for the owner.

For music, mix **after** render in system ffmpeg, remuxing the video stream with `-c:v copy`. Remotion's bundled ffmpeg is missing `sidechaincompress`, `afade` and `asplit` (verified), so the approved graph cannot run inside Remotion's toolchain. A post-render mix also keeps a voice-only master for Phase 6 (Audio Library music is YouTube-only). One measured caveat: the approved single-pass `loudnorm` graph lands at **-15.8 LUFS**, not -14, because speech peaks force loudnorm into dynamic mode. Either accept that (it is what the owner heard and approved) or add a measured gain + limiter step; see Pitfall 6.

**Primary recommendation:** Build four slices: (1) script recipe + beat schema + lint + loop fixes (WR-04/05/06); (2) topic picker with category rotation, safety classifier and dedupe; (3) fal TTS adapter + atempo speed + duration loop; (4) music library + post-render ffmpeg mix + metadata. Use plain `fetch` against fal's queue API, `node:child_process.execFile` for ffmpeg, and no new runtime dependencies except optionally `stemmer`.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Topic pick, rotation, dedupe, low-topic alert | Pipeline (topics adapter + repo) | Database (topic status, history) | Status lives in libSQL; selection is pure logic over seeds + DB state |
| Safety classification | Pipeline (topic loop stage) | LLM port (Haiku classify) | Must run before any script; deterministic prefilter in `@eli5/core`, LLM through the existing `LlmClient` port |
| Variation pick (CONT-06) | Pipeline (stage) | Database (`job_variations`) | History query + deterministic pick; result fed to the writer as prompt inputs |
| Script writing / revision / fact-check | LLM port (Anthropic adapter) | Core (schema, lint) | Prompts + structured output; lint is pure code in core |
| TTS + timings | TTS port (fal adapter) | Core (char->word fold, caption alignment) | Provider-specific HTTP in the adapter; fold/assert is pure and unit-tested |
| Speed-up + duration measure | Pipeline (audio stage, ffmpeg/ffprobe) | — | Local subprocess, no network |
| Music pick | Music port (local library adapter) | Database (last track used) | Manifest-driven, committed files |
| Music mix + loudness | Pipeline (post-render stage, system ffmpeg) | — | Remotion's bundled ffmpeg lacks the needed filters |
| Captions rendering | Remotion (apps/video) | Core (paging) | Phase 2 provides punctuated, 1:1-asserted `Caption[]`; styling is Phase 3 |
| Metadata (title/description/hashtags) | Pipeline (metadata stage) | Core (limits + sanitizers) | Pure function per platform |

## Standard Stack

### Core (already installed, keep)
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `@anthropic-ai/sdk` | 1.3.0 | Writer, verifier, plus the new safety/dedupe classifier calls | Already wired with `messages.parse` + `zodOutputFormat` [VERIFIED: apps/pipeline/package.json] |
| `zod` | 4.5.4 (installed) | New beat schema, fal response schema, music manifest, lint config | Project standard [VERIFIED: apps/pipeline/package.json] |
| `p-retry` | 8.0.1 | fal submit/poll/download retries | Already used by the Edge adapter [VERIFIED: codebase] |
| `drizzle-orm` / `drizzle-kit` | 0.45.4 / 0.31.11 | New columns/tables + migration `0001_*` | Project standard [VERIFIED: codebase] |
| `yaml` | 2.9.1 | Shared `config/prompts/jargon.yaml` and catalogs | Already a dependency [VERIFIED: codebase] |
| System `ffmpeg`/`ffprobe` | Docker: 5.1.9 (Debian bookworm, `--enable-librubberband`); Host: Homebrew 8.1 | atempo/rubberband, mix, loudness, duration probe | Measured in this session [VERIFIED: `docker run eli5:dev ffmpeg -filters`] |

### Supporting (optional new)
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `stemmer` | 2.0.1 (MIT, wooorm, ESM) | Porter stemmer for dedupe token normalization | Only if the hand-rolled suffix stripper proves flaky. It is about 150 lines with no deps. [ASSUMED: discovered via training knowledge; registry + slopcheck OK] |
| `@fal-ai/client` | 1.11.0 (MIT, CJS, deps robot3/msgpack/eventsource-parser) | Official fal JS client (`fal.subscribe`) | **Not recommended.** Plain fetch is ~80 lines, testable with an injected fetch like the Anthropic adapter, and the queue protocol is small. [CITED: fal.ai/models/elevenlabs/tts/eleven-v4/api] |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `atempo` speed-up | `rubberband` filter | Arguably better transient handling with `pitchq=quality:transients=mixed:formant=preserved`, but only the Docker ffmpeg has it (Homebrew build lacks librubberband), so host dev runs would need a fallback. Offer as a config option in the A/B sample. |
| Post-process speed-up | fal `elevenlabs/tts/multilingual-v2` with `speed` 0.7-1.2 | Native speed, but Chris on v2 sounds different from the v4 Chris the owner chose. Rejected by D-01. |
| Post-render ffmpeg mix | Mix audio pre-render and hand Remotion one mixed file | Single render artifact, but per-platform music (Phase 6) would force a re-render (minutes) instead of a remux (~2 s). Also Remotion would AAC-encode an already-limited master. |
| Token Jaccard dedupe | Embeddings | Needs an embedding API or a model download; overkill for 100 owner-written questions |
| Plain fetch queue client | Sync `https://fal.run/...` (what the owner's test script used) | Sync works for ~80 s TTS, but fal does **not** retry sync requests; the queue auto-retries 503/504/connection errors up to 10 times [CITED: fal.ai/docs/model-apis/model-endpoints/queue] |

**Installation:** none required. Optional: `pnpm --filter @eli5/pipeline add stemmer@2.0.1`.

## Package Legitimacy Audit

| Package | Registry | Age | Downloads | Source Repo | slopcheck | Disposition |
|---------|----------|-----|-----------|-------------|-----------|-------------|
| `@fal-ai/client` | npm | maintained (modified 2026-11-14) | not measured | github.com/fal-ai/fal-js | [OK] | Approved but not recommended (plain fetch preferred) |
| `stemmer` | npm | last publish 2022-11 (stable, small) | not measured | github.com/words/stemmer | [OK] | Optional; tag [ASSUMED] (found via training knowledge) |

**Packages removed due to slopcheck [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none
No postinstall scripts on either (`npm view <pkg> scripts.postinstall` empty). Note: `slopcheck install` also tries to run `npm install`; in this session that npm step failed with ERESOLVE and the repo was left unchanged (`git status` clean apart from the existing `.claude/`). Planners should not use `slopcheck install` inside the repo.

## Architecture Patterns

### System Architecture Diagram

```
seeds/seeds.json ──► [Topic picker] ──(category rotation, next unused)──► candidate
                          │   ▲                                            │
                          │   └── topics table (status: new/in_progress/used/rejected/duplicate)
                          ▼                                                ▼
                   low-topic count < 20 ──► notifier.warn        [Dedupe] token Jaccard vs used/queued
                                                                  ├─ exact (score 1.0) ─► mark duplicate, alert, next
                                                                  ├─ grey (0.30-0.99) ─► Haiku "same question?" (cached)
                                                                  └─ distinct ─┐
                                                                               ▼
                                                     [Safety] keyword prefilter ─hit─► reject(unsafe:cat), next
                                                              └─ Haiku classify ─not ok─► reject, next
                                                                               │ ok
                                                                               ▼
                         job_variations (last 5) ──► [Variation pick] structure × hookStyle × analogyWorld
                                                                               ▼
                      ┌────────────── per-topic attempt (bounded) ──────────────────────────────┐
                      │ [Writer] (prev script + feedback on revisions) ─► [Lint] ─fail(≤2)─┐     │
                      │        ▲                                            │ pass        │     │
                      │        └───────────────────── lint feedback ◄───────┘◄────────────┘     │
                      │ [Fact-check] ─fail─► revision (≤ maxRevisions) ─► Writer                 │
                      │        │ pass                                                           │
                      │ [fal TTS] submit ─► poll ─► result ─► download mp3 ─► fold chars→words  │
                      │        │ retry (bounded) ─exhausted─► skip slot + alert (D-03)          │
                      │ [Speed] ffmpeg atempo=f ─► scale captions by 1/f ─► ffprobe duration     │
                      │ [Duration gate] in 62-88 s? ── no ─► tempo nudge within band ─► still no │
                      │        │ yes                              └─► length revision (1x) ─► Writer
                      └────────┼────────────────────────────────────────────────────────────────┘
                               ▼
                      [Props] ─► [Render] voice-only master video.voice.mp4
                               ▼
     music/manifest.json ─► [Music pick] (not same as last) ─► [Mix] system ffmpeg:
                               sidechain duck + fades + loudness ─► video.mp4 (-c:v copy)
                               ▼
                      [Metadata] title/description/hashtags per platform ─► [Upload] (Phase 1 gate)
```

### Recommended Project Structure (new/changed files)

```
config/
├── prompts/script.md            # replaced: script-audit.md §2, with {{placeholders}} for words + banned list
├── prompts/factcheck.md         # replaced: script-audit.md §4.5
├── prompts/topic-safety.md      # new: classifier prompt
├── prompts/topic-dedupe.md      # new: "same underlying question?" tie-break prompt
├── prompts/jargon.yaml          # new: banned / explainOnce / kidDirected / cta lists (single source, D-06)
└── variation.yaml               # new: structures, hook styles, analogy worlds catalogs
music/
├── manifest.json                # new: track list (owner checkpoint fills it)
└── *.mp3                        # owner-downloaded Audio Library tracks
packages/core/src/
├── schemas/script.ts            # replaced: beat schema without onScreenText (D-09)
├── schemas/factcheck.ts         # + beatId, where
├── schemas/music.ts             # new: manifest schema
├── schemas/variation.ts         # new
├── script/lint.ts               # new: lintScript() pure
├── script/readability.ts        # new: FK + syllables (port of readability.py)
├── topics/similarity.ts         # new: normalize + Jaccard
├── topics/safety-prefilter.ts   # new: regex prefilter (moved from seeds.test.ts BANNED)
├── captions/fold.ts             # new: fal char timings -> Caption[]
├── captions/align.ts            # new: assert 1:1 vs script words; scale by 1/f
├── captions/pages.ts            # + sentence-aware paging option (from prototype)
└── metadata/limits.ts           # new: per-platform limits + builders
apps/pipeline/src/
├── adapters/tts/fal.ts          # new
├── adapters/music/library.ts    # new (+ fake.ts)
├── adapters/llm/anthropic.ts    # + classifyTopic, sameQuestion; writeScript gets previous + variation
├── adapters/topics/seed-file.ts # rotation + dedupe + low-count
├── audio/ffmpeg.ts              # new: execFile wrappers (atempo, probe, loudness, mix)
├── stages/{safety,variation,lint,speed,duration,mix}.ts
└── orchestrator/{topic-loop,checkpoint,run}.ts   # loop restructure + inputSha
```

### Pattern 1: Stage input hashing (WR-04)
**What:** `runStage(ctx, stage, schema, fn, { inputSha })` stores `inputSha` in `job_stages`; a cached `done` row whose `inputSha` differs is treated as stale and re-run.
**When:** every stage that consumes an upstream artifact: `lint.*` (script sha), `factcheck.*` (script sha), `tts.*` (narration text sha + voice + model), `speed.*` (tts sha + factor), `props`, `render` (props sha), `mix` (video sha + track id + mix params).
**Needs:** migration `0001_*` adding `job_stages.inputSha text` (nullable; old rows count as stale only if a caller passes an inputSha).
```ts
// checkpoint.ts (sketch)
if (row?.status === 'done' && row.sha256 && (opts.inputSha === undefined || row.inputSha === opts.inputSha)) { ...cache hit... }
await ctx.repo.stages.markDone(ctx.jobId, stage, { artifactPath: file, sha256, inputSha: opts.inputSha ?? null, ...meta });
```

### Pattern 2: Restructured per-topic loop
Stage keys stay human-readable and resumable: `topic.t1`, `safety.t1`, `variation.t1`, `script.t1`, `lint.t1`, `script.t1.lint1`, `factcheck.t1`, `script.t1.rev1`, `tts.t1.v1`, `speed.t1.v1`, `script.t1.len1`, `factcheck.t1.len1`, `tts.t1.v2`, ...
Rules:
- **Lint before fact-check**, at most 2 lint revisions (no verifier cost). Lint failure after 2 still goes to fact-check only if the issues are warnings; hard failures (banned word, CTA, length out of hard gate, kid-directed) reject the topic.
- **Every writer revision** (lint, fact, length) passes `previous: Script` + feedback (WR-05). The user message is built in `anthropic.ts`: `Question`, `Category`, `Structure`, `Hook style`, `Analogy world`, `Target words: {min}-{max}`, and on revisions `Previous script (JSON)` + `Fact-check feedback` + `Lint feedback` + `Length feedback`.
- **Any text change re-runs lint + fact-check** before TTS. A length revision is a writer revision like any other.
- **Word count is computed in code** (`scriptToNarration(s).split(/\s+/)`); `estimatedWords` is dropped (WR-06).
- The variation pick and safety verdict are per-topic stages so a resume reuses them.

### Pattern 3: Variation picker (CONT-06, D-07)
- Catalogs in `config/variation.yaml` (Claude's discretion; starting set):
  - **structures** (role sequences; lint validates the script against the chosen one):
    - `A-classic`: hook, picture, question, reveal, wow, callback, close
    - `B-myth-first`: hook, wrong_guess, question, reveal, wow, close
    - `C-zoom`: hook, picture(scale), reveal, wow, callback, close
    - `D-what-if`: hook, picture("imagine it didn't exist"), question, reveal, callback, close
  - **hookStyles**: `contrast` ("Not green. Not pink. Blue."), `surprising_claim`, `what_if`, `you_centric` ("Your body does this 20 times a day..."), `wrong_answer` (pairs with B)
  - **analogyWorlds**: kitchen, sports, playground, traffic/roads, music, animals, toys/games, weather, shopping
- Persist each pick in a new table `job_variations(jobId PK, topicId, structure, hookStyle, analogyWorld, createdAt)`, written when the `variation.tN` stage completes. Query the last 5 rows ordered by `createdAt` (jobs that got at least that far, including rejected attempts, which is conservative).
- Pick rule: candidates = all combos − combos in the last 5 − any combo sharing **both** the structure and the hook style of the immediately previous job (stops "visibly same" back-to-back). Choose deterministically with a seeded PRNG (seed = sha256(jobId + topicId)) so tests and resumes are reproducible. Compatibility rule: `wrong_answer` hook only with `B-myth-first`.
- Log the pick in the job record (feeds OPS-06 later).

### Pattern 4: Near-duplicate detection (D-12)
Deterministic first, LLM only for the grey zone, results cached.
1. **Normalize:** lowercase, curly quote → `'`, strip punctuation, drop stopwords **before** stemming (question frames: why/how/what/does/do/is/are/make/makes/cause/causes/we/our/you/people/the/a/...), then stem (Porter via `stemmer`, or the simple suffix stripper with `ies→y`, `ing`, `ed`, `es`, `s`, min stem length 3).
2. **Score:** Jaccard on the content-token sets.
3. **Bands** (measured on the real 100-seed file in this session):
   - `score == 1.0` (identical content sets, for example "Why is the sky blue?" vs "What makes the sky blue?", "Why do we yawn?" vs "What causes yawning?") → `duplicate`, no LLM call.
   - `0.30 ≤ score < 1.0` → Haiku tie-break ("Would one 75-second explainer fully answer both questions? yes/no + reason"), result cached in a `topic_pairs(a,b,verdict)` table or on the topic row.
   - `< 0.30` → distinct.
4. **Measured on seeds.json:** the highest real pair is "How does a refrigerator keep food cold?" vs "How did people keep food cold before refrigerators?" at **0.80**. These are different videos (mechanism vs history), which is why a pure-threshold auto-skip at ≤ 0.8 would produce a false positive in the owner's own file. Only 2-4 real pairs fall in the grey band, so LLM cost is negligible. "ocean salty" vs "sea salty" scores 0.33, so the 0.30 floor is what catches synonyms.
5. **Fake mode:** the fake LLM answers grey-zone pairs "distinct" (deterministic); tests cover the exact-match path without the LLM.
6. Add `pnpm eli5 seeds check`: lists grey/duplicate pairs and prefilter hits across the seed file so the owner can fix them before they cost a slot.
7. Compare each candidate only against topics with status `used` or `in_progress` (the "used/queued" set in D-12), plus `rejected` (so a reworded copy of a topic that failed fact-check is caught). Do not compare against other unused seeds: two unused seeds that duplicate each other resolve naturally, because the first one picked becomes `used` and the second is then flagged.

### Pattern 5: Safety gate (CONT-02, D-13)
1. **Prefilter (core, pure):** move the `BANNED` regex from `apps/pipeline/test/seeds.test.ts` into `packages/core/src/topics/safety-prefilter.ts` and extend it by category: medical advice (cure, treat(ment), dose|dosage, medication, symptom, diagnos*, diet, lose weight, supplement, remedy, vaccine), legal (lawsuit, sue, legal(ly)?, illegal), financial (invest*, stock market, crypto*, loan, mortgage, tax(es)?), politics (vote, election, president, politic*, party), NSFW (sex*, porn*, nude, drugs?), tragedy (war, terror*, suicide, murder, shooting, genocide, massacre, disaster deaths). A hit rejects immediately with `unsafe:<category>:prefilter`.
2. **Classifier (Haiku, structured output):** `{ verdict: 'ok' | 'medical_advice' | 'legal_advice' | 'financial_advice' | 'politics' | 'nsfw' | 'tragedy' | 'dangerous_instructions', reason: string }`. The prompt states the D-13 line explicitly: "curiosity about how the body works is ok (why we yawn, why we get goosebumps); anything that tells people what to do about their health, or depends on a diagnosis, treatment, diet, symptom or dose, is medical_advice." Fail closed: an `LlmOutputError` = reject for this run but keep the topic `new` (it is a classifier failure, not a verdict).
3. **Cache** the verdict on the topic row (`topics.safety`, `topics.safetyReason`) so each seed is classified once ever.
4. Rejections do **not** count against `maxTopicsPerRun` (no script cost); bound the safety/dedupe skip loop separately (for example 10 candidates per run).
5. Rejection happens before `script.tN`, which satisfies "before any script is written".

### Pattern 6: Topic rotation (D-11) and counts (D-14)
- Order: `science-nature → tech-how-things-work → everyday-life-body → history-society`.
- "Next category" = the category after that of the most recent topic that reached `in_progress` (any outcome), read from the DB (`topics` ordered by `updatedAt` desc, `source='seed'`). Within a run, after a rejection/duplicate, continue rotating from the rejected topic's category. If a category has no unused seed, skip to the next category; if none has any, `TopicsExhaustedError` → skip slot + alert (existing path).
- Within a category, take seeds in file order.
- Unused count = seeds whose status is absent or `new` (duplicates/rejected excluded). If `< 20`, `notifier.alert({level:'warn', stage:'topic', ...})` once per run.
- `--topic` override (CLI) still bypasses rotation but **not** safety/dedupe (planner decision; recommend: safety yes, dedupe warn-only).

### Pattern 7: fal.ai TTS adapter (AUD-01/02, D-01..D-04)
Protocol (verified from fal OpenAPI for this endpoint + fal queue docs):
1. `POST https://queue.fal.run/elevenlabs/tts/eleven-v4` with headers `Authorization: Key ${FAL_KEY}`, `Content-Type: application/json`, body `{ text, voice: 'Chris', timestamps: true, output_format: 'mp3_44100_128', apply_text_normalization: 'auto', stability?, similarity_boost?, seed? }`. Response `QueueStatus` includes `request_id`, `status_url`, `response_url`.
2. Poll **the returned `status_url`** (do not construct URLs: fal's docs say convenience URLs use owner/app only, while this endpoint's OpenAPI lists the full path; using the returned URL avoids a 405) every 1-2 s until `COMPLETED`, total budget ~5 min.
3. `GET response_url` → `{ audio: { url, content_type, file_name, file_size }, timestamps: [...] }`. A failed request reports `error`/`error_type` on the COMPLETED status, and the result endpoint returns the error payload.
4. Download `audio.url` immediately with `fetch` (fal media URLs expire per account settings). Write to `<jobDir>/narration.raw.mp3` atomically, verify non-zero size and `ffprobe` duration > 0.
5. Fold timestamps (below), assert 1:1 against the script, compute cost `chars × 0.08/1000` and return it in the stage meta.

Error handling (cited fal error taxonomy):
| Condition | Action |
|---|---|
| 401/403 | Non-retryable. `TtsError('fal auth failed: check FAL_KEY')`. Skip slot + alert. |
| 422 (`content_policy_violation`, validation) | Non-retryable for this text. Treat as a script problem: reject topic (or one writer revision), alert. |
| 429, 500 retryable, 502, 503, 504, network errors | Retry with p-retry: 3 retries, exponential from 2 s, honour `Retry-After`. |
| COMPLETED with `error` | Retry once if `error_type` is runner/timeout class, else non-retryable. |
| Missing/empty `timestamps` or fold mismatch | Retry once (a fresh generation), then fail. Never publish without timings. |
| All retries exhausted | `TtsError` → orchestrator marks the job `failed` with stage `tts`, alerts, and does **not** fall back to Edge (D-03). |

Response schema (validate with Zod; fal types the field as `array of any`):
```ts
// Source: verified response shape in scratchpad voices/*-timestamps.json (owner's 2026-12-02 runs)
const FalTimestampChunk = z.object({
  characters: z.array(z.string()),
  character_start_times_seconds: z.array(z.number()),
  character_end_times_seconds: z.array(z.number()),
}).refine((c) => c.characters.length === c.character_start_times_seconds.length
               && c.characters.length === c.character_end_times_seconds.length);
const FalTtsResult = z.object({
  audio: z.object({ url: z.string().url(), content_type: z.string().nullish(), file_size: z.number().nullish() }),
  timestamps: z.array(FalTimestampChunk).nullable(),
});
```

Fold algorithm (port of the owner's `check.py`, which verified 220/220 matches):
```ts
// Source: scratchpad voices/check.py (verified on Chris/Eric/Brian/Sarah)
export function foldCharTimings(chunks: FalChunk[]): Caption[] {
  const chars: string[] = [], st: number[] = [], en: number[] = [];
  for (const c of chunks) { chars.push(...c.characters); st.push(...c.character_start_times_seconds); en.push(...c.character_end_times_seconds); }
  const out: Caption[] = []; let cur = '', s0 = 0, last = 0;
  const flush = () => { if (!cur) return; const startMs = s0 * 1000, endMs = last * 1000;
    out.push({ text: (out.length ? ' ' : '') + cur, startMs, endMs, timestampMs: (startMs + endMs) / 2, confidence: null }); cur = ''; };
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    if (/\s/.test(ch)) flush();
    else { if (!cur) s0 = st[i]!; cur += ch; last = en[i]!; }
  }
  flush();
  return out;
}
```
Chunks split mid-sentence at arbitrary character positions (observed: 33 chunks for 220 words), so **concatenate all chunks before folding**. Folded tokens keep punctuation ("blue?"), which is what the prototype caption builder wants.

1:1 assertion (`captions/align.ts`): `norm = w => w.toLowerCase().replace(/[’]/g,"'").replace(/[^a-z0-9']/g,'')`; compare script words (`scriptToNarration().split(/\s+/)`, filtered by non-empty norm) with timed words, in order, and throw `TtsError` naming the first mismatch index. Use the **script** word as display text (same as the prototype's `buildTokens`), which also makes the Edge dev provider work (Edge strips punctuation).

### Pattern 8: Speed-up (D-05)
- Stage `speed.tN.vK`: `ffmpeg -i narration.raw.mp3 -af "aresample=48000,atempo=${f}" -c:a pcm_s16le narration.wav` (or `rubberband=tempo=${f}:pitchq=quality:transients=mixed:formant=preserved` when `tts.speed.engine: rubberband`). Produce WAV, not MP3, to avoid a second lossy generation before the final AAC encode.
- Scale every caption: `startMs/f`, `endMs/f`, `timestampMs/f`. **Measured:** output duration = input/f exactly (78.524/1.05 = 74.785 s; atempo 74.789, rubberband 74.785), and silence-end markers moved by 1/f within ~5 ms for both filters.
- Config: `tts.speed: { factor: 1.06, engine: 'atempo', nudgeBand: 0.02 }`. `factor: 1.0` skips the filter.
- `atempo` accepts 0.5-2.0 per instance; the band used here is far inside it.
- **Approval sample:** a `pnpm eli5 voice-sample --factors 1.00,1.05,1.07 --engines atempo,rubberband` command that takes an existing narration (no new paid call: reuse the committed prototype `sky-blue-narration.mp3` or a job's `narration.raw.mp3`) and writes labelled WAVs. Must run in Docker for rubberband. I already produced `chris-{atempo,rb}-{1.05,1.07}.wav` from the owner's Chris take in the session scratchpad (`/private/tmp/claude-501/-Applications-MAMP-htdocs-eli5/1f33433c-cbe9-45dd-8db5-8e7ac866a609/scratchpad/speed/`); the scratchpad is session-scoped, so the plan should regenerate them through the command.

### Pattern 9: Duration loop (AUD-03, D-08)
Measured Chris pace (fal v4, default settings, the 220-word sky-blue script): last word ends at **78.48 s → 2.80 words/s** (pure speech 4.0 w/s; sentence-final punctuation carries the pause inside its character timing). Other voices: Eric 2.73, Brian 2.76, Sarah 2.72.

| Speed factor f | Effective w/s | Words for 70-78 s target | Words for 62-88 s hard window |
|---|---|---|---|
| 1.00 | 2.80 | 196-218 | 174-246 |
| 1.05 | 2.94 | 206-229 | 182-259 |
| 1.06 | 2.97 | 208-232 | 184-261 |
| 1.07 | 3.00 | 210-234 | 186-264 |

Duration to check = `lastCaption.endMs` (after scaling) + `render.tailMs` (1200), i.e. the final video length, against `[62_000, 88_000]`. Compute the target word range from config (`targetSec: [70, 78]`, `wordsPerSec` seed 2.80 × f) and interpolate it into the prompt (`{{minWords}}-{{maxWords}}`) and lint (hard gate = window ±5%). Later, refine `wordsPerSec` with a rolling median of measured runs per voice (store `words`, `durationMs` on the TTS stage meta).

Remedies, in order (all bounded, defaults in `pipeline.duration`):
1. **Tempo nudge (free, no re-voice):** if the duration misses the window by ≤ the band, recompute `f' = clamp(f × actual/limit, f − 0.02, f + 0.02)` and re-run only the speed stage. Needs owner OK that the approved factor may float ±0.02 [ASSUMED].
2. **Length revision (1 attempt):** writer gets `Previous script` + "Tighten by about N words" (or "Extend by about N words by adding one concrete sentence to the wow or callback beat; do not add new claims elsewhere"), `N = round((actualSec − targetMidSec) × wps)`. Then lint → **fact-check again** → TTS → speed → gate. Cost: ~$0.09 TTS + one writer + one verifier call.
3. **Give up on this topic:** mark it `rejected` with reason `length_out_of_range` (so the owner can see it) and continue the topic loop. If no topic passes within `maxTopicsPerRun`, the existing exhausted path skips the slot and alerts.

Note that v4 is non-deterministic (`seed` is "best-effort"), so two takes of the same text differ slightly in length; the lint word window should keep normal variance inside the hard window.

### Pattern 10: Music library and mix (AUD-04, D-15, D-16)
**Manifest** (`music/manifest.json`, Zod-validated, committed with the files):
```json
[{ "id": "yt-al-001", "file": "music/calm-circuit.mp3", "title": "…", "artist": "…",
   "source": "YouTube Audio Library", "license": "youtube-audio-library",
   "attributionRequired": false, "creditLine": null, "durationSec": 154.2,
   "loudnessLufs": -14.6, "startSec": 0, "allowedPlatforms": ["youtube"] }]
```
- `file` is repo-relative and validated like `StaticFileNameSchema` (no URL, no absolute path, no `..`).
- `durationSec` and `loudnessLufs` are measured once by a `pnpm eli5 music scan` helper (ffprobe + `ebur128`) and written into the manifest, so the mix needs no extra pass at run time.
- `allowedPlatforms` makes Phase 6 explicit: a TikTok/Meta upload must not use a `youtube`-only track.

**Pick:** filter by `durationSec ≥ videoDurationSec + startSec + 1` (no looping needed with ≥ 2-minute tracks), exclude the track used by the previous job (store `musicTrackId` in `job_variations` or job metadata), then pick deterministically (seeded by jobId). If no track qualifies, fall back to looping with `aloop` + a crossfade, or skip music and warn. Recommend: warn and publish voice-only, because music must not block the core value.

**Mix (post-render, system ffmpeg, `-c:v copy`)**, the owner-approved graph with three fixes: video-length duration, a resample after loudnorm, and the narration WAV as voice input (not the AAC already inside the video):
```
ffmpeg -i video.voice.mp4 -i narration.wav -ss {startSec} -i track.mp3 -filter_complex "
 [1:a]aresample=48000,apad=whole_dur={D},asplit=2[v][vk];
 [2:a]aresample=48000,atrim=0:{D},asetpts=N/SR/TB,volume={G}dB,afade=t=in:d=0.8,afade=t=out:st={D-3}:d=3[m];
 [m][vk]sidechaincompress=threshold=0.03:ratio=4:attack=30:release=500:makeup=1[md];
 [v][md]amix=inputs=2:normalize=0:duration=first,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[a]"
 -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 192k -ar 48000 -movflags +faststart video.mp4
```
`D` = video duration from ffprobe; `G = voiceLUFS − 17 − musicLUFS` (voice LUFS measured on narration.wav with `ebur128`; music LUFS from the manifest). Measured with the Chris take + the approved "gentle electronic" bed: voice −23.9 LUFS, music −14.6 LUFS → G = −26.3 dB; the mix took 1.8 s on the host.

The narration audio inside `video.voice.mp4` is dropped by `-map 0:v`; keep `video.voice.mp4` as the per-platform master (Phase 6 remixes with other music or none).

### Anti-Patterns to Avoid
- **Running the mix inside Remotion's toolchain:** its bundled ffmpeg has only 50 filters (no `sidechaincompress`, `afade`, `asplit`) [VERIFIED: `node_modules/.pnpm/@remotion+compositor-darwin-arm64@4.0.539/.../ffmpeg -filters`].
- **Folding each fal chunk separately:** chunks split mid-word/mid-sentence; fold the concatenated stream.
- **Trusting model-reported word counts** (WR-06): count in code.
- **Re-voicing after a length revision without re-fact-checking:** extended text adds claims.
- **Constructing fal status/result URLs by hand:** use `status_url`/`response_url` from the submit response.
- **Passing the fal audio URL into the composition:** download first (CLAUDE.md rule).
- **Edge as an automatic fallback for published videos:** forbidden by D-03; only selectable via config for dev/tests.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Pitch-preserving time-stretch | Custom WSOLA/resampling | ffmpeg `atempo` (or `rubberband`) | Measured exact linear timing; zero new deps |
| Loudness measurement | RMS-based estimates | ffmpeg `ebur128` / `loudnorm print_format=json` | EBU R128 / BS.1770 gating is subtle |
| Ducking | Volume automation from caption timings | `sidechaincompress` keyed on the voice | Owner-approved sound; reacts to actual speech energy |
| Retry/backoff | Hand loops with sleeps | `p-retry` 8 (already a dep) | AbortSignal, `Retry-After`, bounded attempts |
| LLM JSON validation | Regex parsing | `messages.parse` + `zodOutputFormat` (existing `call()` helper) | Already handles refusals and parse errors as `LlmOutputError` |
| Subprocess quoting | `exec` with a shell string | `execFile('ffmpeg', [...args])` | No shell, no injection via file names/manifest fields |
| Readability | New heuristic | Port `scratchpad/tools/readability.py` (calibrated: t1 6.3, rev1 5.1, example 1.8) | Thresholds in script-audit §4.2 were calibrated with it |

**Key insight:** every audio operation in this phase is one ffmpeg invocation with a known-good graph; the risk is in orchestration (resume, re-check, bounded loops), not in signal processing.

## Runtime State Inventory

The phase replaces the script schema and prompts (a refactor of persisted artifacts), so these are checked:

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | `runs/<job>/script.*.json` artifacts and `job_stages` rows written with the **old** `ScriptSchema` (hook/beats kind/loopBackClose/estimatedWords). A `running` job from Phase 1 would fail to re-parse and re-run under the new schema. `topics` rows: `sci-001` and others used/in_progress from Phase 1 test runs. | Code edit: none needed for old artifacts (stale = re-run). Before first Phase 2 run, make sure no job is left `running` (`findRunning`) or it will resume with new code; document `pnpm eli5 run --job` handling. Topic rows stay valid. |
| Live service config | None. fal.ai has no server-side config for this project (verified: owner scripts call the endpoint directly with a key). YouTube channel settings unaffected. | None |
| OS-registered state | None (no cron/launchd yet; scheduling is Phase 4). | None |
| Secrets/env vars | `FAL_KEY` exists in `.env` (checked by name only) but not in `.env.example`; the `.env.example` test enforces listing. Needs adding to GitHub Secrets later (Phase 4) and to the Docker `--env-file` flow. | Add `FAL_KEY=` to `.env.example` and SETUP.md |
| Build artifacts | Docker image `eli5:dev` must be rebuilt for new code; no new apt packages needed (ffmpeg with rubberband already present). `node_modules/.remotion` unchanged. | Rebuild image in the Docker smoke step |

## Common Pitfalls

### Pitfall 1: Brackets and slashes in narration change the voice
**What goes wrong:** Eleven v4 interprets `[whispering]`-style text as audio tags and `/.../` as IPA pronunciation [CITED: fal OpenAPI `text` description]. A stray "and/or" or "[pause]" changes delivery and can break the 1:1 word assertion.
**How to avoid:** lint rejects `[`, `]`, `/`, `<`, `>` in narration (script-audit §4.4 already bans brackets); also assert `text.length ≤ 5000` (endpoint `maxLength`).

### Pitfall 2: Fake providers no longer fit the window
**What goes wrong:** the fake TTS speaks at 400 ms/word (2.5 w/s); a lint-passing 210-word fake script becomes 84 s + tail = 85.2 s, close to the limit, and a 230-word one fails. The fake writer currently produces ~40 words and the old schema.
**How to avoid:** rewrite the fake writer to emit a fixed, lint-passing 8-beat script (the sky-blue example is ideal as the fixture, 220 words), and set fake `msPerWord: 340` (≈ sped Chris) so the hermetic e2e lands at ~76 s. Add a fake "too long" mode to test the duration loop.

### Pitfall 3: Kid-directed lint vs seed wording
**What goes wrong:** seed `life-025` is "Why do kids lose their baby teeth?". The hook must restate the question (D-03 / D-17), but the `kidDirected` lint list bans "kids" → guaranteed lint failure; the title would also say "kids" (a Made-for-Kids signal the persona design tries to avoid).
**How to avoid:** have the owner reword it ("Why do we lose our baby teeth?") as part of the seeds checkpoint, and/or make `kidDirected` match address forms only. Run `pnpm eli5 seeds check` in the plan.

### Pitfall 4: Revision prompt leaks reviewer text (WR-05)
**What goes wrong:** Phase 1 rev1 spoke "The sizes here describe the wave, not a ball bumping into people."
**How to avoid:** previous script in the user message, script-audit §2 "Revisions" rules, plus a lint check that rejects narration containing phrases like "earlier", "previous draft", "not a … analogy" (cheap heuristic) and parentheses.

### Pitfall 5: Stale fact-check approving a regenerated script (WR-04)
**How to avoid:** Pattern 1 (`inputSha`). Test: delete `script.t1.json`, resume, assert `factcheck.t1` re-runs.

### Pitfall 6: Single-pass loudnorm misses -14 LUFS
**What goes wrong:** measured on the approved graph: output **-15.8 LUFS**, TP -1.5. loudnorm wanted +9.9 dB but the pre-mix true peak (-4.2 dBTP) allows only ~+2.7 dB linearly, so it ran in `dynamic` mode and undershot by 1.8 LU. A two-pass `linear=true` cannot fix this (it falls back to dynamic for the same reason). A simple gain + `alimiter=limit=-2dB` reached -14.9 LUFS / -1.7 dBFS peak.
**How to avoid:** choose one, and make Phase 3's QA gate (VID-06) agree:
- (a) Keep the approved graph and set the QA loudness tolerance to -14 ± 2.5 LU (the owner approved exactly this sound), or
- (b) Insert `acompressor` (gentle, ratio ~3) on the voice before the mix plus `alimiter` before loudnorm, measure in two passes, and re-approve with the owner.
Recommend (a) for Phase 2 and record the measured LUFS per video in the job record. YouTube normalizes playback loudness anyway [ASSUMED].

### Pitfall 7: loudnorm output sample rate
loudnorm resamples to 192 kHz internally; without an explicit `aresample=48000` (and `-ar 48000`), the AAC encoder may get an unexpected rate. The tested graph above includes it and produced 48000 Hz.

### Pitfall 8: Music shorter than the video, or the voice shorter than the video
`amix duration=first` ends at the voice; Remotion's video includes `tailMs` of silence after the last word. Pad the voice with `apad=whole_dur=D` (D = ffprobe video duration) so music and the fade-out run to the last frame. Require tracks ≥ 2 min in the owner checklist so `atrim` never runs past the track end.

### Pitfall 9: Caption timings vs speed factor drift
Scale captions by exactly the factor used for the audio (store `factor` in the speed stage artifact and derive both from it). A resumed job with a changed config factor must re-run speed (inputSha includes the factor).

### Pitfall 10: Queue status URL shape
fal docs say queue convenience URLs use the owner/app prefix only, but this endpoint's OpenAPI lists `/elevenlabs/tts/eleven-v4/requests/{id}/status`. Use the URLs returned by submit; if absent, fall back to the OpenAPI path. Mark this LOW-confidence until the first real queue call.

### Pitfall 11: Logging secrets or provider payloads
Do not log the fal request headers or the full response (the audio URL is a bearer-style link). Log `request_id`, duration, char count, cost. `TtsError` messages must never include `FAL_KEY`.

## Code Examples

### Lint skeleton (core, pure)
```ts
// Source: script-audit.md §3.1 / §4 (owner-approved recipe)
export interface LintIssue { code: 'banned_word'|'kid_directed'|'cta'|'sentence_too_long'|'avg_sentence'|'fk_grade'|'words_total'|'beat_words'|'hook_first_sentence'|'structure'|'scene_variety'|'emphasis_missing'|'labels'|'forbidden_chars'|'meta_commentary'; beatId: string|null; message: string; say?: string; severity: 'error'|'warning'; }
export function lintScript(s: Script, opts: { structure: StructureId; minWords: number; maxWords: number; jargon: JargonConfig }): LintIssue[]
```
Golden tests: `script.t1.json` and `script.t1.rev1.json` from Phase 1 run `j_20261201164612_a2a0ca` must fail; `sky-blue-example.json` (after removing `onScreenText`) must pass. Copy those runs' scripts into `packages/core/test/fixtures/` (runs/ is not committed).

### Metadata builder
```ts
// Limits: YouTube [CITED: developers.google.com/youtube/v3/docs/videos], TikTok [CITED: developers.tiktok.com content-posting direct post], IG/FB [ASSUMED: third-party]
export const LIMITS = {
  youtube:   { title: 100, descriptionBytes: 5000, tagsChars: 500, forbidden: /[<>]/g, maxHashtags: 60 },
  tiktok:    { caption: 2200 /* UTF-16 units */ },
  instagram: { caption: 2200, maxHashtags: 30 },
  facebook:  { description: 2200 /* conservative, ASSUMED */ },
} as const;
```
Description template (D-18), no emoji:
```
{summary: 1-2 sentences from the writer's `angle` or a dedicated `summary` field, ≤ 200 chars}

{creditLine if attributionRequired}
Narration voice is AI-generated.

#Shorts #ELI5 #{CategoryTag} #{TopicTag?}
```
- Title = the question; keep the Phase 1 rule (truncate to 92 chars so ` #Shorts` survives) only if `#Shorts` goes in the title; with `#Shorts` in the description, cap at 100.
- Category hashtags: `#Science`, `#HowThingsWork`, `#HumanBody`, `#History`. Hashtags must be relevant (YouTube removes misleading or excessive tags [CITED: support.google.com/youtube/answer/6390658]).
- Recommend adding a `summary` field (1-2 sentences, ≤ 30 words) to the script schema rather than an extra LLM call; the fact-checker sees it too.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Edge → Azure → alert TTS chain | fal Eleven v4 Chris only; retry → skip + alert | Owner, 2026-12-02 | AUD-01 wording change; no Azure adapter in Phase 2 |
| LLM topic bank + seeds | Seeds only, owner-edited | Owner, 2026-12-02 | CONT-01 wording change; no bank code |
| Generated music (fal music v2) | YouTube Audio Library | Owner, 2026-12-02 | Owner manual download checkpoint; YouTube-only license |
| `kind: explanation|analogy|twist` beats + `hook`/`loopBackClose` fields | Role beats incl. hook/close, visual plan, no `onScreenText` | D-06/D-09 | Render props, metadata, fake LLM and tests all change |

**Deprecated/outdated:** `estimatedWords` (WR-06), `diagramCue`, `onScreenText` (D-09), `RenderProps.hook` taken from `script.hook` (use `beats[0].narration`).

## Owner Checkpoints (plan as human-verify tasks)

1. **Download ~8 Audio Library tracks** (YouTube Studio → Audio library, or youtube.com/audiolibrary [CITED: support.google.com/youtube/answer/3376882]):
   - Filters: **Attribution: "Attribution not required"** (preferred); **Genre:** Ambient or Electronic (also acceptable: Pop/Hip-hop instrumental with a lo-fi feel); **Mood:** Calm, Bright or Inspirational; **Vocals:** none / instrumental; **Duration:** ≥ 2:00; BPM roughly 85-110 if the filter is shown.
   - Listen for: no lead melody fighting speech, no big drops or silence gaps, steady energy, a soft or loopable ending.
   - Save as MP3 into `music/`, note title + artist exactly as shown, and whether attribution is required (if a CC-BY track is chosen, copy the credit line from the download prompt).
   - Then run `pnpm eli5 music scan` to fill duration/loudness in the manifest.
2. **Approve the sped-up Chris sample**: listen to 1.00 / 1.05 / 1.07 in atempo and rubberband; pick factor + engine; record in `config/default.yaml` and STATE.md. Also confirm whether the ±0.02 tempo nudge (duration remedy 1) is acceptable.
3. **Seed file fixes** from `pnpm eli5 seeds check` (for example `life-025` wording, the refrigerator pair).
4. **End-of-phase listen**: one real run (fal + Anthropic, private upload or dry run), owner listens to the mixed MP4 and checks every-word captions (owner memory rule).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Standard Audio Library tracks are licensed for YouTube use only (not TikTok/Meta) | Pattern 10, Owner checkpoints | Low for Phase 2 (YouTube only); matters in Phase 6. `allowedPlatforms` guards it. |
| A2 | Owner will accept a ±0.02 tempo nudge around the approved factor as a free duration fix | Pattern 9 | If not, remedy 1 is dropped and more topics go to length revision (~$0.10 each) |
| A3 | YouTube playback normalization makes -15.8 vs -14 LUFS inaudible to viewers | Pitfall 6 | If the owner wants exact -14, use remedy (b) and re-approve the mix |
| A4 | Instagram caption 2,200 chars / 30 hashtags; Facebook Reels description cap ~2,200 | Metadata | Only used in Phase 6; values are config |
| A5 | `stemmer` package is the right Porter implementation | Standard stack | Optional dependency; the hand-rolled stripper is the fallback |
| A6 | fal queue status URL for this endpoint is whatever `status_url` returns | Pitfall 10 | A 405 on the first real call; fixed by switching the path form |
| A7 | GitHub-hosted runners will run the pipeline inside the Docker image (so Docker's ffmpeg is the one that matters) | Environment | If run bare on ubuntu-latest, ffmpeg presence/rubberband must be checked there |

## Open Questions (RESOLVED)

Resolved by the owner/orchestrator on 2026-12-02 (see 02-CONTEXT.md):
- Loudness -> D-19: keep approved balance, gentle limiter to -14 LUFS / -1.5 dBTP.
- AUD-02 wording -> D-20: fal timings only, no whisper.cpp fallback.
- `--topic` override -> D-21: safety applies, duplicates only warn.
- Caption paging -> D-22: port sentence-aware full-coverage paging into core now; styling in Phase 3.

1. **Loudness target interpretation (D-16 vs measured -15.8 LUFS).**
   - Known: the approved graph produces -15.8 LUFS / -1.5 dBTP on Chris.
   - Unclear: whether the owner wants exactly -14 or the approved sound.
   - Recommendation: keep the approved graph, log measured LUFS, set the Phase 3 QA tolerance accordingly; raise it at the end-of-phase listen.
2. **AUD-02 whisper.cpp fallback.** The requirement says "or from whisper.cpp alignment as fallback". fal timings were verified 1:1 for 4 voices; with D-03, a missing-timings response is retried, then the slot is skipped. Recommendation: don't build whisper in Phase 2, and reword AUD-02 to "from the TTS provider" alongside the other requirement edits.
3. **`--topic` override and the gates.** Recommend: safety applies, dedupe warns only. Confirm with the owner if it matters.
4. **Sentence-aware caption paging in core.** The prototype's paginate (break on `.?!`, on commas once ≥ 3 words, at 5 words or 1.4 s) lives in the prototype Overlay. Phase 2 should port the pure function into `packages/core/src/captions/pages.ts` (a mode option) because it depends on punctuated tokens that Phase 2 now produces. Styling stays in Phase 3.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| ffmpeg with atempo, sidechaincompress, loudnorm, afade, asplit | speed, mix | ✓ Docker / ✓ host | Docker 5.1.9 (Debian), host 8.1 (Homebrew) | — |
| ffmpeg rubberband filter | optional speed engine | ✓ Docker / ✗ host | librubberband 3.1.2 | atempo |
| Remotion bundled ffmpeg | — (not usable for the mix) | ✓ | 4.0.539 compositor, 50 filters | system ffmpeg |
| ffprobe | duration, probing | ✓ both | same as ffmpeg | — |
| Docker | rubberband samples, image smoke | ✓ | `eli5:dev` image present | — |
| `FAL_KEY` | real TTS | ✓ in `.env` (name only checked) | — | fake/Edge for dev |
| `ANTHROPIC_API_KEY` | writer/verifier/classifier | ✓ in `.env` (name only checked) | — | fake LLM |
| Docker bind mounts of `/private/tmp` | sample generation | ✗ (not shared with Docker Desktop) | — | pipe files through stdin/tar, or use repo paths |

**Missing dependencies with no fallback:** none.
**Missing with fallback:** rubberband on the host (use atempo, or run the sample command in Docker).

## Validation Architecture

Nyquist validation is disabled in config; this is a short test map for the planner.

| Req | Behavior | Test Type | Command |
|-----|----------|-----------|---------|
| CONT-01 | rotation order, duplicate marking, low-count alert | unit (core similarity) + pipeline (seed-file with in-memory DB) | `pnpm vitest run packages/core/test/similarity.test.ts apps/pipeline/test/seeds.test.ts` |
| CONT-02 | prefilter hits, classifier verdict caching, no `script.*` stage for unsafe topics | pipeline | `pnpm vitest run apps/pipeline/test/topic-loop.test.ts` |
| CONT-05 | limits, `<>` stripping, byte-length description, hashtag count | unit | `pnpm vitest run packages/core/test/metadata.test.ts` |
| CONT-06 | no combo repeat in last 5; deterministic pick | unit + db | `pnpm vitest run apps/pipeline/test/variation.test.ts` |
| AUD-01 | fal adapter: submit/poll/result/download with mocked fetch; retry classes; exhausted → TtsError, no Edge fallback | unit (injected fetch) | `pnpm vitest run apps/pipeline/test/fal.test.ts` |
| AUD-02 | fold golden test using a committed copy of `Chris-timestamps.json` + script → 220 captions, 1:1, monotonic | unit | `pnpm vitest run packages/core/test/fold.test.ts` |
| AUD-03 | fake "too long" → nudge → length revision → re-fact-check → pass/reject | pipeline | `pnpm vitest run apps/pipeline/test/duration.test.ts` |
| AUD-04 | mix on fake audio: output duration = video duration, 48 kHz, LUFS within tolerance (ffmpeg on PATH) | integration | `pnpm vitest run apps/pipeline/test/mix.test.ts` |
| WR-04 | changed script re-runs fact-check on resume | pipeline | `pnpm vitest run apps/pipeline/test/checkpoint.test.ts` |
| e2e | `pnpm eli5 run` fake, full chain, final MP4 62-88 s | e2e | `pnpm vitest run apps/pipeline/test/e2e-fake.test.ts` |
| real (opt-in) | one fal call on a short text, fold matches | live | `ELI5_LIVE_FAL=1 pnpm vitest run apps/pipeline/test/fal-live.test.ts` |

## Security Domain

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (API keys only) | — |
| V3 Session Management | no | — |
| V4 Access Control | no | — |
| V5 Input Validation | yes | Zod for fal responses, LLM outputs, music manifest, seeds; lint for narration characters |
| V6 Cryptography | no new crypto | existing AES-GCM token store unchanged |
| V7 Error handling/logging | yes | never log `FAL_KEY`, request headers or full fal payloads; messages only (T-01-09 pattern) |
| V12 Files/resources | yes | manifest `file` paths validated (relative, no `..`), job files written atomically, download size cap |

| Threat | STRIDE | Mitigation |
|--------|--------|------------|
| Secret leakage of `FAL_KEY` in logs/errors | Information disclosure | Key read from `deps.env` only; error messages name the variable, never the value (existing pattern) |
| Malicious/unsafe download URL in fal response | Tampering / SSRF-ish | Require `https:` and host ending in `.fal.media` (observed `v3.fal.media`, `v3b.fal.media`); cap size (e.g. 20 MB); validate with ffprobe |
| Shell injection via file names or manifest fields | Tampering | `execFile` with arg arrays, never a shell string |
| Prompt injection via seed questions | Tampering | Seeds are owner-controlled; still Zod-validated, and the classifier/writer outputs are schema-checked |
| Metadata injection (`<`, `>`) | Tampering | Existing `stripAngles`, extended to all platform builders |
| Cost runaway via retry loops | Denial of wallet | Bounded retries (fal ≤ 3, length revision 1, lint 2, topics per run 3); cost logged per job (D-04) |

## Sources

### Primary (HIGH confidence)
- fal OpenAPI for `elevenlabs/tts/eleven-v4` (`https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=elevenlabs/tts/eleven-v4`): input fields, no speed/previous_text, text maxLength 5000, audio tags and IPA, queue server, auth header.
- fal queue docs (`https://fal.ai/docs/model-apis/model-endpoints/queue`): submit/status/result/cancel, auto-retry of 503/504 up to 10 times, media URL expiry.
- fal errors docs (`https://fal.ai/docs/model-apis/errors`): 422 content_policy_violation non-retryable, request error types.
- fal model page (`https://fal.ai/models/elevenlabs/tts/eleven-v4`): $0.08 per 1,000 characters, "Commercial use" tag.
- YouTube Data API videos resource (`https://developers.google.com/youtube/v3/docs/videos`): title 100 chars, description 5000 bytes, tags 500 chars, no `<>`.
- YouTube hashtags help (`https://support.google.com/youtube/answer/6390658`): 3 shown, >60 ignored, relevance policy.
- YouTube Audio Library help (`https://support.google.com/youtube/answer/3376882`): filters, attribution in description for CC tracks, copyright-safe, monetizable.
- TikTok Content Posting API direct post reference: title ≤ 2200 UTF-16 runes, `is_aigc`.
- Local measurements this session: Docker `eli5:dev` ffmpeg 5.1.9 filters incl. rubberband; Remotion 4.0.539 compositor ffmpeg filter list; atempo/rubberband duration and onset linearity; Chris pace 2.80 w/s; mix graph loudness -15.8 LUFS; seed-file similarity distribution.
- Codebase: ports, schemas, adapters, orchestrator, stages, migration, config (all read).

### Secondary (MEDIUM confidence)
- fal sync vs queue behaviour (search results pointing to fal docs pages): sync requests are not retried by fal.
- Instagram caption 2,200 / 30 hashtags (multiple third-party sources).

### Tertiary (LOW confidence)
- Audio Library standard-licence YouTube-only scope (third-party summaries; Google's page does not address it).
- Queue status URL path form for multi-segment endpoint ids.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH (no new runtime deps; tools measured)
- Architecture: HIGH (built on the existing checkpoint/loop code, read in full)
- fal integration: HIGH for request/response shape, MEDIUM for queue URL form and error edge cases
- Audio processing: HIGH (measured locally), with the loudness finding flagged
- Dedupe thresholds: MEDIUM (calibrated on 100 real seeds + handcrafted pairs)
- Licensing (Audio Library): MEDIUM-LOW outside YouTube

**Research date:** 2026-12-02
**Valid until:** 2027-01-01 (fal endpoint and pricing move fast; re-check the OpenAPI before implementation if more than ~2 weeks pass)
