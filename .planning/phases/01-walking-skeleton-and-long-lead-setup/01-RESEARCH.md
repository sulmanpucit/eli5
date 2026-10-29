# Phase 1: Walking Skeleton and Long-Lead Setup - Research

**Researched:** 2026-10-29
**Domain:** Node 24 / TypeScript pnpm monorepo, programmatic Remotion rendering, Anthropic structured output, Edge-TTS word timings, libSQL/drizzle state, Google OAuth + YouTube upload, Docker runtime
**Confidence:** HIGH for stack and integration mechanics (most were run live in a scratch workspace this session). MEDIUM for platform-approval paperwork (TikTok/Meta).

## Summary

The riskiest integration was checked end to end in a throwaway workspace on 2026-10-29. That workspace used pnpm 12.16.1, Node 24, a `@eli5/core` package exporting TS source with a zod `RenderPropsSchema`, an `apps/video` Remotion 4.0.539 project, and an `apps/pipeline` that calls `bundle()` → `selectComposition()` → `renderMedia()` through `tsx`. Steps that were run:

- Real `msedge-tts` WordBoundary metadata converted to `Caption[]` and rendered with `createTikTokStyleCaptions()` word highlighting plus `@remotion/media` `<Audio>`, producing a valid 1080x1920 H.264/AAC MP4.
- The same render inside a `node:24-bookworm-slim` image built from the Debian Chrome-deps list.
- A pure-TS synthetic WAV (no ffmpeg) working as the fake-adapter audio.
- libSQL `:memory:` and `file:` URLs with drizzle.

So the plan can rely on all of these without a spike.

Five findings change what the planner would otherwise write:

1. **`pnpm pipeline run` cannot work literally.** pnpm 11 and later ship a built-in `pnpm pipeline` command that shadows a root `pipeline` script (verified on pnpm 11.28.9 and 12.16.1). `pnpm run pipeline run` works, and so does any non-colliding script name such as `pnpm eli5 run`.
2. **pnpm 12 fails install by default** (`ERR_PNPM_IGNORED_BUILDS`, `strictDepBuilds: true`) until `allowBuilds: { esbuild: true }` is in `pnpm-workspace.yaml`.
3. **Remotion 4.0.539 pins `zod@4.5.4` exactly** (its Studio and `@remotion/media` depend on it). Pin zod to `4.5.4` workspace-wide, not 4.6.x as CLAUDE.md says, so the shared RenderProps schema is a single zod instance.
4. **Meta does not require app review** for an app that only publishes to accounts you own or manage (Standard Access). "Submit Meta app review" becomes "create the Meta app, connect your own accounts in Standard Access, and verify one publish in dev mode". **TikTok's Direct Post audit requires a demonstrated consent UX** (privacy dropdown with no default, interaction toggles, disclosure, preview). Without the Phase 6 consent page (SET-03), the audit submission is likely to be rejected.
5. **Docker Desktop on this Mac refuses bind mounts from `/Applications/MAMP/htdocs/...`** (verified: "mounts denied"). Docker parity runs must use named volumes, or the operator must add the path to Docker Desktop's File Sharing.

**Primary recommendation:** Build a three-package pnpm workspace (`packages/core` with schemas, ports and TS source; `apps/video` with Remotion; `apps/pipeline` with CLI, stages, adapters and the DB). Use file-artifact checkpoints plus a `job_stages` table in libSQL, and fake adapters for every port so that `pnpm run pipeline run` produces a watchable MP4 with zero keys. Then switch the LLM/TTS/uploader adapters through config.

## Project Constraints (from CLAUDE.md)

- Node.js + TypeScript end to end; Remotion for rendering. Node **24.x LTS**, TypeScript **6.0.x** (not 7.x, because typescript-eslint 8.72 peer-requires `<6.1.0`), `tsx` 4.23.x.
- All `remotion` and `@remotion/*` packages pinned to the **exact same version, 4.0.539** (`-E`).
- Default LLM `claude-haiku-5-5` (writer); verifier `claude-sonnet-5-5`. Model ids live in config. **Never send `temperature` / `top_p` / `top_k`** (API version 2026-10-21 returns 400). Get variety from prompts.
- No OpenAI TTS provider. Edge-TTS (`msedge-tts` 2.1.1) is the default; Azure and ElevenLabs come later.
- Use `@googleapis/youtube` (not the `googleapis` monolith) + `google-auth-library` 11.3.x.
- State: Turso/libSQL via `@libsql/client` 0.18 + `drizzle-orm` 0.45.4 / `drizzle-kit` 0.31.x; `file:` URL for local/tests.
- Use plain `fetch` for simple HTTP. Use `p-retry`, `pino`, `execa`, `yaml`.
- Use `@remotion/media` `<Audio>/<Video>` (recommended tags). Download assets first; **no remote URLs inside the composition**.
- Never use `@remotion/lambda`. Docker base `node:24-bookworm-slim` (Debian; **not Alpine**). Bookworm uses `libasound2` (not `libasound2t64`).
- Google OAuth consent screen must be **"In production"** before minting the refresh token.
- YouTube: send `status.selfDeclaredMadeForKids: false` and `status.containsSyntheticMedia` (CLAUDE.md says `true`; see Open Question 4), plus `#Shorts`.
- Vitest 5 for tests; mock all HTTP.
- GSD workflow enforcement: file changes happen inside GSD commands (the executor is already inside one).

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

#### Channel identity & voice
- **D-01:** The channel name is a **placeholder config value** (e.g. `channel.name`) used everywhere: metadata, setup guide, consent text. The operator decides the real name before creating accounts. The setup guide must flag "pick final channel name" as step 0.
- **D-02:** Narrator persona is a **"smart friend"**: casual, warm, confident, light humor, written for an adult/general audience. Avoid kid-directed phrasing (it supports `selfDeclaredMadeForKids=false` and avoids a "Made for Kids" classification).
- **D-03:** Every video **opens with a question hook**: the seed question itself (or a punchier rewording) in the first ~2s, spoken and shown on screen.
- **D-04:** Videos end with a **loop-back ending**: the last line flows naturally back into the opening question/hook to encourage rewatches. No spoken "follow for more" CTA.

#### Topic niche & first seeds
- **D-05:** Subject areas: **Science & nature, Tech & how things work, Everyday life & body, History & society.** Seeds must avoid medical advice, politics and other unsafe categories, even before the Phase 2 safety filter exists. "Everyday life & body" is framed as curiosity, not health advice.
- **D-06:** Claude generates **~100 seed questions** into a committed, operator-editable `seeds.json` (roughly balanced across the 4 categories, each tagged with its category).
- **D-07:** Seeds are phrased as **ELI5-style questions** ("Why is the sky blue?"). The question doubles as the on-screen hook.
- **D-08:** Phase 1 picks the **next unused seed** in file order and records it as used/in-progress in Turso. (Claude may add a dev-only `--topic` override for local testing.)

#### Fact-check strictness
- **D-09:** The verifier (`claude-sonnet-5-5`) extracts each factual claim and labels it (e.g. `accurate` / `oversimplified-but-fair` / `misleading` / `false`). **Any `misleading` or `false` claim rejects the script.** `oversimplified-but-fair` is acceptable for ELI5.
- **D-10:** On rejection, the writer gets **one revision** using the verifier's feedback, and the revised script is checked again. If it still fails, move to the next topic.
- **D-11:** At most **3 topics per run**. If all fail, the run stops, raises an alert (Phase 1 logs it and the CLI exits non-zero; real notifications come in Phase 4), and the slot is skipped. **An unchecked script is never posted.**
- **D-12:** Topics that fail fact-check are marked **`rejected` with the verifier's reason** stored, and are never auto-retried.

#### Skeleton video look
- **D-13:** Background is a **slowly animated gradient** with **a title card showing the question** at the start. No external assets in Phase 1.
- **D-14:** Captions use **bold word-highlight**: 3–5 words on screen, the current word in an accent color, positioned center/lower-third (inside platform safe zones), driven by word timings in `@remotion/captions` format.
- **D-15:** Phase 1 YouTube uploads are **private**. Visibility is a config value defaulting to `private`. After upload, read back the API-reported `privacyStatus` and log it (this addresses the research flag about unverified apps).

