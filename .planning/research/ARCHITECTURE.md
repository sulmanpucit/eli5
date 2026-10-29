# Architecture Research

**Domain:** Automated faceless short-form video pipeline (Node/TypeScript + Remotion) running on scheduled GitHub Actions
**Researched:** 2026-10-29
**Confidence:** MEDIUM-HIGH (platform upload mechanics and CI behavior verified against official docs; project-structure and state-model recommendations are design judgment informed by those constraints)

---

## TL;DR (opinionated decisions)

1. **One batch job, many stages.** A single TypeScript CLI (`eli5 run`) runs a linear stage pipeline. Each stage is a pure-ish function `(job, deps) -> artifact` that writes a JSON/media file into a per-job workspace. If the artifact exists, the stage is skipped (checkpointing). No queues, no servers, no microservices.
2. **Every external dependency goes behind a port (interface) + adapter.** `TopicSource`, `LlmClient`, `TtsProvider`, `StockFootageSource`, `Publisher` (one per platform), `Notifier`, `StateStore`, `ArtifactStore`. Provider choice is config, not code.
3. **State lives in git, on an orphan `state` branch**, as small JSON files (topic ledger + one job record per video with per-platform status). Workflow uses `concurrency` so only one run writes at a time. `StateStore` is an interface, so you can move to Turso/D1/SQLite on a VPS later without touching stages.
4. **No public video hosting is needed for v1.** Meta's IG Reels API (`upload_type=resumable` → `rupload.facebook.com`) and FB Page Reels API (`video_reels` start → rupload → finish) both accept **direct binary upload**. TikTok `FILE_UPLOAD` and YouTube resumable upload are also direct. Drop R2/S3/GitHub-Release hosting from v1 scope. (This contradicts the common assumption that Meta needs a public `video_url`. That's only the older/simple path.)
5. **The rendered MP4 is kept as a GitHub Actions artifact** (14-day retention) so a later run can retry a failed platform upload without re-rendering.
6. **Idempotency = per-platform state machine plus a reconcile step before any retry.** Write `uploading` before the call. After success, write `posted{id,url}` right away and push. Any job found in `uploading` on a later run gets *reconciled* first (look the post up on the platform by an embedded job ref) before anything is re-posted.
7. **OAuth refresh tokens live in GitHub Secrets.** Rotating tokens (TikTok refresh token, IG-Login 60-day token) get written back with `gh secret set` using a fine-grained PAT. A weekly `token-maintenance` workflow refreshes them proactively. The Google OAuth app **must be in "Production" publishing status**, or refresh tokens die after 7 days.
8. **Docker image is the canonical runtime** (`node:22-bookworm-slim` + Chrome Headless Shell + fonts). It's built on push to GHCR, and the scheduled job runs inside it (`jobs.<id>.container`). Local dev stays native on macOS with Remotion Studio.
9. **pnpm workspace monorepo:** `packages/core` (schemas/types), `apps/video` (Remotion project), `apps/pipeline` (stages, adapters, CLI). The video props schema is defined once (zod) in `core` and imported by both sides.

---

## Standard Architecture

### System Overview

```
                       GitHub Actions (cron, 2x/day, off-the-hour; private repo)
┌──────────────────────────────────────────────────────────────────────────────────┐
│ Workflow: produce.yml   (container: ghcr.io/<owner>/eli5-runtime)                 │
│ concurrency: { group: eli5-pipeline, cancel-in-progress: false }                  │
├──────────────────────────────────────────────────────────────────────────────────┤
│  ORCHESTRATOR (apps/pipeline/src/orchestrator)                                    │
│   1. checkout state branch -> StateStore                                          │
│   2. reconcile/retry pending jobs from earlier runs (uploads only)                │
│   3. produce N new jobs (default 1 per run)                                       │
│   4. persist state (commit+push) after every state transition                     │
├──────────────────────────────────────────────────────────────────────────────────┤
│  CONTENT STAGES (pure: input artifacts -> output artifact in runs/<jobId>/)       │
│                                                                                   │
│  ┌─────────┐  ┌────────┐  ┌────────┐  ┌──────────┐  ┌──────┐  ┌─────────┐         │
│  │ select  │→ │ safety │→ │ script │→ │factcheck │→ │ tts  │→ │captions │         │
│  │ topic   │  │ filter │  │ (LLM)  │  │ (LLM #2) │  │      │  │(timings)│         │
│  └─────────┘  └────────┘  └────────┘  └────┬─────┘  └──────┘  └────┬────┘         │
│       ↑ reject: mark topic, try next ──────┘                       │              │
│                                                                    ↓              │
│  ┌──────────┐  ┌────────────┐  ┌──────────────┐  ┌──────────┐                     │
│  │ scenes / │→ │ stock fetch│→ │ render       │→ │ metadata │                     │
│  │ visual   │  │ (Pexels/   │  │ (Remotion    │  │ (per     │                     │
│  │ plan(LLM)│  │  Pixabay)  │  │  renderMedia)│  │ platform)│                     │
│  └──────────┘  └────────────┘  └──────┬───────┘  └────┬─────┘                     │
│                                       ↓ video.mp4     │                           │
├───────────────────────────────────────┴───────────────┴───────────────────────────┤
│  DISTRIBUTION (per-platform state machine, independent, isolated failures)        │
│  ┌──────────┐ ┌──────────┐ ┌──────────────┐ ┌──────────────┐                      │
│  │ YouTube  │ │ TikTok   │ │ IG Reels     │ │ FB Reels     │                      │
│  │Publisher │ │Publisher │ │ Publisher    │ │ Publisher    │                      │
│  └────┬─────┘ └────┬─────┘ └──────┬───────┘ └──────┬───────┘                      │
│       └────────────┴──────────────┴────────────────┘                              │
│                              ↓                                                    │
│                       ┌──────────────┐                                            │
│                       │  Notifier    │  Telegram / Discord                        │
│                       └──────────────┘                                            │
├──────────────────────────────────────────────────────────────────────────────────┤
│ PERSISTENCE                                                                       │
│  ┌──────────────────────┐ ┌─────────────────────────┐ ┌────────────────────────┐  │
│  │ state branch (git)   │ │ Actions artifacts       │ │ GitHub Secrets         │  │
│  │ topics.json          │ │ job bundle: mp4 + json  │ │ API keys, refresh      │  │
│  │ jobs/<jobId>.json    │ │ (14d, for upload retry) │ │ tokens (rotated via    │  │
│  │ runs.log.jsonl       │ │                         │ │ gh secret set)         │  │
│  └──────────────────────┘ └─────────────────────────┘ └────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────────────────┘

Other workflows:
  build-image.yml        on push to main (Dockerfile / lockfile changes) -> GHCR
  token-maintenance.yml  weekly cron: refresh TikTok/IG tokens, write back secrets, health-ping
  retry.yml              workflow_dispatch: re-run publish for a given jobId (manual escape hatch)
```