### Claude's Discretion
- Color palette and font: Claude picks a clean, high-contrast palette and a bold sans font (e.g. Inter/Montserrat, bundled in the Docker image). Values live in a config/theme object so Phase 3 can vary them.
- TTS voice choice from the Edge-TTS catalog: a natural English voice that fits the smart-friend persona.
- Script JSON schema details, beyond needing slots for hook, explanation, analogy, diagram-scene cues (unused until Phase 3) and loop-back close.
- How checkpoints are stored (DB rows vs local files plus DB pointers).
- Repo layout, CLI flags, logging format.

### Deferred Ideas (OUT OF SCOPE)
- Choosing the final channel name: an operator decision before account creation (setup guide step 0), not a code task.
- Rotating hook types (question vs surprising fact): Phase 2 variation engine (CONT-06).

Also out of scope for this phase (from CONTEXT.md domain): topic bank/dedupe beyond "next unused seed", safety filter, TTS fallback chain, the 62–88s enforcement loop, music, voice rotation, diagrams, stock footage, themes, thumbnails, QA gate, scheduled cron, retries/notifications, TikTok/Meta uploaders.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| FND-01 | One CLI command runs the full pipeline with fake adapters, no keys | Verified: synthetic WAV + fake word timings render to a valid MP4 (Code Examples §Fake TTS). The CLI name collides with pnpm ≥11 (Pitfall 1); use `pnpm run pipeline run`. |
| FND-02 | Every external service behind an interface; implementation chosen in config | Ports + composition root pattern (Architecture Pattern 1); config schema with discriminated `provider` fields. |
| FND-03 | Stage checkpoints; resume without redoing paid steps | Artifact-file + `job_stages` row pattern (Pattern 2); resume = pick the non-terminal job first. |
| FND-04 | State in Turso (libSQL), `file:` for dev/tests | Verified `@libsql/client` 0.18 + drizzle 0.45.4 with `:memory:` and `file:` URLs; programmatic `migrate()` from `drizzle-orm/libsql/migrator`. |
| FND-05 | OAuth tokens AES-GCM encrypted in DB; auto refresh | `node:crypto` AES-256-GCM (Code Examples); `OAuth2Client` `'tokens'` event persists refreshed credentials (verified in type defs). |
| FND-06 | Dry-run + kill switch with one flip | Env-overridable config flags, checked at run start and immediately before each upload call (Pattern 4). |
| FND-07 | Docker image (Node 24, Chrome Headless Shell, fonts) runs the same locally/CI/VPS | Verified Dockerfile on `node:24-bookworm-slim` (arm64) rendered the composition; Mac bind-mount restriction documented. |
| CONT-03 | `claude-haiku-5-5` writes a structured script | `client.messages.parse()` + `zodOutputFormat()` from `@anthropic-ai/sdk/helpers/zod` (verified in SDK 1.3.0 types). |
| CONT-04 | `claude-sonnet-5-5` fact-checks each claim; bounded retries | Claim-label schema; code (not the LLM) computes pass/fail per D-09; loop per D-10/D-11/D-12. |
| VID-01 | 1080x1920 H.264 with word-synced animated captions | Verified: `calculateMetadata` duration from props, `createTikTokStyleCaptions` pages, highlighted active token. |
| PUB-01 | YouTube upload, `selfDeclaredMadeForKids=false`, configured visibility | `@googleapis/youtube` `videos.insert` (multipart upload in this client); docs confirm `privacyStatus` **defaults to public**, so always set it. Read back with `videos.list part=status`. |
| SET-01 | Setup guide (Google "In production", TikTok audit, Meta, Turso, bots, secrets) | Setup Guide Content section, including corrections for Meta (no review needed) and TikTok (audit needs consent UX). |
| SET-02 | Local OAuth helper CLI storing encrypted tokens | Loopback `http://127.0.0.1:<random port>` + PKCE (`generateCodeVerifierAsync`), Desktop client type; OOB is dead. |
</phase_requirements>

## Architectural Responsibility Map

This is a batch CLI with no web tiers. The tiers below are the pipeline's internal layers.

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Schemas (Script, FactCheck, Caption, RenderProps, config) | `packages/core` | — | Single contract shared by pipeline and Remotion Studio; no runtime SDK deps |
| Port interfaces (LlmClient, TtsProvider, TopicSource, Publisher, TokenStore, Notifier) | `packages/core/ports` | — | Stages depend only on ports |
| Adapters (Anthropic, Edge-TTS, YouTube, fakes, console notifier) | `apps/pipeline/adapters` | — | All SDK specifics stay behind the port boundary |
| Orchestration, topic loop, checkpoints, dry-run/kill switch | `apps/pipeline/orchestrator` | DB | Owns control flow and budgets |
| Persistent state (topics, jobs, stages, uploads, tokens) | libSQL (Turso / `file:`) | job dir artifacts | DB holds pointers + status; large artifacts on disk |
| Video composition (gradient, title card, captions, audio) | `apps/video` (Remotion, runs in headless Chrome) | — | Pure function of `RenderProps`; no network |
| Rendering orchestration (`bundle`/`renderMedia`) | `apps/pipeline/stages/render` | `apps/video` | Node side drives Chrome; composition is passive |
| OAuth consent | `apps/pipeline/scripts/oauth` (host only) | DB (encrypted) | Needs a browser + loopback; never in CI/Docker |
| Runtime parity | Docker image | — | Same image locally, Actions, VPS |

## Standard Stack

All versions verified with `npm view` on 2026-10-29.

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| Node.js | 24.x (image ships 24.22.2; host has nvm 24.11.1) | Runtime | LTS, matches CLAUDE.md; vitest 5 needs `^22.12 \|\| ^24` [VERIFIED: npm registry + docker image] |
| pnpm | 12.16.1 (pin via `packageManager`) | Workspace manager | Latest; but see Pitfalls 1–2 [VERIFIED: npm registry, tested] |
| TypeScript | 6.0.3 | Typecheck only (tsx runs code) | CLAUDE.md pin; TS 6.0 changed defaults (Pitfall 6) [VERIFIED: npm registry] |
| tsx | 4.23.15 | Run TS directly | Handles workspace TS-source packages [VERIFIED: tested] |
| remotion, @remotion/bundler, @remotion/renderer, @remotion/captions, @remotion/media, @remotion/cli, @remotion/fonts | 4.0.539 exact | Composition + programmatic render + Studio + local fonts | Only mature React video renderer [VERIFIED: tested render] |
| react / react-dom | 19.3.1 | Remotion peer | Remotion peer `>=16.8` [VERIFIED: npm registry] |
| zod | **4.5.4 exact** | All schemas | Remotion 4.0.539 pins zod 4.5.4 (`@remotion/studio`, `@remotion/media` deps; `remotion add zod` table) [VERIFIED: package-info.js in @remotion/studio-shared] |
| @anthropic-ai/sdk | 1.3.0 | LLM calls with `messages.parse` + `zodOutputFormat` | Official; sends `anthropic-version: 2026-10-21` [VERIFIED: installed SDK source] |
| msedge-tts | 2.1.1 | Default TTS with WordBoundary | Verified live: Offset/Duration in 100-ns ticks [VERIFIED: live call] |
| @googleapis/youtube | 40.0.2 | `videos.insert`, `videos.list` | Per-API package; has `containsSyntheticMedia` in `Schema$VideoStatus` [VERIFIED: type defs] |
| google-auth-library | 11.3.2 | OAuth2Client, PKCE, `'tokens'` event | Official [VERIFIED: type defs] |
| @libsql/client | 0.18.0 | Turso / `file:` / `:memory:` | [VERIFIED: tested] |
| drizzle-orm / drizzle-kit | 0.45.4 / 0.31.11 | Schema + migrations (`dialect: 'turso'`) | [CITED: orm.drizzle.team/docs/get-started/turso-new] |

### Supporting
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| yaml | 2.9.1 | `config/default.yaml` | Config file parsed then zod-validated |
| pino (+ pino-pretty dev) | 10.4.0 / 13.0.0 | Structured logs | Always; add a redact list for tokens |
| p-retry | 8.0.1 | Backoff for network calls | Wrap LLM/TTS/YouTube calls (bounded) |
| commander | 15.0.0 | CLI subcommands (`run`, `oauth youtube`, `db migrate`, `seed`) | Optional; plain `parseArgs` from `node:util` also works |
| vitest | 5.0.5 | Tests (`test.projects`) | Unit + integration with fakes |
| @types/node | 24.19.2 | Node types (must be listed in `types` under TS 6) | Always |

Not needed in Phase 1: `execa` / `ffmpeg-static` (use `node:child_process` for a single ffprobe call, or none at all), `@remotion/google-fonts` (use local fonts instead, see Pitfall 8), `@remotion/install-whisper-cpp` (Phase 2).

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Multipart upload via `@googleapis/youtube` | Hand-rolled resumable protocol (`uploadType=resumable`, `Content-Range`) via `OAuth2Client.request()` | Resumable survives mid-upload network drops but is ~80 lines of custom code. A 75 s 1080p Short is ~10–30 MB, so multipart is fine for Phase 1. Revisit in Phase 4 alongside reconcile. |
| `messages.parse` + `zodOutputFormat` | Forced single tool call (`tool_choice: {type:'tool'}`) | Both work; `parse` gives `parsed_output` already zod-validated. Use `parse`. |
| Local font files via `@remotion/fonts` | `@remotion/google-fonts` | google-fonts fetches from fonts.gstatic.com at render time, which is a network dependency (CLAUDE.md forbids remote URLs in the composition) |
| `pnpm run pipeline run` | Pin pnpm 9.x (no `pipeline` builtin) | Keeps the literal command but pins an older pnpm major; not recommended |

**Installation (per workspace package):**
```bash
# root
pnpm add -Dw typescript@6.0.3 tsx@4.23.15 vitest@5.0.5 @types/node@24.19.2
# packages/core
pnpm --filter @eli5/core add zod@4.5.4
# apps/video
pnpm --filter @eli5/video add -E remotion@4.0.539 @remotion/captions@4.0.539 @remotion/media@4.0.539 @remotion/fonts@4.0.539 @remotion/cli@4.0.539 react@19.3.1 react-dom@19.3.1 zod@4.5.4 "@eli5/core@workspace:*"
pnpm --filter @eli5/video add -D @types/react@19.3.0
# apps/pipeline
pnpm --filter @eli5/pipeline add -E @remotion/bundler@4.0.539 @remotion/renderer@4.0.539
pnpm --filter @eli5/pipeline add @anthropic-ai/sdk@1.3.0 msedge-tts@2.1.1 @googleapis/youtube@40.0.2 google-auth-library@11.3.2 @libsql/client@0.18.0 drizzle-orm@0.45.4 yaml@2.9.1 pino@10.4.0 p-retry@8.0.1 zod@4.5.4 "@eli5/core@workspace:*" "@eli5/video@workspace:*"
pnpm --filter @eli5/pipeline add -D drizzle-kit@0.31.11 pino-pretty@13.0.0
```

## Package Legitimacy Audit

slopcheck ran (`slopcheck scan` over a manifest of every recommended package, 27 packages).