### Component Responsibilities

| Component | Responsibility | Talks to | Implementation |
|-----------|----------------|----------|----------------|
| **CLI / Orchestrator** | Loads config, builds the dependency container, runs stages in order, handles topic retry loop, applies the run budget (max topics tried, max wall time), persists state after every transition | All stages, StateStore, Notifier | `commander` or plain `process.argv`; `eli5 run`, `eli5 stage <name> --job <id>`, `eli5 publish --job <id>`, `eli5 reconcile` |
| **TopicSource** (port) | Returns candidate questions (title, sourceId, score). Never returns body/answers | Reddit adapter, LLM-generated list adapter, static seed-file adapter | Reddit: public JSON/OAuth app, titles only. Must be swappable (Reddit commercial-use terms) |
| **Topic selector + SafetyFilter** | Dedupes against the topic ledger (normalized title hash + semantic near-dupe check), applies blocklist + LLM safety classification | TopicSource, LlmClient, StateStore | Keyword/regex pre-filter (cheap) → LLM classification (structured output) |
| **ScriptWriter** | Produces structured script: hook, beats[], analogy, close, target word count for 61–90s | LlmClient | Zod-validated JSON output. Word budget ≈ 2.4–2.7 words/sec × target secs |
| **FactChecker** | Second LLM call scores accuracy/safety/originality and returns pass/fail + reasons | LlmClient | Separate prompt. Use a different model/provider via config if possible to avoid self-agreement bias |
| **VisualPlanner** | Maps each script beat to a scene: type (diagram/kinetic text/stock bg), stock search query, on-screen labels | LlmClient | Output is part of `RenderProps`. Constrained to a fixed menu of scene components the Remotion project actually implements |
| **TtsProvider** (port) | Text → audio file + (ideally) word boundaries | Edge-TTS adapter (default), OpenAI TTS, ElevenLabs | Return `{audioPath, durationMs, words?: WordTiming[]}` |
| **CaptionAligner** | Produces word-level `Caption[]` (Remotion `@remotion/captions` shape) | TtsProvider output, optionally whisper.cpp | Use TTS word boundaries when provided (Edge-TTS, ElevenLabs with timestamps); fall back to whisper.cpp alignment for providers without timings (OpenAI TTS) |
| **StockFootageSource** (port) | Search + download clips to the job dir; record attribution/license | Pexels, Pixabay | Download locally (don't hot-link URLs into render). Pick portrait/HD, trim in-composition |
| **Renderer** | `bundle()` → `selectComposition()` → `renderMedia()` with validated `RenderProps` | `apps/video` bundle, job dir assets | `@remotion/renderer` in Node, not the CLI. Assets served from a per-job `publicDir` |
| **MetadataGenerator** | Per-platform title/description/hashtags, affiliate slot, AI-disclosure flags, embedded job ref | LlmClient (or template) | Output `metadata.json` keyed by platform. Enforce platform length limits in code, not prompt |
| **Publisher** (port, ×4) | `publish(job, video, meta) → PostResult`, `find(jobRef) → PostResult?` (reconcile), `status(postId)` | Platform APIs, TokenProvider | One adapter per platform. Each returns a typed result and never throws past its boundary |
| **TokenProvider** | Gets access tokens from refresh tokens, persists rotated refresh tokens | GitHub Secrets (via env + `gh secret set`), OAuth endpoints | Called by publishers. Rotation write-back is synchronous and must happen before use |
| **StateStore** (port) | Topic ledger, job records, run log; atomic-ish write + push | git state branch (v1), SQLite/Turso (later) | JSON files, one file per job → minimal merge conflicts |
| **ArtifactStore** (port) | Persist/restore the job bundle (mp4 + json) across runs | Actions artifacts (v1), R2/S3 (later) | `actions/upload-artifact` in workflow. Cross-run download by run-id |
| **Notifier** (port) | Success (links per platform), failures (stage + error + jobId), warnings (token expiring, private-only posting) | Telegram Bot API, Discord webhook | Fire-and-forget with short timeout. Never fails the run |

---

## Recommended Project Structure

```
eli5/
├── package.json                 # root scripts: dev, studio, run, test, lint
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── Dockerfile                   # canonical runtime (node:22-bookworm-slim + chrome deps + fonts)
├── .github/workflows/
│   ├── produce.yml              # cron 2x/day, runs in container, uploads artifact, pushes state
│   ├── build-image.yml          # build+push runtime image to GHCR
│   ├── token-maintenance.yml    # weekly token refresh + health ping
│   ├── retry.yml                # workflow_dispatch: publish/reconcile a given jobId
│   └── ci.yml                   # typecheck, unit tests, render smoke test of fixture job
├── config/
│   ├── default.yaml             # providers, thresholds, platform toggles, schedule budget
│   └── prompts/                 # versioned prompt templates (script, factcheck, safety, visuals, metadata)
├── packages/
│   └── core/                    # NO runtime deps on Remotion or platform SDKs
│       └── src/
│           ├── schemas/         # zod: Topic, Script, FactCheck, Narration, Caption, Scene,
│           │                    #      RenderProps, PlatformMetadata, JobRecord, PostResult
│           ├── ports/           # interfaces: LlmClient, TtsProvider, TopicSource, Publisher, ...
│           └── ids.ts           # jobId derivation, jobRef token format
├── apps/
│   ├── video/                   # Remotion project (React)
│   │   ├── remotion.config.ts
│   │   ├── src/
│   │   │   ├── Root.tsx         # registers <Composition id="Eli5Short" schema={RenderPropsSchema} calculateMetadata=…>
│   │   │   ├── Eli5Short.tsx    # top-level: background + scenes + captions + audio
│   │   │   ├── scenes/          # fixed menu: KineticText, Diagram*, Analogy, StockBackground, Outro
│   │   │   ├── captions/        # word-highlight caption renderer (createTikTokStyleCaptions)
│   │   │   └── theme/           # fonts, colors, safe-area insets per platform UI overlays
│   │   └── fixtures/            # sample RenderProps + audio/clips for Studio preview
│   └── pipeline/
│       └── src/
│           ├── cli.ts
│           ├── orchestrator/    # run loop, topic retry loop, budget, reconcile
│           ├── stages/          # selectTopic, safety, script, factcheck, visuals, tts,
│           │                    # captions, stock, render, metadata, publish
│           ├── adapters/
│           │   ├── llm/         # anthropic.ts (default Haiku 4.5), openai.ts, fake.ts
│           │   ├── tts/         # edge.ts, openai.ts, elevenlabs.ts, fake.ts
│           │   ├── topics/      # reddit.ts, llmList.ts, seedFile.ts
│           │   ├── stock/       # pexels.ts, pixabay.ts
│           │   ├── publishers/  # youtube.ts, tiktok.ts, instagram.ts, facebook.ts, dryRun.ts
│           │   ├── notify/      # telegram.ts, discord.ts, console.ts
│           │   ├── state/       # gitBranchStore.ts, fsStore.ts (local dev)
│           │   └── auth/        # tokenProvider.ts, githubSecretWriter.ts
│           ├── workspace.ts     # runs/<jobId>/ paths, artifact existence checks
│           └── container.ts     # builds adapters from config (composition root)
├── scripts/
│   └── oauth/                   # one-time local consent helpers: youtube-auth.ts, tiktok-auth.ts, meta-auth.ts
└── runs/                        # gitignored: per-job workspaces (local + CI scratch)
```

### Structure Rationale

- **`packages/core` separate from both apps:** The `RenderProps` zod schema is the contract between the pipeline and Remotion. Remotion uses it for `<Composition schema>` (Studio gets typed, editable props) and the pipeline validates against it before calling `renderMedia`. If this contract drifts, renders fail at runtime in CI, which is the most expensive place to find out.
- **`apps/video` as its own Remotion project:** Remotion Studio (`npx remotion studio`) runs against fixtures with no pipeline, LLM, or API keys. The pipeline calls `bundle({ entryPoint: apps/video/src/index.ts })` programmatically.
- **`adapters/` grouped by port, `fake.ts`/`dryRun.ts` everywhere:** You can run the whole pipeline offline and for free, and CI tests exercise the real orchestrator.
- **`config/prompts/` as files:** Prompts change often. Version them, and record the prompt version in each job record so you can correlate quality and fact-check failures with prompt changes later.
- **`scripts/oauth/`:** Getting the OAuth consent is the only human step. Make it a repeatable local script that prints the refresh token / sets the secret through `gh`.
- **Not Nx/Turborepo:** Three packages don't need a build-graph tool. Plain pnpm workspaces + `tsx` for running TS directly is enough.

---

## Architectural Patterns

### Pattern 1: Ports and Adapters for every external service

**What:** Stages depend on interfaces in `core/ports`. `container.ts` reads config and instantiates the concrete adapters.
**When to use:** Always here. The PROJECT requires swappable LLM, TTS and topic source, and four publishers that come online at different times.
**Trade-offs:** A small amount of boilerplate. In return you get free offline tests, provider swaps through config, and platforms enabled one at a time.

```typescript
// packages/core/src/ports/publisher.ts
export type Platform = 'youtube' | 'tiktok' | 'instagram' | 'facebook';
export interface PostResult { platform: Platform; postId: string; url?: string; visibility: 'public'|'private'|'self_only'; }
export interface Publisher {
  readonly platform: Platform;
  /** Upload + publish. Must embed job.ref in description/caption for later reconciliation. */
  publish(input: { job: JobRecord; videoPath: string; meta: PlatformMetadata }): Promise<PostResult>;
  /** Find an existing post for this job (used before any retry). Return null if none. */
  find(jobRef: string): Promise<PostResult | null>;
}

// packages/core/src/ports/tts.ts
export interface TtsResult { audioPath: string; durationMs: number; words?: { text: string; startMs: number; endMs: number }[]; }
export interface TtsProvider { synthesize(text: string, opts: { voice: string; outPath: string }): Promise<TtsResult>; }
```

### Pattern 2: Checkpointed stage pipeline (artifact-per-stage)

**What:** Each stage reads prior artifacts from `runs/<jobId>/` and writes exactly one artifact. The orchestrator skips a stage whose artifact already exists and validates against its schema.
**When to use:** Any multi-step batch job where steps cost money (LLM/TTS) or time (render) and the run can die partway (CI timeouts, API errors).
**Trade-offs:** Disk I/O and schema discipline. Huge debugging win: a failed CI run's artifact bundle can be downloaded and replayed locally from any stage.

```
runs/<jobId>/
  topic.json  safety.json  script.json  factcheck.json  visuals.json
  narration.mp3  narration.json(words,duration)  captions.json
  public/  (bg clips, audio copied here -> Remotion publicDir)
  props.json  video.mp4  metadata.json
```

```typescript
async function runStage<T>(job: Job, name: StageName, schema: ZodType<T>, fn: () => Promise<T>): Promise<T> {
  const p = job.path(`${name}.json`);
  if (await exists(p)) return schema.parse(await readJson(p));
  const out = schema.parse(await fn());
  await writeJsonAtomic(p, out);          // write tmp + rename
  return out;
}
```

### Pattern 3: Per-platform publish state machine with reconcile-before-retry

**What:** Every job record has an independent status per platform:

```
disabled ─(platform enabled)→ pending → uploading → posted{postId,url,at}
                                  ↑         │
                                  │         ├─(error, attempts < max)→ failed{attempts,lastError,nextAttemptAfter} → pending
                                  │         └─(run died mid-call)→ stays "uploading"
                                  └── reconcile: publisher.find(job.ref)
                                         found → posted
                                         not found (and uploading older than T) → pending
```

Rules:
1. Persist `uploading` (commit+push to state branch) **before** calling the platform.
2. Persist `posted` **immediately** after success, before touching the next platform.
3. On every run, before producing new content, load all jobs where any platform is `pending|failed|uploading`, with `createdAt` < 7 days, and call `find()` before re-publishing anything in `uploading`.
4. A platform failure never blocks the other platforms. YouTube runs first (core value).

**Embedding a job ref:** Put a short, stable token (e.g. `#eli5x7k2q` hashtag or a trailing `ref:x7k2q` line) in the description/caption so `find()` can locate the post:
- YouTube: list the channel's uploads playlist (`playlistItems.list`, cheap) and match the description. Avoid `search.list` (100 quota units/call).
- TikTok: `publish_id` returned at init → persist it right away in an `initiated{publishId}` sub-state, then poll `/post/publish/status/fetch/`. The publish_id is the idempotency handle.
- IG: persist the container id after step 1. On retry, check the container status and call `media_publish` only if it isn't already published. Fall back to listing recent `/{ig-user-id}/media` captions.
- FB Reels: persist `video_id` from `upload_phase=start`. Check the video status before re-uploading.

**Trade-offs:** A few extra state commits per run (cheap). There's still a narrow window for a duplicate post: the platform accepted the post, but `find()` can't see it yet because of indexing delay. Mitigate by requiring `uploading` to be older than ~30 min before treating "not found" as "not posted".

```typescript
type PlatformState =
  | { s: 'disabled' } | { s: 'pending' }
  | { s: 'uploading'; since: string; handle?: string /* publishId / containerId / videoId */ }
  | { s: 'posted'; postId: string; url?: string; visibility: string; at: string }
  | { s: 'failed'; attempts: number; lastError: string; retryAfter: string }
  | { s: 'abandoned'; reason: string };
```

### Pattern 4: Git-branch state store

**What:** A separate orphan branch `state` holds `topics.json`, `jobs/<jobId>.json`, `runs.log.jsonl`. The workflow checks it out into `./.state`. `StateStore.save()` does `git add && git commit && git pull --rebase && git push`, with retry.
**Why this over the alternatives:**
| Option | Verdict |
|--------|---------|
| Actions cache | **No.** Evicted after 7 days without access and is best-effort. Losing the topic ledger means duplicate topics. |
| Commit state to `main` | **No.** Noisy history, triggers push-workflows, mixes code and data. |
| Orphan `state` branch | **Yes (v1).** Free, durable, auditable (git log = history of every post), easy to inspect/fix by hand, works for a VPS move too. |
| Turso / Cloudflare D1 / Supabase free tier | Good v2 option if you need queries (analytics). Adds an account + secret. `StateStore` interface makes the swap cheap. |
| Actions artifacts for state | No. Awkward to "get latest", and retention-limited. |

**Requirements:** `permissions: contents: write` on the workflow. `concurrency: group: eli5-pipeline` so two runs never write at once. One file per job keeps rebase conflicts to almost nothing. `topics.json` is append-mostly, and a conflict there is resolved by union-merge in code.

### Pattern 5: Token provider with synchronous write-back

**What:** Publishers ask `TokenProvider.get(platform)` for an access token. It exchanges the refresh token. If the response contains a *different* refresh token, it writes it back **before** returning the access token.

Token behavior per platform (verified):
| Platform | Stored secret | Lifetime | Rotation | Handling |
|----------|---------------|----------|----------|----------|
| YouTube (Google OAuth) | refresh token + client id/secret | Long-lived **only if the OAuth app is in "Production" publishing status**. In "Testing" with `youtube.upload` scope, the refresh token **expires after 7 days** | Not normally rotated | Publish the consent screen to Production (unverified is OK for your own account; you'll see a warning on consent). Alert on `invalid_grant`. |
| TikTok | refresh token + client key/secret | Access 24h, refresh 365 days | **May rotate**: "You must use the newly-returned token if the value is different" | Write back via `gh secret set`. Weekly token-maintenance refresh. Alert 30 days before the 365-day expiry (record issue date in state). |
| Facebook Page Reels | Page access token derived from a long-lived user token | Doesn't expire (invalidated by password change / permission removal) | No | Store directly. Health-check weekly with `/me?fields=id`. |
| Instagram (via Facebook Login / Page) | Same Page token path | As above | No | **Prefer this path:** one non-expiring token covers both FB and IG. |
| Instagram (via Instagram Login API) | Long-lived IG user token | 60 days, refreshable after 24h | Yes (refresh extends) | Only if you choose IG Login. Then token-maintenance must refresh at least every ~50 days. |

**Write-back mechanism:** A fine-grained PAT scoped to this repo with "Secrets: read & write", stored as `GH_SECRETS_PAT`. The workflow can then run `gh secret set TIKTOK_REFRESH_TOKEN --body "$NEW"`. The default `GITHUB_TOKEN` cannot write secrets. Also mask the new value (`::add-mask::`) before any logging.
**Fallback design (if you'd rather not have a PAT):** Store rotating tokens in the state branch encrypted with `age`/libsodium, with the key in a secret. This works too, but you then hold a secret in git, so the PAT approach is cleaner.

---

## Data Flow

### Main production flow (one run)

```
cron (e.g. "17 9,21 * * *" UTC; never :00)
  ↓
[checkout code] → [checkout state branch → .state/] → [env: secrets]
  ↓
Orchestrator.reconcileAndRetry()
  for job in StateStore.jobsNeedingPublish():
     ArtifactStore.restore(job)  (download artifact by job.artifactRunId)
     for platform in enabledPlatforms: reconcile → maybe publish → save state
  ↓
Orchestrator.produce(count=1)
  loop up to MAX_TOPIC_ATTEMPTS (e.g. 5):
     TopicSource.candidates() → dedupe(StateStore.topics) → SafetyFilter
       → ScriptWriter → FactChecker
     fail?  StateStore.markTopic(rejected, reason); save; continue
     pass?  break
  ↓  (jobId created; JobRecord saved with status=producing)
VisualPlanner → TTS → CaptionAligner → StockFootage(download) → build RenderProps(validate)
  ↓
Renderer.render(props) → runs/<jobId>/video.mp4  (ffprobe-check: duration 61–90s, 1080x1920, audio present)
  ↓
MetadataGenerator → metadata.json
  ↓
JobRecord.status=rendered; save   ── workflow step: upload-artifact runs/<jobId>/ (retention 14d)
  ↓                                  record artifact run-id in job
Publish fan-out (sequential, YouTube first): each platform → state machine (Pattern 3)
  ↓
Notifier: summary (links per platform, private/public visibility, failures)
  ↓
StateStore.save(final) → push state branch
```

Note: The artifact upload has to happen *before* publishing, so the video survives a mid-publish crash. If you do it with `actions/upload-artifact`, split the CLI into two invocations within the job (`eli5 produce` → upload-artifact step → `eli5 publish --pending`). Alternatively, call the artifact API from Node with `@actions/artifact`. The two-step workflow is simpler and more transparent. Recommended.

### Data contracts between stages (direction is strictly left→right)

```
Topic ──► Script ──► FactCheck(pass) ──► VisualPlan ──► Narration{audio,words,duration}
                                                              │
                                     Captions[] ◄─────────────┘
VisualPlan + Narration + Captions + StockClips ──► RenderProps ──► video.mp4
Script + Topic ──► PlatformMetadata{youtube,tiktok,instagram,facebook}
video.mp4 + PlatformMetadata + JobRecord ──► Publisher ──► PostResult ──► JobRecord
```

**Timing authority:** The narration duration drives composition length. Use Remotion `calculateMetadata` to set `durationInFrames = ceil((narrationMs + outroMs) / 1000 * fps)`. Scene boundaries are derived from caption word timings (each beat's first and last words), not from LLM-guessed seconds. If narration lands outside 61–90s, regenerate the script with a corrected word target *before* rendering. A cheap retry beats an expensive render.

### Key Data Flows

1. **Topic ledger flow:** TopicSource → normalize (lowercase, strip "ELI5:", hash) → check `topics.json` (used | rejected | in-flight) → write `in-flight` on selection → `used` on render success or `rejected{reason}` on safety/fact-check failure. Rejected topics are never retried automatically.
2. **Video asset flow:** Pexels/Pixabay download → `runs/<jobId>/public/bg/*.mp4` → Remotion `bundle({ publicDir })` or copy into the bundle's public dir → `staticFile()` / `<OffthreadVideo>` in composition. Don't pass remote URLs into the render. Network flakiness mid-render is a common failure mode. (MEDIUM: verify the `publicDir` bundle option against the Remotion version you install.)
3. **Video delivery flow:** `video.mp4` on the runner disk → direct binary upload to each platform. No intermediate hosting. Actions artifact is only for cross-run retry.
4. **Secrets flow:** GitHub Secrets → env → TokenProvider → (rotation) → `gh secret set` → GitHub Secrets. Secrets never touch the state branch or the artifact bundle.
5. **Notification flow:** Each terminal event (posted / failed / abandoned / topic-exhausted / token-expiring) → Notifier. The final summary is sent once per run. Notifier errors are swallowed and logged.

---

## Video Hosting for Meta: decision

**Verified:** Public hosting is not required.
- **Instagram Reels:** `POST /{ig-user-id}/media` with `media_type=REELS&upload_type=resumable` → `POST https://rupload.facebook.com/ig-api-upload/<ver>/<container-id>` with `Authorization: OAuth <token>`, `offset: 0`, `file_size: <bytes>`, binary body → poll container `status_code` until `FINISHED` → `POST /{ig-user-id}/media_publish?creation_id=…`. Resumable via `offset`.
- **Facebook Page Reels:** `POST /{page-id}/video_reels upload_phase=start` → upload binary to `rupload.facebook.com/video-upload/<ver>/<video-id>` (`application/octet-stream`, `offset`, `file_size`) → `POST /{page-id}/video_reels upload_phase=finish&video_state=PUBLISHED`. Duration 3–90s. 30 API-published reels per 24h per page. Note: **90s is a hard max**, so the 61–90s target must actually stay ≤90s, including the outro.
- **TikTok:** use `FILE_UPLOAD` (5–64 MB chunks; a 90s 1080p short is usually <64 MB, i.e. a single chunk). `PULL_FROM_URL` requires verified domain/URL-prefix ownership, so avoid it.

**If you ever need a public URL** (e.g. a third-party scheduler): Cloudflare R2 (zero egress, 10 GB free) with a presigned GET URL, 1h expiry. GitHub Release assets technically work, but they make the video public and permanent before it's posted, so don't use them. Treat R2 as an `ArtifactStore` adapter, not a v1 requirement.

---

## CI Runtime: Docker vs native

**Recommendation:** Build a Docker runtime image and run the scheduled job inside it with `jobs.produce.container: ghcr.io/<owner>/eli5-runtime:<sha|latest>`.

| Factor | Native (`setup-node` + apt in each run) | Docker container job (recommended) |
|--------|----------------------------------------|-------------------------------------|
| Portability to VPS (stated constraint) | Must re-create the env by hand | Same image runs anywhere (`docker run … eli5 run`) |
| Chrome Headless Shell + libs + fonts | Re-installed/cached per run, can drift | Baked in. Reproducible |
| Per-run overhead | ~1–2 min apt + browser download (cacheable) | Image pull ~30–60s for ~1 GB |
| Debuggability | Simple | Simple. Reproduce exactly with `docker run` locally |

Image contents (per Remotion's Docker guide): `node:22-bookworm-slim` (Debian, **not Alpine**: Remotion's Rust parts are slow/buggy on musl), apt libs `libnss3 libdbus-1-3 libatk1.0-0 libgbm-dev libasound2 libxrandr2 libxkbcommon-dev libxfixes3 libxcomposite1 libxdamage1 libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2`, `fonts-noto-color-emoji`, your brand fonts, `npx remotion browser ensure` at build time, and `git` + `gh` CLI (for state push and secret write-back). Remotion bundles its own ffmpeg/ffprobe in v4, so no system ffmpeg is needed. If you use whisper.cpp for alignment, bake the binary and a small model (`base.en`) into the image as well.

Render settings: enable `enableMultiProcessOnLinux` (Remotion's Docker guide recommends it), concurrency ≈ vCPU count. Use a **private repo**: scheduled workflows in public repos get auto-disabled after 60 days without activity, and secrets/state are safer private. Private repos get the 2-vCPU standard runner and 2,000 free min/month (Free plan). Budget estimate: 60 runs/month × ~10–15 min ≈ 600–900 min. It fits, but measure render time early (MEDIUM: depends heavily on scene complexity).

Set `timeout-minutes` (e.g. 45) on the job. Schedule at off-hour minutes (GitHub warns that scheduled runs are delayed or *dropped* under load at the top of the hour). Since a cron run can be dropped, the second daily run should also catch up: if the earlier slot produced nothing today, produce 2.

---

## Local Dev / Preview Loop

1. **Visual work:** `pnpm studio` runs Remotion Studio on `apps/video` with fixture `RenderProps` (checked-in sample audio, captions, clips). Iterate on scenes and captions with hot reload. No API keys needed.
2. **Content work:** `pnpm eli5 run --until factcheck --providers llm=anthropic,tts=fake` iterates on prompts and only spends LLM tokens.
3. **Full local run, no publishing:** `pnpm eli5 run --publishers dryRun --state fs` writes everything to `runs/<jobId>/` and `.state-local/`.
4. **Replay a CI failure:** download the CI artifact bundle → `pnpm eli5 stage render --job <id>` (checkpointing skips completed stages).
5. **Load a real job into Studio:** `pnpm studio --props runs/<jobId>/props.json` lets you visually debug what CI rendered.
6. **Container parity check:** `docker run --rm -v $PWD/runs:/app/runs eli5-runtime eli5 stage render --job <id>` catches font/Chrome diffs before CI. (On Apple Silicon, build `--platform linux/amd64` to match CI, which is slower but faithful. Or accept arm64 locally for speed.)
7. **CI smoke test (`ci.yml`):** typecheck + unit tests + render the fixture job at low resolution/short duration so composition regressions show up on every push.

---

## Suggested Build Order (dependencies drive this)

```
[1] core schemas + ports + workspace/checkpointing + fs StateStore + fake adapters
        │
        ├──► [2] Content: TopicSource(seed/reddit) → Safety → Script → FactCheck (LlmClient: Anthropic)
        │           │
        │           └──► [3] Narration: TtsProvider(Edge) + CaptionAligner (+ duration control loop)
        │                       │
[4] apps/video composition w/ fixtures (can run in PARALLEL with 2–3; needs only RenderProps schema)
        │                       │
        └──────────► [5] Render stage: VisualPlanner + StockFootage + renderMedia + output validation
                                │
                                └──► [6] CI runtime: Dockerfile, produce.yml, git state branch,
                                │        artifacts, Notifier  →  end-to-end on schedule with dryRun publisher
                                │
                                └──► [7] YouTube publisher + TokenProvider + metadata + job state machine
                                │        + reconcile  ==> CORE VALUE met (daily video on YouTube)
                                │
                                └──► [8] TikTok publisher (works as SELF_ONLY before audit)
                                └──► [9] Meta publishers (IG + FB Reels, binary upload) after app review
                                └──► [10] token-maintenance workflow, retry.yml, catch-up logic, hardening
```

**Ordering rationale:**
- **Schemas first** because `RenderProps` and `JobRecord` are the two contracts everything else hangs off. Changing them later ripples through every stage.
- **The Remotion composition can be built in parallel** with content and TTS once `RenderProps` is fixed. It's the largest UI effort and needs no backend.
- **Caption timing before the render stage**, because scene timing derives from word timings. Building render first with fake timings leads to rework.
- **CI and state before publishers:** idempotency depends on durable state across stateless runs. Building uploaders before the state store invites duplicate posts during testing.
- **YouTube first** (core value, no audit blocker for private uploads). TikTok and Meta are gated on external approvals: start those applications in phase 1 (paperwork), implement in phases 8–9.
- **Token maintenance last but not optional.** TikTok rotation and Google's Testing-mode 7-day expiry are silent killers that show up 1–7 days after "it works".

**Research flags:**
- Phase 3 (TTS/captions): Edge-TTS is an unofficial endpoint (npm `msedge-tts` or similar). Check it still returns word boundaries and isn't being blocked from datacenter IPs (GitHub runners). Keep the whisper.cpp fallback ready. **Needs phase research.**
- Phase 5 (render): measure render time on a 2-vCPU runner early; check `publicDir`/asset-serving approach for the installed Remotion version.
- Phase 7 (YouTube): the quota cost for `videos.insert` has changed recently, and sources disagree on the current value. At 2/day this isn't a constraint, but confirm on `developers.google.com/youtube/v3/determine_quota_cost`. Unverified API projects upload as **private** until the API audit passes, so the state model must record `visibility`.
- Phase 9 (Meta): app review requirements for `instagram_content_publish` / `pages_manage_posts`. Choose IG via Facebook Login (non-expiring Page token) unless review forces IG Login.

---

## Scaling Considerations

The "users" here are videos per day and platforms.

| Scale | Architecture Adjustments |
|-------|--------------------------|
| 2 videos/day, 4 platforms (v1) | Everything above. Single job, sequential, git state, Actions artifacts |
| 5–10 videos/day or multiple channels | Matrix job per video (each with its own jobId). Serialize state writes via `concurrency` or a single "commit state" final job. Consider larger runners or self-hosted VPS (same image) |
| Many channels/languages | Move state to SQLite/Turso, artifacts to R2, render via `@remotion/lambda` or a VPS worker. Ports/adapters make each swap local |

### Scaling Priorities

1. **First bottleneck: Actions minutes (private repo, 2,000/mo).** Render time dominates. Fix: optimize composition (avoid heavy CSS filters/blur, pre-scale stock clips), or move to a cheap VPS running the same image + system cron.
2. **Second bottleneck: platform rate limits and spam heuristics,** not compute. FB Reels: 30 API posts/24h/page. New-account spam flags are the real limit at 2/day, which is a product decision, not an architecture one.

---

## Anti-Patterns

### Anti-Pattern 1: One giant script with try/catch around everything
**What people do:** `main.ts` calls the LLM, TTS, render, and all uploads in sequence. On error it retries the whole thing next run.
**Why it's wrong:** A TikTok failure leads to re-rendering and re-posting to YouTube (duplicate), plus wasted LLM/TTS spend and minutes.
**Do this instead:** Checkpointed stages + per-platform state machine + reconcile-before-retry.

### Anti-Pattern 2: State in Actions cache or only in the runner filesystem
**What people do:** `actions/cache` for `used-topics.json`.
**Why it's wrong:** Caches are evicted after 7 days unused and are best-effort. A lost ledger means duplicate topics and possibly duplicate posts.
**Do this instead:** Orphan `state` branch (v1) or an external DB behind `StateStore`.

### Anti-Pattern 3: Hosting videos publicly so Meta can pull them
**What people do:** Upload the mp4 to a GitHub Release or public bucket and pass `video_url`.
**Why it's wrong:** Unnecessary infra, the video is public before posting, and URLs get scraped. Meta rejects some hosts (fbcdn URLs) and pulls can time out.
**Do this instead:** Resumable binary upload via `rupload.facebook.com` for both IG and FB.

### Anti-Pattern 4: Letting the LLM decide timing
**What people do:** The LLM outputs "scene 2: 0:12–0:24" and the composition uses that.
**Why it's wrong:** TTS pacing never matches. Captions and visuals drift, and the video can exceed 90s (a hard FB Reels limit) or fall under 61s (loses TikTok Creator Rewards eligibility).
**Do this instead:** Narration audio is the clock. Derive scene bounds from word timings and enforce duration with a pre-render check.

### Anti-Pattern 5: Platform SDK types leaking into stages
**What people do:** Stages construct `googleapis` request objects directly.
**Why it's wrong:** You can't dry-run or test, and swapping or adding platforms touches core logic.
**Do this instead:** The `Publisher` port with `PlatformMetadata` from core. Adapters own all SDK specifics.

### Anti-Pattern 6: Google OAuth app left in "Testing"
**What people do:** Create the OAuth client, add yourself as a test user, get a refresh token, and ship.
**Why it's wrong:** With the `youtube.upload` scope, the refresh token expires after 7 days, and uploads silently stop a week after launch.
**Do this instead:** Set the consent screen publishing status to Production before minting the refresh token, and alert on `invalid_grant`.

### Anti-Pattern 7: Unbounded topic retry loop
**What people do:** `while (!factcheck.pass) nextTopic()`.
**Why it's wrong:** A prompt regression or LLM outage burns tokens and minutes until timeout.
**Do this instead:** `MAX_TOPIC_ATTEMPTS` + a wall-clock budget. On exhaustion, notify "no video today: N topics rejected, reasons…" and exit non-zero.

---

## Integration Points

### External Services

| Service | Integration Pattern | Notes |
|---------|---------------------|-------|
| Anthropic (Claude Haiku 4.5 default) | `LlmClient` adapter, structured JSON output validated with zod, retry on schema failure (max 2) | Use a different model or temperature for fact-check than for script, to reduce self-agreement |
| Reddit | `TopicSource` adapter, titles only | Commercial-use terms are restrictive. Keep `llmList`/`seedFile` adapters as a drop-in replacement |
| Edge-TTS | `TtsProvider` adapter over the unofficial WebSocket endpoint | Free, provides word boundaries. Unofficial, so it can break. Fallback provider via config |
| OpenAI TTS / ElevenLabs | `TtsProvider` adapters | OpenAI TTS has no word timings, so it needs whisper alignment. ElevenLabs has a with-timestamps endpoint |
| Pexels / Pixabay | `StockFootageSource`, download to disk | Store attribution in job record. Pick portrait or crop-safe clips |
| YouTube Data API v3 | Resumable upload `videos.insert`, OAuth refresh token | Unverified project uploads stay private until audit. Set `selfDeclaredMadeForKids=false`, plus the "altered/synthetic content" disclosure where applicable |
| TikTok Content Posting API | `FILE_UPLOAD`, `publish_id` → status poll | Unaudited apps can only post `SELF_ONLY`. Refresh token rotates (365d) |
| Instagram Graph API | Container (REELS, resumable) → rupload → status poll → media_publish | Needs IG Business/Creator account linked to a FB Page + app review |
| Facebook Page Reels API | `video_reels` start → rupload → finish | 3–90s, 30 posts/24h/page, `pages_manage_posts` etc. |
| Telegram / Discord | Bot `sendMessage` / webhook POST | 5s timeout, never fails the run |
| GitHub (self) | git push to `state` branch (`GITHUB_TOKEN` contents:write), `gh secret set` (fine-grained PAT), artifacts | Cross-run artifact download needs `run-id` + token (`actions/download-artifact@v4`, MEDIUM, verify) |

### Internal Boundaries

| Boundary | Communication | Notes |
|----------|---------------|-------|
| pipeline ↔ video (Remotion) | `RenderProps` JSON (zod schema in core) via `renderMedia({ inputProps })` | The only coupling. Studio uses the same schema |
| stages ↔ stages | Files in `runs/<jobId>/`, schema-validated on read | Enables replay and resume |
| stages ↔ external services | Ports only (`core/ports`) | Composition root in `container.ts` |
| orchestrator ↔ state | `StateStore` interface, saved after each transition | Push failures retried with rebase. Fatal if still failing (better to stop than risk duplicate posts) |
| workflow steps ↔ CLI | Exit codes + `runs/<jobId>/` on disk + `$GITHUB_OUTPUT` (jobId) | Two CLI invocations (`produce`, `publish`) with artifact upload between them |

---

## Sources

- Instagram resumable Reels upload (binary, rupload.facebook.com): https://developers.facebook.com/docs/instagram-platform/content-publishing/resumable-uploads (HIGH)
- Facebook Page Reels publishing (start/upload/finish, local file or file_url, 3–90s, 30/24h): https://developers.facebook.com/docs/video-api/guides/reels-publishing (HIGH)
- TikTok media transfer (FILE_UPLOAD vs PULL_FROM_URL, domain verification, chunk sizes): https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide (HIGH)
- TikTok token lifetimes and refresh-token rotation: https://developers.tiktok.com/doc/oauth-user-access-token-management (HIGH)
- Google OAuth Testing-mode 7-day refresh token expiry: https://newscrewdriver.com/2023/02/04/google-oauth-test-tokens-expire-weekly/ , https://www.nango.dev/blog/google-oauth-invalid-grant-token-has-been-expired-or-revoked , https://discuss.google.dev/t/oauth2-refresh-token-expiration-and-youtube-api-v3/160874 (MEDIUM, consistent across sources, matches Google's documented policy)
- Instagram Login long-lived tokens (60d, refresh): https://developers.facebook.com/documentation/instagram-platform/reference/refresh_access_token (HIGH)
- Remotion Docker guide (bookworm-slim, apt libs, browser ensure, enableMultiProcessOnLinux, no Alpine): https://www.remotion.dev/docs/docker (HIGH)
- Remotion SSR options (Node APIs, GitHub Actions, Lambda): https://www.remotion.dev/docs/ssr (HIGH)
- GitHub Actions schedule caveats (delays/drops at top of hour, default branch only, 60-day auto-disable in public repos): https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows (HIGH)
- GitHub Actions cache eviction (7 days, 10 GB): https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching (HIGH)
- YouTube quota cost for videos.insert (recently changed, sources conflict): https://developers.google.com/youtube/v3/determine_quota_cost , https://www.getphyllo.com/post/is-the-youtube-api-free-in-2026-quota-limits-costs-when-to-pay (LOW-MEDIUM, verify at implementation)
- Design patterns (ports/adapters, checkpointed stages, reconcile-before-retry, git-branch state): design judgment applied to the verified constraints above (MEDIUM)

---
*Architecture research for: automated faceless short-form video pipeline (ELI5 Shorts Engine)*
*Researched: 2026-10-29*