| Package | Registry | Age | Source Repo | slopcheck | Disposition |
|---------|----------|-----|-------------|-----------|-------------|
| remotion + @remotion/* (bundler, renderer, captions, media, cli, fonts, google-fonts) | npm | years | github.com/remotion-dev/remotion | [OK] | Approved |
| @anthropic-ai/sdk | npm | years | github.com/anthropics/anthropic-sdk-typescript | [OK] | Approved |
| zod | npm | years | github.com/colinhacks/zod | [OK] | Approved |
| msedge-tts | npm | since 2021-06, updated 2026-10-25 | github.com/Migushthe2nd/MsEdgeTTS | [OK] | Approved (unofficial service, see Pitfall 9) |
| @googleapis/youtube, google-auth-library | npm | years | github.com/googleapis/google-api-nodejs-client | [OK] | Approved |
| @libsql/client, drizzle-orm, drizzle-kit | npm | years | tursodatabase/libsql-client-ts, drizzle-team/drizzle-orm | [OK] | Approved |
| pino, pino-pretty, p-retry, yaml, commander, react, react-dom, typescript, tsx, @types/* | npm | years | well-known | [OK] | Approved |
| vitest | npm | years | github.com/vitest-dev/vitest | [SUS] (name-similarity heuristic: "close to 'vite'") | **Approved: false positive.** It is the official Vitest project (repo verified via `npm view vitest repository.url`) and is named in CLAUDE.md. No checkpoint needed. |

**Install scripts:** none of the direct deps have `postinstall`. The transitive `esbuild` runs `node install.js`, which pnpm 12 must explicitly allow (Pitfall 2).
**Packages removed due to [SLOP]:** none.
**Packages flagged [SUS]:** vitest (false positive, as above).

## Architecture Patterns

### System Architecture Diagram

```
 operator ──> `pnpm run pipeline run [--dry-run] [--topic "..."] [--job <id>]`
                 │
                 v
   load config (config/default.yaml + env overrides) ──zod──> AppConfig
                 │
                 v
   composition root: build adapters per config ──> {topics, llm, tts, renderer, publisher, tokens, notifier}
                 │                                   (fake | anthropic | edge | youtube | console)
                 v
   DB (libSQL: file:/Turso) ── migrate() ── resume?  (job with status=running) ──yes──> reuse jobId + dir
                 │ no
                 v
 ┌──────────── topic attempt loop (max 3 topics, D-11) ─────────────────────────────┐
 │ next unused seed (seeds.json order) ─> mark topic in_progress                     │
 │   └─> [script]  haiku writes Script JSON   ── checkpoint script.json              │
 │   └─> [factcheck] sonnet labels claims ── code computes verdict ── checkpoint     │
 │         fail? ─> [script rev1] with feedback ─> [factcheck rev1]                   │
 │                 fail again? ─> topic=rejected(reason) ─> next topic                │
 └───────── all 3 fail ─> log alert, exit code 2 (no video) ─────────────────────────┘
                 │ pass
                 v
   [tts] Edge/fake: narration.(mp3|wav) + words.json ── checkpoint
                 v
   [captions] words -> Caption[] (leading-space rule) ── checkpoint captions.json
                 v
   [props] build RenderProps (zod) ── checkpoint props.json
                 v
   [render] copy static assets + narration into runs/<job>/public
            bundle(publicDir) ─> selectComposition ─> renderMedia ─> video.mp4 ── checkpoint
                 v
   publish gate: kill switch? ──yes──> upload=blocked, exit 0 with warning
                 │ dry-run? ──yes──> upload=skipped_dry_run, done
                 v
   [upload] TokenStore.decrypt ─> OAuth2Client(refresh) ─> videos.insert(private, MFK=false)
            write uploads.status=uploading BEFORE call; posted+remote_id AFTER
                 v
   videos.list(part=status) ─> log privacyStatus / madeForKids ─> job=published
```

### Recommended Project Structure
```
eli5/
├── package.json              # packageManager pnpm@12.16.1, engines node>=24, scripts: pipeline, eli5, studio, test, typecheck, db:generate
├── pnpm-workspace.yaml       # packages + allowBuilds (esbuild)
├── .nvmrc                    # 24
├── tsconfig.base.json        # TS 6: types:["node"], module/moduleResolution nodenext|bundler, strict
├── vitest.config.ts          # test.projects: ['packages/*','apps/*']
├── Dockerfile / .dockerignore
├── config/
│   ├── default.yaml          # providers, models, voice, channel.name, youtube.privacy, theme
│   └── prompts/              # script.md, factcheck.md (versioned; version recorded per stage)
├── seeds/seeds.json          # ~100 {id, question, category} (D-06)
├── docs/SETUP.md             # SET-01 guide
├── packages/core/src/
│   ├── schemas/              # script.ts, factcheck.ts, caption.ts, render-props.ts, config.ts, job.ts
│   └── ports/                # llm.ts, tts.ts, topics.ts, publisher.ts, tokens.ts, notifier.ts
├── apps/video/
│   ├── public/fonts/         # Inter (OFL) woff2: committed; copied into each job's public dir
│   └── src/ index.ts, Root.tsx, Eli5Short.tsx, captions/, theme.ts
├── apps/pipeline/
│   ├── drizzle/              # generated SQL migrations (committed)
│   ├── drizzle.config.ts
│   └── src/
│       ├── cli.ts            # run | oauth youtube | db migrate | doctor
│       ├── config.ts         # load yaml + env, zod parse, fail fast naming missing secrets
│       ├── container.ts      # composition root
│       ├── db/ schema.ts, client.ts
│       ├── orchestrator/ run.ts, topic-loop.ts, checkpoint.ts
│       ├── stages/ script.ts, factcheck.ts, tts.ts, captions.ts, props.ts, render.ts, upload.ts
│       ├── adapters/ llm/{anthropic,fake}.ts tts/{edge,fake}.ts publish/{youtube,fake}.ts topics/seedFile.ts notify/console.ts
│       ├── security/ crypto.ts (AES-GCM), token-store.ts
│       └── oauth/ youtube-helper.ts
└── runs/                     # gitignored per-job workspaces
```

### Pattern 1: Ports + composition root, chosen by config
**What:** Each port has `fake` and a real implementation. The config uses discriminated unions so zod validates provider-specific fields (`llm.provider: 'fake' | 'anthropic'`, `tts.provider: 'fake' | 'edge'`, `publisher.youtube.provider: 'fake' | 'youtube'`). **Default config = all fakes and `file:./.data/state.db`**, so FND-01 works on a fresh clone.
**Rule:** Stages import only from `@eli5/core/ports`. Only `container.ts` imports adapters.

### Pattern 2: Checkpointed stages (files + DB pointers)
**What:** `runs/<jobId>/<stage>.json` (plus media files) is the artifact. The `job_stages` row `(job_id, stage, status, artifact_path, sha256, provider, model, prompt_version, finished_at)` is the pointer. A stage is skipped only if the row says `done` **and** the file exists with a matching sha256. Writes are atomic (write `*.tmp`, then `rename`). Then the row is upserted.
**Resume:** at start, `run` looks for a job whose `status='running'` (or takes `--job <id>`) and re-enters the stage list. Completed stages are skipped, so the LLM and TTS are not re-called (success criterion 3).
**Topic loop artifacts:** `script.t1.json`, `factcheck.t1.json`, `script.t1.rev1.json`, … (keyed by topic attempt). A resume therefore never re-pays a finished LLM call.

```typescript
// apps/pipeline/src/orchestrator/checkpoint.ts (sketch)
export async function runStage<T>(ctx: JobCtx, stage: string, schema: z.ZodType<T>, fn: () => Promise<T>): Promise<T> {
  const file = path.join(ctx.dir, `${stage}.json`);
  const row = await ctx.db.getStage(ctx.jobId, stage);
  if (row?.status === 'done' && (await sha256File(file).catch(() => null)) === row.sha256) {
    return schema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
  }
  await ctx.db.markStage(ctx.jobId, stage, 'running');
  const out = schema.parse(await fn());
  await writeJsonAtomic(file, out);
  await ctx.db.markStage(ctx.jobId, stage, 'done', { artifactPath: file, sha256: await sha256File(file) });
  return out;
}
```

### Pattern 3: Code decides the verdict, not the verifier
The verifier returns labeled claims only. `passes = claims.every(c => c.label === 'accurate' || c.label === 'oversimplified_but_fair') && claims.length > 0`. A zero-claims response counts as a **failure** (treat it as a broken verifier). On `stop_reason` of `refusal` or `max_tokens`, or `parsed_output == null`, throw a typed error. The topic loop counts that as a failed check, never as a pass. That enforces D-11's "an unchecked script is never posted".

### Pattern 4: Dry-run and kill switch semantics
- `ELI5_DRY_RUN=1` (or `--dry-run`, or `pipeline.dryRun: true`): run everything through render. Set `uploads.status='skipped_dry_run'` and `job.status='dry_run_complete'`. Exit 0.
- `ELI5_KILL_SWITCH=1` (or `publishing.enabled: false`): never call any Publisher. Checked **at run start and again immediately before each upload call**, so flipping it mid-run still blocks the upload. Job stays `rendered`, upload `blocked_kill_switch`, a warning is logged, exit 0.
- Env overrides config, so each switch is "one secret flip" in Actions. Log both effective values at startup.

### Pattern 5: Remotion render from the pipeline
- The entry point is resolved with `createRequire(import.meta.url).resolve('@eli5/video')`. `apps/video/package.json` sets `"exports": {".": "./src/index.ts"}`. Verified: webpack transpiles the symlinked workspace TS source (`@eli5/core`) without config.
- Per job, assemble `runs/<jobId>/public/`: copy `apps/video/public/**` (fonts) plus `narration.*`. Then call `bundle({ entryPoint, publicDir })`. Bundling took 10.7 s cold and 1.1 s with cache on the host.
- `selectComposition({ serveUrl, id: 'Eli5Short', inputProps })`, then `renderMedia({ codec: 'h264', composition, serveUrl, inputProps, outputLocation, chromiumOptions: { enableMultiProcessOnLinux: true }, licenseKey: 'free-license' })`. `enableMultiProcessOnLinux` already defaults to true in 4.0.539 (verified in `open-browser.js`), and setting it is harmless.
- Call `ensureBrowser()` before rendering on the host. In Docker, run it at build time.
- `durationInFrames` comes from `calculateMetadata` using `props.durationMs` (verified). `durationMs` = last word end + ~1,200 ms tail (the loop-back line needs a breath).

### Anti-Patterns to Avoid
- **Stages calling SDKs directly:** this kills fakes and dry-run. Always go through ports.
- **LLM-decided timing or pass/fail:** narration is the clock; code computes the verdict.
- **Remote URLs / Google Fonts fetched at render:** network-flaky renders.
- **`Math.random()` / `Date.now()` inside components:** use `random(seed)` from `remotion`.
- **Writing upload state after the next action:** write `uploading` before `videos.insert` and `posted{remote_id}` immediately after, even in Phase 1. Phase 4 builds reconcile on top.
- **A separate `runs/` per environment with no DB pointer:** the DB must record `dir` so a resume finds artifacts.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| JSON from LLM | Regex/`JSON.parse` on prose | `client.messages.parse({ output_config: { format: zodOutputFormat(Schema) } })` | Constrained decoding plus zod validation; unsupported constraints (min/max length) are moved into descriptions by the SDK and still enforced by `safeParse` |
| Caption paging/highlight | Custom grouping | `createTikTokStyleCaptions({ captions, combineTokensWithinMilliseconds })` | Official, handles pages; needs the leading-space rule |
| Token encryption | Custom cipher/KDF | `node:crypto` `aes-256-gcm` with random 12-byte IV + auth tag | Standard AEAD; no deps |
| OAuth code exchange / refresh | Manual token HTTP | `OAuth2Client` (`generateCodeVerifierAsync`, `getToken({code, codeVerifier})`, auto-refresh, `'tokens'` event) | Handles expiry, refresh, PKCE |
| Multipart video upload | Raw HTTP | `youtube.videos.insert({ media: { body: fs.createReadStream } })` | Client builds `multipart/related` (verified in googleapis-common) |
| Migrations | Hand SQL runner | `drizzle-kit generate` + `migrate(db, { migrationsFolder })` | Tracks applied migrations in `__drizzle_migrations` |
| Chrome provisioning | apt chromium | `ensureBrowser()` / `npx remotion browser ensure` | Remotion pins a compatible Headless Shell |
| Retry/backoff | Ad-hoc loops | `p-retry` (bounded, `AbortError` for non-retryable 4xx) | Respects bounded retries |

**Key insight:** The only genuinely custom pieces are the orchestrator/checkpoint logic, the WordBoundary → Caption converter, the synthetic WAV writer (44-byte header, about 15 lines) and the token store. Everything else has an official primitive.

## Common Pitfalls

### Pitfall 1: `pnpm pipeline run` invokes pnpm's built-in `pipeline` command
**What goes wrong:** pnpm ≥11 has a built-in `pnpm pipeline [NAME]` ("Runs a named pipeline of workspace tasks"). It takes precedence over a root `"pipeline"` script and fails with `ERR_PNPM_NO_PIPELINES`. Verified on 11.28.9 and 12.16.1.
**How to avoid:** Keep the root script `"pipeline": "pnpm --filter @eli5/pipeline exec tsx src/cli.ts"`, document **`pnpm run pipeline run`** as the canonical command, and add an alias script `"eli5"` (so `pnpm eli5 run` works). Both pass flags through: `pnpm run pipeline run --dry-run` delivers `['run','--dry-run']` (verified). Update the success-criteria wording (Open Question 1).
**Warning signs:** `No pipelines are defined in pnpm-workspace.yaml`.

### Pitfall 2: pnpm 12 strict build scripts
**What goes wrong:** `pnpm install` exits non-zero with `ERR_PNPM_IGNORED_BUILDS: esbuild@0.28.1, esbuild@0.28.2`. `strictDepBuilds` defaults to `true` [CITED: pnpm.io/settings/build].
**How to avoid:** Add to `pnpm-workspace.yaml`:
```yaml
allowBuilds:
  esbuild: true
```
This applies in Docker too (`pnpm install --frozen-lockfile`). Also `pnpm peers check` warns about an unmet `webpack ^5.112` peer from `schema-utils`; that warning is harmless (the render worked).

### Pitfall 3: Duplicate zod instances / version drift
**What goes wrong:** Remotion 4.0.539 bundles `zod@4.5.4` for Studio and `@remotion/media`. If `@eli5/core` uses 4.6.x, Studio's schema editor and `<Composition schema>` may see a different zod instance.
**How to avoid:** `zod: 4.5.4` exact in every package, plus `overrides: { zod: 4.5.4 }` in `pnpm-workspace.yaml`. The Anthropic SDK peer range `^3.25 || ^4` accepts it. This deviates from CLAUDE.md's "4.6.x"; record the reason in the plan.

### Pitfall 4: YouTube `privacyStatus` defaults to **public**
**What goes wrong:** Omitting `status.privacyStatus` publishes publicly. The `videos.insert` docs: "defaults to public; Videos uploaded from unverified API projects are not restricted to private viewing mode" [CITED: developers.google.com/youtube/v3/docs/videos/insert, updated 2026-10-15].
**How to avoid:** Always send `privacyStatus` from config (zod enum `private|unlisted|public`, default `private`). Assert it is present before calling. Read back with `videos.list({ part: ['status'], id: [videoId] })` and log `privacyStatus`, `madeForKids` and `selfDeclaredMadeForKids` (D-15).

### Pitfall 5: OAuth app in Testing, OOB flow, or repeated consent
**What goes wrong:** In "Testing", refresh tokens expire after 7 days. The OOB copy/paste flow "is no longer supported". Google keeps at most 100 refresh tokens per account per client [CITED: developers.google.com/identity/protocols/oauth2, /native-app].
**How to avoid:** The setup guide sets "In production" **before** running the helper. The helper uses a Desktop-app client, loopback `http://127.0.0.1:<random port>`, PKCE, `access_type: 'offline'` and `prompt: 'consent'`. Run it once. On `invalid_grant`, raise a distinct `ReauthRequiredError`.

### Pitfall 6: TypeScript 6.0 default changes
**What goes wrong:** TS 6 defaults `types: []` (Node globals vanish), `strict: true`, `rootDir: '.'`, and `noUncheckedSideEffectImports: true`. `moduleResolution: node` (node10) and `baseUrl` are deprecated [CITED: devblogs.microsoft.com/typescript/announcing-typescript-6-0].
**How to avoid:** In `tsconfig.base.json`, set `"types": ["node"]`, `"module": "nodenext"`, `"moduleResolution": "nodenext"` for pipeline/core (or `"bundler"` for `apps/video`), `"noEmit": true` and `"jsx": "react-jsx"` in video. Use `allowImportingTsExtensions` only if you need `.ts` specifiers; tsx and webpack resolve extensionless imports fine (verified). Do not use `baseUrl`.

### Pitfall 7: Docker Desktop cannot mount the project path
**What goes wrong:** `docker run -v "$PWD/runs:/app/runs"` from `/Applications/MAMP/htdocs/eli5` gives "mounts denied … not shared from the host" (verified in this environment).
**How to avoid:** Use a named volume (`-v eli5-runs:/app/runs -v eli5-data:/app/.data`) and `docker cp` to pull `video.mp4` out, or a Turso URL for the DB. Pass secrets with `--env-file .env` (read by the CLI, so no mount is needed). The setup guide should also mention adding `/Applications/MAMP/htdocs` under Docker Desktop → Settings → Resources → File Sharing.

### Pitfall 8: Fallback serif fonts in renders
**What goes wrong:** The test render showed captions in a serif fallback (no font loaded). Fonts differ between the Mac host and Debian.
**How to avoid:** Commit Inter (SIL OFL) woff2 files to `apps/video/public/fonts/` and load them with `loadFont({ family: 'Inter', url: staticFile('fonts/Inter-Black.woff2'), weight: '900' })` from `@remotion/fonts`. The render stage copies `apps/video/public/**` into the job's public dir (because `publicDir` is per job). Optionally also `apt install fonts-inter fonts-noto-color-emoji` in the image (both installed fine on bookworm).

### Pitfall 9: msedge-tts gotchas
- **No SSML escaping:** `toFile/toStream` inserts the text raw into an SSML template (verified in source). LLM text containing `&`, `<` or `>` breaks synthesis and is an SSML-injection vector. **XML-escape the text** before calling.
- **Fixed filenames:** `toFile(dir)` always writes `audio.<ext>` + `metadata.json` (overwrites). Use `toStream()` piped to `narration.mp3` and collect `metadataStream`, or give it a dedicated subdir.
- **Punctuation stripped:** WordBoundary `Text` has no punctuation ("blue" not "blue?"). If captions should show punctuation, align tokens back to the script words.
- **Word boundaries are opt-in:** `setMetadata(voice, format, { wordBoundaryEnabled: true })`.
- **Unofficial endpoint:** it may 403 or break, especially from datacenter IPs (Phase 2 adds the fallback). In Phase 1, make the TTS error message explicit and keep `tts.provider: fake` available.

### Pitfall 10: Caption `text` leading-space rule
`createTikTokStyleCaptions` concatenates `text` values. Every token except the first needs a leading space (`' sunlight'`), or pages merge into one word [CITED: CLAUDE.md / Remotion captions docs; verified visually]. Use `combineTokensWithinMilliseconds` around 600–900 to get 3–5 words per page (D-14).

### Pitfall 11: Anthropic structured-output edge cases
- No `temperature`. Haiku 5.5 uses adaptive thinking by default (effort `medium`). Set `output_config.effort: 'low'` for the writer if latency or cost matters, and `'high'` for the verifier.
- `parsed_output` is `null` / throws `AnthropicError` on `refusal`, `max_tokens` or schema mismatch. Catch, retry once (p-retry), then count it as a topic failure.
- Set `max_tokens` generously (≥ 4,000 for the writer) because thinking tokens count.
- Unsupported JSON-schema keywords (string `minLength`/`maxLength`, number bounds, `minItems > 1`) are moved into `description` by the SDK transform (verified in `transform-json-schema.js`). Keep them in zod for validation, but don't rely on them for decoding.

### Pitfall 12: Apple Silicon vs CI architecture
The local image builds `linux/arm64` (Chrome Headless Shell for arm64 worked). GitHub runners are `linux/amd64`. A faithful parity check is `docker build --platform linux/amd64` (slow under emulation). Phase 1 should record both numbers if time allows, or just the arm64 one plus a note.

## Code Examples

### WordBoundary (100-ns ticks) → `Caption[]`
```typescript
// Verified against a live msedge-tts 2.1.1 response on 2026-10-29:
// {"Type":"WordBoundary","Data":{"Offset":1000000,"Duration":1375000,"text":{"Text":"Why","Length":3,"BoundaryType":"WordBoundary"}}}
import type { Caption } from '@remotion/captions';
const TICKS_PER_MS = 10_000;
export function edgeToCaptions(meta: { Metadata: Array<{ Type: string; Data: { Offset: number; Duration: number; text: { Text: string } } }> }): Caption[] {
  return meta.Metadata.filter((m) => m.Type === 'WordBoundary').map((m, i) => {
    const startMs = m.Data.Offset / TICKS_PER_MS;
    const endMs = (m.Data.Offset + m.Data.Duration) / TICKS_PER_MS;
    return { text: (i === 0 ? '' : ' ') + m.Data.text.Text, startMs, endMs, timestampMs: (startMs + endMs) / 2, confidence: null };
  });
}
```

### Fake TTS (no keys, no ffmpeg): synthetic WAV + fake timings
```typescript
// Verified: a 24 kHz mono 16-bit WAV written like this plays through @remotion/media <Audio> and renders an AAC track.
export function writeWav(samples: Int16Array, sampleRate = 24000): Buffer {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sampleRate, 24); b.writeUInt32LE(sampleRate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => b.writeInt16LE(s, 44 + i * 2));
  return b;
}
// Fake timings: split the script into words, ~400 ms per word (2.5 wps, matching measured Edge pacing),
// emit a soft 220 Hz "blip" per word so the video is audibly synced. Deterministic, so golden tests work.
```

### Anthropic structured output (writer / verifier)
```typescript
// Source: @anthropic-ai/sdk 1.3.0 type docs (messages.parse) + helpers/zod.d.ts
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
const client = new Anthropic({ apiKey, maxRetries: 2 }); // client also accepts `fetch` for tests
const msg = await client.messages.parse({
  model: cfg.llm.writerModel,               // 'claude-haiku-5-5'
  max_tokens: 4000,
  system: scriptSystemPrompt,
  messages: [{ role: 'user', content: renderPrompt(topic, feedback) }],
  output_config: { format: zodOutputFormat(ScriptSchema), effort: 'low' },
  // NO temperature / top_p / top_k
});
if (msg.stop_reason !== 'end_turn' || !msg.parsed_output) throw new LlmOutputError(msg.stop_reason);
return msg.parsed_output;
```

Suggested schemas (Claude's discretion):
```typescript
export const ScriptSchema = z.object({
  hook: z.string().describe('The seed question or a punchier rewording; spoken in the first ~2s'),
  beats: z.array(z.object({
    kind: z.enum(['explanation', 'analogy', 'twist']),
    narration: z.string(),
    diagramCue: z.string().nullable().describe('Unused until Phase 3'),
  })).min(3).max(8),
  analogy: z.string(),
  loopBackClose: z.string().describe('Last line that flows back into the hook; no CTA'),
  estimatedWords: z.number().int(),
});
export const FactCheckSchema = z.object({
  claims: z.array(z.object({
    claim: z.string(),
    label: z.enum(['accurate', 'oversimplified_but_fair', 'misleading', 'false']),
    reason: z.string(),
    fix: z.string().nullable(),
  })),
  summary: z.string(),
});
```
Narration text = `hook + beats[].narration + loopBackClose`. Target ~180–200 words (measured Edge pacing ~2.5 words/s, so ~75 s). Phase 1 only logs the duration; the 62–88 s loop is Phase 2.

### AES-256-GCM token store
```typescript
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
// key = Buffer.from(process.env.TOKEN_ENC_KEY!, 'base64'); must be 32 bytes (validate at startup)
export function encrypt(plain: string, key: Buffer, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}
export function decrypt(blob: string, key: Buffer, aad: string): string {
  const [v, iv, tag, ct] = blob.split(':'); if (v !== 'v1') throw new Error('unknown token format');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64')); d.setAAD(Buffer.from(aad));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}
// aad = `${platform}:${accountId}` binds the ciphertext to its row. Generate the key: `openssl rand -base64 32`.
```

### OAuth loopback helper (host only)
```typescript
import http from 'node:http';
import { OAuth2Client } from 'google-auth-library';
const server = http.createServer(); await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const redirectUri = `http://127.0.0.1:${(server.address() as any).port}`;
const oauth = new OAuth2Client({ clientId, clientSecret, redirectUri });
const { codeVerifier, codeChallenge } = await oauth.generateCodeVerifierAsync();
const state = randomBytes(16).toString('hex');
const url = oauth.generateAuthUrl({ access_type: 'offline', prompt: 'consent', state,
  scope: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'],
  code_challenge_method: 'S256' as any, code_challenge: codeChallenge });
console.log('Open:', url);
// on request: verify ?state, take ?code → const { tokens } = await oauth.getToken({ code, codeVerifier });
// require tokens.refresh_token; encrypt JSON(tokens) → oauth_tokens upsert (platform='youtube', account=channelId)
// resolve channelId with youtube.channels.list({ part:['id','snippet'], mine:true }) and print the channel title for confirmation
```
Runtime: `oauth.setCredentials(decrypted); oauth.on('tokens', t => tokenStore.save({ ...current, ...t }))`. Google normally returns only a new `access_token` (the refresh token is kept by merging). Catch `invalid_grant` → `ReauthRequiredError`.

### YouTube upload + read-back
```typescript
import { youtube } from '@googleapis/youtube';
const yt = youtube({ version: 'v3', auth: oauth });
const res = await yt.videos.insert({
  part: ['snippet', 'status'],
  notifySubscribers: false,
  requestBody: {
    snippet: { title: `${title} #Shorts`.slice(0, 100), description, categoryId: '27' /* Education */, tags },
    status: { privacyStatus: cfg.youtube.privacy, selfDeclaredMadeForKids: false, containsSyntheticMedia: cfg.youtube.containsSyntheticMedia },
  },
  media: { mimeType: 'video/mp4', body: fs.createReadStream(videoPath) },
}, { onUploadProgress: (e) => log.debug({ bytes: e.bytesRead }) });
const id = res.data.id!;
await db.markUpload(jobId, 'youtube', 'posted', { remoteId: id });         // immediately
const st = await yt.videos.list({ part: ['status'], id: [id] });
log.info({ privacyStatus: st.data.items?.[0]?.status?.privacyStatus, madeForKids: st.data.items?.[0]?.status?.madeForKids }, 'youtube status read-back');
```
Quota: `videos.insert` costs 1 unit in a separate 100/day "Video Uploads" bucket [CITED: videos/insert docs]. Title max 100 chars. Description max 5,000 bytes, with no `<` or `>` [ASSUMED: long-standing API limits].

### Drizzle schema (suggested)
```typescript
import { sqliteTable, text, integer, primaryKey } from 'drizzle-orm/sqlite-core';
export const topics = sqliteTable('topics', {
  id: text().primaryKey(),                 // seed id, e.g. 'sci-001'
  question: text().notNull().unique(), category: text().notNull(), source: text().notNull(), // 'seed' | 'cli'
  status: text({ enum: ['new', 'in_progress', 'used', 'rejected'] }).notNull(),
  rejectReason: text(), jobId: text(), updatedAt: text().notNull(),
});
export const jobs = sqliteTable('jobs', {
  id: text().primaryKey(), topicId: text(), dir: text().notNull(),
  status: text({ enum: ['running', 'rendered', 'published', 'dry_run_complete', 'failed', 'exhausted'] }).notNull(),
  error: text(), createdAt: text().notNull(), updatedAt: text().notNull(),
});
export const jobStages = sqliteTable('job_stages', {
  jobId: text().notNull(), stage: text().notNull(), status: text().notNull(),
  artifactPath: text(), sha256: text(), provider: text(), model: text(), promptVersion: text(), finishedAt: text(),
}, (t) => [primaryKey({ columns: [t.jobId, t.stage] })]);
export const uploads = sqliteTable('uploads', {
  jobId: text().notNull(), platform: text().notNull(),
  status: text({ enum: ['pending', 'uploading', 'posted', 'failed', 'skipped_dry_run', 'blocked_kill_switch'] }).notNull(),
  remoteId: text(), url: text(), privacyRequested: text(), privacyReported: text(), madeForKidsReported: integer({ mode: 'boolean' }),
  attempts: integer().notNull().default(0), lastError: text(), updatedAt: text().notNull(),
}, (t) => [primaryKey({ columns: [t.jobId, t.platform] })]);
export const oauthTokens = sqliteTable('oauth_tokens', {
  platform: text().notNull(), accountId: text().notNull(), ciphertext: text().notNull(), keyVersion: text().notNull(),
  scopes: text(), updatedAt: text().notNull(),
}, (t) => [primaryKey({ columns: [t.platform, t.accountId] })]);
```
Run migrations at CLI startup: `await migrate(db, { migrationsFolder: <abs path to apps/pipeline/drizzle> })` (import from `drizzle-orm/libsql/migrator`, verified). Tests use `url: ':memory:'` (verified).

### Dockerfile (verified build + render on arm64)
```dockerfile
FROM node:24-bookworm-slim
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN apt-get update && apt-get install -y --no-install-recommends \
  libnss3 libdbus-1-3 libatk1.0-0 libgbm-dev libasound2 libxrandr2 libxkbcommon-dev \
  libxfixes3 libxcomposite1 libxdamage1 libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2 \
  fonts-noto-color-emoji fonts-inter ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN npm i -g pnpm@12.16.1          # corepack 0.36 is also present in this image
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/core/package.json packages/core/
COPY apps/video/package.json apps/video/
COPY apps/pipeline/package.json apps/pipeline/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @eli5/pipeline exec node -e "import('@remotion/renderer').then(m=>m.ensureBrowser())"
ENTRYPOINT ["pnpm", "run", "pipeline"]
CMD ["run"]
```
The Chrome Headless Shell lands in `apps/pipeline/node_modules/.remotion/chrome-headless-shell` (verified). `ffmpeg` is optional in Phase 1 (only for an ffprobe duration check); it is cheap to include now because Phase 2/3 need it. `.dockerignore`: `**/node_modules`, `runs/`, `.data/`, `.env`, `.git`.

## Setup Guide Content (SET-01)

Order matters. Step 0 comes first (D-01).

0. **Pick the final channel name** and set `channel.name` in config. The same name is used for the Google consent screen, YouTube channel, TikTok and Meta apps.
1. **Local prerequisites:** Node 24 (`nvm use`; the host default is currently Node 18.15, which is too old), `corepack enable` or `npm i -g pnpm@12.16.1`, Docker Desktop (add the project path to File Sharing or use named volumes).
2. **Turso:** create a DB (`turso db create eli5`), then get `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`. Local dev can skip this (`file:`).
3. **Secrets:** `ANTHROPIC_API_KEY`, `TOKEN_ENC_KEY` (`openssl rand -base64 32`), `GOOGLE_OAUTH_CLIENT_ID/SECRET`, Turso vars. Put them in `.env` (gitignored) and mirror them later to GitHub Actions Secrets (Phase 4). Provide `.env.example`.
4. **Google Cloud / YouTube:** create the project, enable **YouTube Data API v3**, configure the OAuth consent screen (External; app name = channel name; support email; add scopes `youtube.upload` and `youtube.readonly`), then **set Publishing status to "In production"** (accept the unverified-app warning; under 100 users, so no verification is needed) **before** creating the token. Create an OAuth client of type **Desktop app**. Create the YouTube channel with that name, and set the channel default audience to "No, it's not made for kids". Then run `pnpm run pipeline oauth youtube`. Confirm the printed channel title matches.
5. **First upload test (research flag):** run with real adapters and `youtube.privacy: private`, then do one deliberately `unlisted` test upload. Record the read-back `privacyStatus` for both in STATE.md.
6. **TikTok (long-lead):** create a developer account and app (icon, description, category, Terms of Service URL and Privacy Policy URL required, so a minimal GitHub Pages site is needed). Add **Login Kit + Content Posting API** and enable **Direct Post**. Request scopes `user.info.basic`, `video.publish` and `video.upload`, then submit the app for review. The **Direct Post audit** (developers.tiktok.com/application/content-posting-api) needs a demo of the Content Sharing Guidelines UX: creator nickname shown, privacy dropdown **with no default**, interaction toggles unchecked by default, commercial-content disclosure, the Music Usage Confirmation consent text and a content preview. The guidelines also say content may be sent only "after the user has expressly consent[ed] to the upload" [CITED: developers.tiktok.com/doc/content-sharing-guidelines]. See Open Question 2.
7. **Meta (IG + FB):** convert IG to a Professional (Business/Creator) account and create/link a Facebook Page. Create a Meta app (Business type), add the Instagram (Instagram Login) and Pages use cases, and add yourself in an app role. **App Review is "Not required"** when the app serves only your own professional account (Standard Access) [CITED: developers.facebook.com/docs/instagram-platform/app-review]. Business verification is not mentioned there. Do a manual Graph API Explorer token test of `/me`. See Open Question 3 on dev-mode visibility.
8. **Notifications (prep for Phase 4):** create a Telegram bot (BotFather) or a Discord webhook. Store it now; it is unused until Phase 4.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `vitest.workspace` | `test.projects` in root `vitest.config.ts` | deprecated since Vitest 3.2 | Use `projects: ['packages/*','apps/*']` [CITED: vitest.dev/guide/projects, v5.0.5] |
| `onlyBuiltDependencies` / silent ignore | `allowBuilds` + `strictDepBuilds: true` | pnpm 11/12 | Install fails without allow-list |
| `<Audio>` / `<OffthreadVideo>` from `remotion` | `@remotion/media` `<Audio>` / `<Video>` | Remotion 4.0.x | Verified working with mp3 + wav |
| OOB OAuth copy/paste | Loopback + PKCE | Google, 2022–23 | Helper must run a local HTTP listener |
| `temperature` for variety | Prompt-level variation | API 2026-10-21 | Never send sampling params |
| Remotion `apiKey` option | `licenseKey` (`'free-license'` for eligible users) | Remotion 4.0.x | Passing a key sends a usage event; `null` sends nothing |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | YouTube title ≤100 chars, description ≤5,000 bytes with no `<` / `>` | Code Examples (upload) | Upload 400; trivial fix |
| A2 | Meta apps in Development mode can publish to the admin's own IG/FB accounts, but posts may be visible only to app roles until the app is switched to Live (which needs privacy-policy and data-deletion URLs) | Setup Guide §7 | Phase 6 posts could be invisible; the setup guide should include a "switch app to Live" step |
| A3 | TikTok app review (scopes) and the Direct Post audit are separate steps, and the audit needs a working UX demo | Setup Guide §6 | The audit can't be meaningfully submitted in Phase 1 |
| A4 | Render throughput on a 2-vCPU amd64 Actions runner is ~4–6x slower than the measured 32 fps on 8-core arm64 Docker, so a 75 s video takes ~4–7 min | Environment | Minutes budget (Phase 4); measure in CI |
| A5 | Google returns no new `refresh_token` on normal refresh, so merging credentials on `'tokens'` is sufficient | OAuth | Lost refresh token would force a re-auth; mitigated by merge-not-replace |

## Open Questions (RESOLVED)

1. **Literal `pnpm pipeline run` vs pnpm ≥11 builtin**
   - What we know: verified collision; `pnpm run pipeline run` and `pnpm eli5 run` both work.
   - Recommendation: adopt `pnpm run pipeline run` (plus the `pnpm eli5 run` alias). Update ROADMAP/REQUIREMENTS wording in the plan's doc task. Pinning pnpm 9 just to keep the literal string is not worth it.
   - **RESOLVED (D-16):** the CLI is `pnpm eli5 run` only; no script named `pipeline`. Implemented in Plans 01-02.
2. **TikTok audit submission in Phase 1 without the consent UX (SET-03 is Phase 6)**
   - What we know: the audit requires the Direct Post UX and express per-upload consent. A fully automated pipeline conflicts with "only after the user has expressly consented".
   - Recommendation: in Phase 1, create the app, add the products, submit scopes for review and get the sandbox working. Mark "audit submission" as **blocked on SET-03** unless the user wants a minimal consent page pulled forward. Flag to the user. This also raises a real product risk for Phase 6: TikTok may never approve unattended public posting.
   - **RESOLVED (D-17):** Phase 1 is prep only (app, scopes, sandbox); the audit is submitted in Phase 6 with SET-03. Documented in Plan 06 (SETUP.md step 6), executed in Plan 07.
3. **Meta "review submitted" success criterion**
   - What we know: no app review is needed for own-account Standard Access.
   - Recommendation: reword to "Meta app created, own accounts connected under Standard Access, token test passed". Confirm Live-mode visibility in Phase 6 (A2).
   - **RESOLVED (D-18):** no app review; own accounts connected plus a token test. Plan 06 (SETUP.md step 7), executed in Plan 07.
4. **`containsSyntheticMedia` default**
   - What we know: CLAUDE.md says `true`; FEATURES.md argues `false` (YouTube's disclosure targets *realistic* synthetic content). PUB-06 (configurable flags + logging) is Phase 4.
   - Recommendation: config key `youtube.containsSyntheticMedia`, default **true** (CLAUDE.md is authoritative). Log the value sent. The user can flip it.
   - **RESOLVED (D-19):** `containsSyntheticMedia` defaults to `true` in config and the value sent is logged. Implemented in Plan 05.
5. **Where the Phase 1 job dir lives in Docker**
   - Recommendation: `/app/runs` on a named volume plus `docker cp`. Resume works across container restarts only if the volume persists. Turso is preferred over `file:` when running in Docker.
   - **RESOLVED (plan decision):** `/app/runs` and `/app/.data` on named volumes plus `docker cp`; Turso is required for Docker real runs; the config overlay reaches the container through the `eli5-smoke-config` volume and `ELI5_CONFIG_FILE`. Implemented in Plan 06, exercised in Plan 07.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node 24 | everything | ✓ via nvm (`~/.nvm/versions/node/v24.11.1`); **default shell node is v18.15.0** | 24.11.1 | `nvm use 24` + `.nvmrc`; `engines` + `engine-strict=true` |
| pnpm 12 | workspace | ✗ globally (corepack under Node 18 is broken: missing pnpm.cjs) | — | Under Node 24: `npm i -g pnpm@12.16.1` (verified) or `corepack enable` |
| Docker Desktop | FND-07 | ✓ | client 29.0.4 / server 29.0.1, arm64 | — (bind mounts of the project path denied, see Pitfall 7) |
| ffmpeg / ffprobe (host) | optional duration check | ✓ | 8.1 | Remotion bundles its own for rendering |
| Chrome Headless Shell | render | downloaded on demand by `ensureBrowser()` (~171 MB) | Remotion-pinned | — |
| gh CLI | later (secrets) | ✓ | /opt/homebrew/bin/gh | — |
| Edge-TTS endpoint | real TTS | ✓ reachable from this host (live call succeeded) | — | `tts.provider: fake` |
| Anthropic / Google / Turso accounts | real mode | ✗ (not created yet) | — | Fake adapters (FND-01); setup guide |

**Measured render performance (first data point for the research flag):** 168-frame (5.6 s) composition, 1080x1920, gradient + captions + audio:
- macOS host (Apple Silicon): bundle 10.7 s cold / 1.1 s cached, render 13.0 s, including Chrome startup.
- Docker `node:24-bookworm-slim` arm64, 8 CPUs: bundle 6.1 s, **render 5.3 s (~32 fps)**.
- Extrapolation: a 75 s video (2,250 frames) takes ~70 s on that machine. Expect several minutes on a 2-vCPU amd64 runner (A4).

**Missing dependencies with no fallback:** none for the fake path. Real mode needs the operator's accounts (setup guide).
**Missing dependencies with fallback:** pnpm (install under Node 24), Node 24 default (nvm).

## Validation Architecture

(`workflow.nyquist_validation` is `false` in config. This section is kept short because the orchestrator asked for it.)

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest 5.0.5 |
| Config file | root `vitest.config.ts` with `test: { projects: ['packages/*', 'apps/*'] }` (Wave 0) |
| Quick run command | `pnpm vitest run --project @eli5/pipeline` |
| Full suite command | `pnpm vitest run && pnpm -r exec tsc --noEmit` |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command |
|--------|----------|-----------|-------------------|
| FND-01 | Fake end-to-end run produces 1080x1920 MP4 with audio | integration (slow, ~30 s) | `pnpm vitest run apps/pipeline/test/e2e-fake.test.ts` (asserts ffprobe width/height/codec, or `getVideoMetadata` from `@remotion/renderer`) |
| FND-02 | Config selects adapters; unknown provider rejected by zod | unit | `container.test.ts` |
| FND-03 | Kill after `tts` → rerun skips script/factcheck/tts (spy call counts = 0) | integration with fakes + `:memory:`/tmp `file:` DB | `checkpoint.test.ts` |
| FND-04 | Migrations apply on `:memory:`; topic status transitions | unit | `db.test.ts` |
| FND-05 | encrypt/decrypt round trip; wrong AAD/key/tampered tag throws; `'tokens'` merge keeps refresh_token | unit | `crypto.test.ts`, `token-store.test.ts` |
| FND-06 | Dry-run → `skipped_dry_run`, publisher never called; kill switch → `blocked_kill_switch`, including a flip between render and upload | unit | `publish-gate.test.ts` |
| FND-07 | Image builds and fake run succeeds in container | smoke (manual/CI) | `docker build -t eli5 . && docker run --rm eli5 run` |
| CONT-03 | Writer adapter sends no sampling params; parses fixture response | unit (injected `fetch`) | `anthropic.test.ts` |
| CONT-04 | Verdict logic (misleading/false → reject; empty claims → reject); one revision; 3-topic cap → exit code 2; rejected topics stored with reason | unit | `topic-loop.test.ts` |
| VID-01 | Caption conversion golden file (ticks → ms, leading spaces); RenderProps zod parse | unit | `captions.test.ts` |
| PUB-01 | Insert request has `privacyStatus` from config, `selfDeclaredMadeForKids:false`; `uploading` row written before call and `posted` after | unit (mock `yt.videos.insert`) | `youtube.test.ts` |
| SET-02 | Helper: state mismatch rejected; missing refresh_token errors | unit | `oauth-helper.test.ts` |
| PUB-01/SET-01 | Real private + unlisted upload, read-back logged | manual (operator) | end-of-phase human verify |

### Sampling Rate
- Per task commit: quick project run. Per plan: full suite + typecheck. Phase gate: full suite + Docker fake run + one real private upload.

### Wave 0 Gaps
- `vitest.config.ts` (projects), `apps/pipeline/test/helpers/` (tmp job dir, `:memory:` DB factory, fake ports), and fixtures: recorded Edge `metadata.json`, an Anthropic `parse` response JSON, a YouTube insert response.

## Security Domain

ASVS Level 1 (`security_asvs_level: 1`; block on high).

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | partial (OAuth client to Google) | `google-auth-library` loopback + PKCE + `state` check |
| V3 Session Management | no (no user sessions) | — |
| V4 Access Control | minimal | Narrow scopes: `youtube.upload` + `youtube.readonly` only |
| V5 Input Validation | yes | zod on config, LLM outputs, DB artifacts on resume; XML-escape TTS text; strip `<` / `>` from YouTube description |
| V6 Cryptography | yes | `node:crypto` AES-256-GCM, random 96-bit IV, AAD binding, 32-byte key validated at startup |
| V7 Errors/Logging | yes | pino `redact` for `*.access_token`, `*.refresh_token`, `authorization`, `apiKey`; never log raw auth responses |
| V14 Config | yes | `.env` gitignored, `.env.example` committed, fail fast naming the missing secret (not its value) |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Token leakage in logs / errors | Information disclosure | pino redaction; wrap googleapis errors to strip `config.headers` |
| OAuth code interception / CSRF on loopback | Spoofing | PKCE S256 + random `state`; bind 127.0.0.1 only; close the server after one code |
| Prompt-injected or LLM-generated SSML/HTML | Tampering | XML-escape before TTS; zod length bounds; description sanitizer |
| Tampered checkpoint artifact on resume | Tampering | sha256 in `job_stages`; zod re-parse on load |
| Accidental public post | Elevation/Integrity | explicit `privacyStatus`, default `private`; kill switch checked before the call |
| Ciphertext swapped between rows | Tampering | AAD = `platform:accountId` |

## Sources

### Primary (HIGH confidence)
- Live probes in scratch workspace (2026-10-29): pnpm 12.16.1 install/allowBuilds; pnpm 11/12 `pipeline` builtin; Remotion 4.0.539 bundle + render (host and Docker `node:24-bookworm-slim`); msedge-tts 2.1.1 WordBoundary payload and voice list; libSQL `:memory:`/`file:` with drizzle; synthetic WAV audio.
- Installed package sources/types: `@anthropic-ai/sdk` 1.3.0 (`messages.parse`, `zodOutputFormat`, `OutputConfig.effort`, `anthropic-version: 2026-10-21`, schema transform); `@remotion/renderer` (`licenseKey`, `enableMultiProcessOnLinux` default true, `ensureBrowser`); `@remotion/bundler` options (`publicDir`); `@remotion/captions` types; `@remotion/studio-shared` package-info (zod 4.5.4); `google-auth-library` (`generateCodeVerifierAsync`, `'tokens'`); `@googleapis/youtube` (`containsSyntheticMedia`); `googleapis-common` (multipart upload).
- https://www.remotion.dev/docs/docker, https://www.remotion.dev/docs/ssr-node, https://www.remotion.dev/docs/bundle
- https://developers.google.com/youtube/v3/docs/videos/insert (updated 2026-10-15)
- https://developers.google.com/identity/protocols/oauth2 and /oauth2/native-app
- https://pnpm.io/settings/build
- https://orm.drizzle.team/docs/get-started/turso-new
- https://vitest.dev/guide/projects
- https://devblogs.microsoft.com/typescript/announcing-typescript-6-0/

### Secondary (MEDIUM confidence)
- https://developers.tiktok.com/doc/content-posting-api-get-started, https://developers.tiktok.com/doc/content-sharing-guidelines
- https://developers.facebook.com/docs/instagram-platform/app-review

### Tertiary (LOW confidence)
- Render-time extrapolation to 2-vCPU amd64 runners (A4).

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH. Versions from the registry; key integrations executed live.
- Architecture: HIGH for mechanics; MEDIUM for checkpoint/state design (design judgment, consistent with ARCHITECTURE.md adapted to Turso).
- Pitfalls: HIGH (most reproduced in this session).
- Platform paperwork: MEDIUM (TikTok/Meta policies can change; Meta dev-mode visibility is unverified).

**Research date:** 2026-10-29
**Valid until:** ~2026-11-28 for the stack (Remotion and pnpm move fast); re-check TikTok/Meta policy at Phase 6.
