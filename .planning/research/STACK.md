# Stack Research

**Domain:** Automated faceless short-form video pipeline (ELI5 explainers): topic ingestion, LLM script and fact-check, TTS with word timings, Remotion render, multi-platform upload, run on a GitHub Actions cron
**Researched:** 2026-10-29
**Confidence:** MEDIUM-HIGH overall. Versions come from the npm registry on 2026-10-29. Platform limits come from official docs fetched the same day. A few points are flagged LOW where only community sources exist.

---

## Changes to Assumptions in PROJECT.md (read first)

Research found five facts that change decisions already written into PROJECT.md:

| PROJECT.md assumption | 2026 reality | Impact |
|---|---|---|
| Default LLM `claude-haiku-4-5-20251001` | Now listed as **Legacy**. The deprecations page gives its retirement as "not sooner than **October 15, 2026**", a date that has already passed. Anthropic only guarantees 60 days' notice before retiring it. The current model is **`claude-haiku-5-5`** at $0.10 / $0.50 per MTok (prompts under 100k tokens), about **10x cheaper** than Haiku 4.5 ($1 / $5). | **Make `claude-haiku-5-5` the default.** Keep the model id in config. Haiku 4.5 still works today but could get a retirement notice at any time. (HIGH: platform.claude.com models, deprecations and pricing pages) |
| Can set `temperature` for script variety | API version `2026-10-21` **removes `temperature`, `top_p` and `top_k`** (400 error). Earlier versions also reject non-default values on Claude 4.7+ models. | Get variety through prompting (persona and angle seeds), not sampling parameters. Provider adapters must not send temperature to Anthropic. (HIGH) |
| OpenAI TTS is a paid option | `tts-1`, `tts-1-hd` and `gpt-4o-mini-tts` are **deprecated and shut down January 6, 2027**. The replacement is the Realtime API (`gpt-realtime-2.1-mini`), which does not fit batch TTS well. | **Do not build an OpenAI TTS provider.** Use ElevenLabs as the paid option and Azure AI Speech as the official free/cheap fallback. (HIGH: developers.openai.com TTS guide) |
| YouTube upload costs 1,600 quota units (about 6/day), and unverified apps upload as private | Current docs: `videos.insert` costs **1 unit in a separate "Video Uploads" bucket of 100 calls/day**. The videos.insert page says videos from unverified API projects are **not** restricted to private. | YouTube quota is no longer a constraint at 2 videos/day. Still verify on the first real upload, because older guidance said the opposite. (MEDIUM-HIGH: official docs, very recent change) |
| Reddit API keys are self-service | Since **Nov 11, 2025**, Reddit closed self-service Data API access. New OAuth apps need manual approval under the "Responsible Builder Policy". Commercial use needs a separate agreement. | Treat Reddit as **optional and unreliable**. The pluggable topic source in PROJECT.md is now mandatory: build the LLM-generated topic bank first and add Reddit as a plug-in. (MEDIUM: r/redditdev announcement, multiple mirrors) |

---

## Recommended Stack

### Core Technologies

| Technology | Version | Purpose | Why Recommended | Confidence |
|---|---|---|---|---|
| Node.js | **24.x LTS ("Krypton", 24.22.x)** | Runtime | Node 24 is in maintenance-grade LTS and well tested with Remotion (Remotion's Docker guide uses `node:22-bookworm-slim`; 24 is a safe step up). Node 26 became LTS this month (26.13.0 on 2026-10-28), so its ecosystem has not settled yet. `@elevenlabs/elevenlabs-js` needs `>=22`. | HIGH |
| TypeScript | **6.0.x** (not 7.x) | Types | TS 7.0 (the native Go compiler) shipped July 2026, but `typescript-eslint` 8.72 peer-requires `typescript >=4.8.4 <6.1.0`. Stay on 6.0.x until lint tooling supports 7. | HIGH |
| tsx | 4.23.x | Run TS scripts directly (`tsx src/run.ts`) | Zero-config ESM TS execution for the orchestrator. Node's built-in type stripping can't handle enums or parameter properties and needs explicit `.ts` import extensions; tsx avoids those problems. | HIGH |
| Remotion (`remotion`, `@remotion/cli`, `@remotion/renderer`, `@remotion/bundler`) | **4.0.539** (pin exact, all `@remotion/*` must match) | Programmatic 1080x1920 rendering with React | This is the only mature React/TS video renderer. `renderMedia()` from `@remotion/renderer` runs headless on Linux CI. The **free license covers individuals and companies with up to 3 employees, including commercial use**. LICENSE.md mentions changes coming in Remotion 5.0, so re-check on upgrade. | HIGH |
| `@remotion/captions` | 4.0.539 | Standard `Caption` type plus `createTikTokStyleCaptions()` for word-by-word or paged captions | This is the official interchange format. Whisper.cpp, OpenAI Whisper and ElevenLabs transcripts all convert into `Caption[]`. Note: the `text` field must include the **leading space** before each word, or pages merge. | HIGH |
| `@remotion/media` | 4.0.539 | `<Video>` / `<Audio>` tags | Remotion docs now call this the **recommended** media tag set for new projects, in place of the `remotion` package's `<OffthreadVideo>` / `<Audio>`. | HIGH |
| Anthropic TS SDK `@anthropic-ai/sdk` | **1.3.0** | Script generation, fact-check and metadata | The 1.x line (1.0.0 on 2026-10-21) targets the current API version. Use it directly behind a small `LlmProvider` interface. Use JSON-schema structured outputs or a single forced tool call, then validate with Zod. | HIGH |
| Zod | 4.6.x | Validate LLM JSON (script, fact-check score, metadata) and config/env | LLM output is untrusted input. Schema validation lets the pipeline reject and retry instead of rendering garbage. | HIGH |

### TTS (pluggable, `TtsProvider` returns `{ audioPath, captions: Caption[] }`)

| Provider | Library | Version | Word timings | Role | Confidence |
|---|---|---|---|---|---|
| **Edge TTS (default, free)** | `msedge-tts` | **2.1.1** (updated 2026-10-25) | Yes: `setMetadata(voice, format, { wordBoundaryEnabled: true })` emits `WordBoundary` with offset and duration in 100-ns ticks | Default | MEDIUM: this is an **unofficial** reverse-engineered endpoint. The library is actively maintained and includes 403 clock-skew (Sec-MS-GEC) auto-correction, but Microsoft can break it at any time. |
| **Azure AI Speech (official free fallback)** | `microsoft-cognitiveservices-speech-sdk` | 1.53.0 | Yes: `wordBoundary` event on `SpeechSynthesizer` | Fallback when Edge breaks. It uses the **same neural voices** as Edge, so output sounds identical. The F0 free tier gives **0.5M characters/month**, about 400 videos at ~1,200 chars each, so it covers 60/month with headroom. | HIGH (official) |
| **ElevenLabs (paid quality upgrade)** | `@elevenlabs/elevenlabs-js` | **2.75.0** (do not use the old `elevenlabs` package) | Yes: `POST /v1/text-to-speech/{voice_id}/with-timestamps` returns per-character `alignment` (and `normalized_alignment`). Fold characters into words. `@remotion/elevenlabs` 4.0.539 has `elevenLabsTranscriptToCaptions()`. | Paid option | HIGH |
| **Whisper alignment (universal fallback)** | `@remotion/install-whisper-cpp` | 4.0.539 | `transcribe({ tokenLevelTimestamps: true })` then `toCaptions()` gives `Caption[]` | Used when a provider returns no timings, or to re-time after audio post-processing. Input must be **16 kHz 16-bit mono WAV**. whisper.cpp >= 1.7.3 needs `cmake`, which ubuntu-latest has. Cache the built binary and `base.en`/`small.en` model with `actions/cache`. | HIGH |

**Do not build:** an OpenAI TTS provider (shuts down 2027-01-06).

### Topic Ingestion (pluggable `TopicSource`)

| Source | Approach | Role | Confidence |
|---|---|---|---|
| **LLM topic bank** | Haiku generates batches of ELI5-style questions by category, deduplicated against used topics | **Primary in v1.** No ToS risk and no external approval needed. | HIGH |
| **Reddit (official Data API)** | Plain `fetch` with OAuth2 client-credentials ("script" app) against `oauth.reddit.com/r/explainlikeimfive/top?t=day` | Plug-in, enabled only **after** Reddit approves the app. Commercial use may need a separate data agreement. | MEDIUM |
| Reddit public `.json` / `.rss` (unauthenticated) | `fetch` | **Avoid in production.** Reddit commonly blocks datacenter IPs such as GitHub Actions runners (403/429), and this use still falls under the Data API terms. | LOW (community reports) |

No Reddit client library is needed. **snoowrap is deprecated on npm** ("Package no longer supported") and unmaintained. You only need about 2 GET calls, so use `fetch`.

### Stock Footage

| Service | Endpoint | Limits / Terms | Role | Confidence |
|---|---|---|---|---|
| **Pexels** | `GET https://api.pexels.com/v1/videos/search?orientation=portrait&size=medium` | 200 req/hour, 20k/month. Credit photographers "when possible". Do not replicate Pexels. | Primary, because it has a **portrait orientation filter** (critical for 9:16). | HIGH |
| **Pixabay** | `GET https://pixabay.com/api/videos/` | 100 req / 60 s. **Responses must be cached 24 h.** Download files rather than hotlink. Attribution is encouraged but not required. | Secondary. It has **no orientation filter for videos**, so you must center-crop landscape clips (fine with Remotion `objectFit: cover`). | HIGH |

Use plain `fetch` for both. The `pexels` npm package (1.4.0) has not been updated since 2024-09 and adds nothing. Download clips to the runner's disk and pass local paths to Remotion through `staticFile`/public dir or an absolute `file://` path. **Do not let Chrome stream remote URLs during render**, because it is slow and flaky.

### Upload / Publishing

| Platform | Library / Method | Key facts (verified 2026-10-29) | Confidence |
|---|---|---|---|
| **YouTube Shorts** | `@googleapis/youtube` **40.0.2** + `google-auth-library` 11.3.x (OAuth2 refresh-token flow). Use the per-API package, not the 188 MB `googleapis` monolith. | `videos.insert` costs 1 unit in a 100/day upload bucket. Set `status.containsSyntheticMedia: true` (AI-content disclosure), `status.selfDeclaredMadeForKids: false`, and `#Shorts` in the title or description. Vertical video <= 3 min is classified as a Short automatically. | HIGH (insert/quota), MEDIUM (Shorts classification) |
| **TikTok** | Plain `fetch` against Content Posting API v2 (no official Node SDK) | `POST /v2/post/publish/creator_info/query/` (required first), then `POST /v2/post/publish/video/init/` with `source_info.source = FILE_UPLOAD` (chunked PUT), then poll `/v2/post/publish/status/fetch/`. Set `post_info.is_aigc: true`. Rate limit is **6 req/min per user token**, and there is a per-creator daily cap. **Unaudited apps can only post with `privacy_level: SELF_ONLY`.** Scope: `video.publish`. Use FILE_UPLOAD, not PULL_FROM_URL (that needs a verified domain). | HIGH |
| **Instagram Reels** | Plain `fetch`, Graph API **v26.0** | Use the **Instagram API with Instagram Login** (`graph.instagram.com`, scopes `instagram_business_basic` and `instagram_business_content_publish`); it no longer needs a linked FB Page. Create container `media_type=REELS` with `upload_type=resumable`, upload bytes to `rupload.facebook.com/ig-api-upload/...`, poll `status_code` about once a minute (up to 5 min), then `media_publish`. Limit: 100 API posts / 24 h. | HIGH |
| **Facebook Reels** | Plain `fetch`, Graph API **v26.0** | `POST /{page-id}/video_reels upload_phase=start`, then upload to `rupload.facebook.com/video-upload/{video-id}`, then `upload_phase=finish` with `video_state=PUBLISHED`. Needs a Page token with `pages_show_list`, `pages_read_engagement` and `pages_manage_posts`. Specs: 9:16, **3-90 s**, 24-60 fps. Limit: 30 API posts / 24 h. | HIGH |

Resumable/binary upload works on all four platforms, so **you do not need public video hosting** (no S3/R2 bucket). Videos stay on the runner disk and expire as GitHub artifacts.

**Duration constraint:** Facebook Reels max is **90 s**. TikTok Creator Rewards needs **> 60 s**. Aim for **62-88 s** to leave a safety margin on both sides, and enforce it as a hard check after TTS by measuring actual audio duration.

### State Persistence

| Recommended | Version | Why | Confidence |
|---|---|---|---|
| **Turso (hosted libSQL) via `@libsql/client`** | 0.18.0 | The free plan (100 DBs, 5 GB, 500M rows read and 10M rows written per month) is far above this workload. **Writes are durable immediately, mid-run.** That is what per-platform idempotency needs: record `youtube_id` the moment the upload returns, before TikTok is attempted. The same client opens `file:./local.db` for local dev and tests, and moves unchanged to a VPS. | MEDIUM-HIGH |
| `drizzle-orm` + `drizzle-kit` | 0.45.4 / 0.31.x | Typed schema and migrations for `topics`, `videos`, `uploads(platform, status, remote_id, attempts)`, `oauth_tokens`. A thin layer that supports libSQL natively. | HIGH |

**Why not committed JSON:** a mid-run crash between upload and commit loses the post ID, which leads to a duplicate post (the failure PROJECT.md explicitly calls out). Concurrent runs also hit git push races. **Why not a SQLite file as an artifact or cache:** Actions cache is immutable per key and best-effort, and artifacts are not designed as mutable state. **Why not Supabase:** free projects **pause after about 1 week of inactivity** (LOW confidence on the current exact policy). It also brings Postgres, auth and other features this project doesn't need.

**Refreshed OAuth tokens also go in the DB.** TikTok access tokens last about 24 h and rotate the refresh token. Instagram long-lived tokens last about 60 days and must be refreshed. GitHub Actions cannot update its own secrets without a PAT. Store tokens encrypted (AES-GCM with a key held in GH Secrets) in an `oauth_tokens` table. Keep only bootstrap client IDs and secrets in GH Secrets.

### Notifications

| Channel | Method | Why | Confidence |
|---|---|---|---|
| **Telegram** | Plain `fetch` to `https://api.telegram.org/bot<token>/sendMessage` (`parse_mode: HTML`) | One endpoint. A bot framework (`grammy` 1.46) is unnecessary for send-only use. | HIGH |
| **Discord** | Plain `fetch` POST to webhook URL with `{ content, embeds }` | Webhooks need no bot or gateway. `discord.js` is far too heavy for this. | HIGH |

Put both behind a `Notifier` interface and fan out to every configured channel.

### Supporting Libraries

| Library | Version | Purpose | When to Use |
|---|---|---|---|
| `p-retry` | 8.0.x | Exponential backoff for every network call (LLM, TTS, stock, uploads) | Always. Wrap each platform call and respect `Retry-After`. |
| `pino` | 10.4.x | Structured JSON logs | Always. GitHub Actions logs plus an uploaded log artifact per run. |
| `execa` | 10.2.x | Run ffmpeg/ffprobe/whisper.cpp subprocesses | Audio conversion to 16 kHz WAV, duration probing, loudness normalization. |
| `ffmpeg-static` | 5.3.0 | Portable ffmpeg binary | Optional. ubuntu-latest already has ffmpeg, and Remotion bundles its own for rendering. Use this only for pre/post audio steps if the runner/VPS lacks ffmpeg. |
| `@remotion/google-fonts` | 4.0.539 | Load caption fonts deterministically | Captions styling (bold sans such as Montserrat or Poppins). |
| `@remotion/transitions`, `@remotion/shapes`, `@remotion/paths`, `@remotion/layout-utils` | 4.0.539 | Motion-graphic and diagram scenes, text fitting (`fitText`) | Diagram scenes and keeping long caption words inside the safe area. |
| `@remotion/elevenlabs` | 4.0.539 | ElevenLabs transcript to `Caption[]` | Only when the ElevenLabs provider is enabled. |
| `@remotion/openai-whisper` | 4.0.539 | OpenAI Whisper API response to `Caption[]` | Optional paid alignment fallback (cheap; avoids building whisper.cpp). |
| `yaml` | 2.9.x | Human-editable `config.yaml` (providers, voices, thresholds, schedule) | Config file, validated by a Zod schema. |

### Development Tools

| Tool | Purpose | Notes |
|---|---|---|
| Vitest 5.0.x | Unit tests for providers, caption folding, duration guard, idempotency state machine | Mock all HTTP. Golden-file test for `Caption[]` conversion. |
| ESLint 9/10 + `typescript-eslint` 8.72, or Biome 2.6 | Lint | If you use typescript-eslint, this is the reason TS is pinned to 6.0.x. Biome has no TS-version coupling. |
| Remotion Studio (`npx remotion studio`) | Visual iteration on the composition with sample props | Feed it a fixture `props.json` (script, captions, clip paths). |
| `act` (optional) | Run workflows locally | Rendering inside act is slow, so mostly use it to check workflow wiring. |

### Infrastructure

| Piece | Choice | Notes |
|---|---|---|
| Runner | `ubuntu-latest` (Ubuntu 24.04) on cron, `concurrency: { group: pipeline, cancel-in-progress: false }` | **Private repo: 2 vCPU / 8 GB, 2,000 free min/month** (GitHub Free). A public repo gets 4 vCPU / 16 GB and unlimited minutes, but exposes code, prompts and config. Estimate: about 10-20 min per video, x2/day, x30 days = 600-1,200 min, which fits the private quota. **Verify render time in Phase 1.** |
| Chrome deps | `apt install` the Ubuntu 24.04 list from Remotion docs (`libnss3 libdbus-1-3 libatk1.0-0 libasound2t64 libxrandr2 libxkbcommon-dev libxfixes3 libxcomposite1 libxdamage1 libgbm-dev libcups2 libcairo2 libpango-1.0-0 libatk-bridge2.0-0`), then `npx remotion browser ensure` | Cache `node_modules/.remotion` (Chrome Headless Shell) and the whisper.cpp build with `actions/cache`. |
| Portability | Dockerfile from Remotion's guide, base `node:24-bookworm-slim` | Add it once the pipeline works on the bare runner. The same image then runs on a VPS cron if minutes run out. |
| Secrets | GitHub Actions Secrets (Anthropic, ElevenLabs/Azure keys, Pexels/Pixabay keys, OAuth client IDs/secrets, Turso URL and token, token-encryption key, Telegram/Discord) | Rotating OAuth tokens go in Turso, encrypted (see above). |

---

## Installation

```bash
# Runtime: Node 24 LTS
# Core render
npm i -E remotion@4.0.539 @remotion/cli@4.0.539 @remotion/renderer@4.0.539 @remotion/bundler@4.0.539 \
  @remotion/captions@4.0.539 @remotion/media@4.0.539 @remotion/google-fonts@4.0.539 \
  @remotion/transitions@4.0.539 @remotion/shapes@4.0.539 @remotion/paths@4.0.539 @remotion/layout-utils@4.0.539 \
  @remotion/install-whisper-cpp@4.0.539 react react-dom

# LLM, validation, config
npm i @anthropic-ai/sdk@^1.3.0 zod@^4.6.0 yaml@^2.9.0

# TTS
npm i msedge-tts@^2.1.1 microsoft-cognitiveservices-speech-sdk@^1.53.0
npm i @elevenlabs/elevenlabs-js@^2.75.0 @remotion/elevenlabs@4.0.539   # only if ElevenLabs enabled

# Upload + state + utilities
npm i @googleapis/youtube@^40.0.2 google-auth-library@^11.3.0 \
  @libsql/client@^0.18.0 drizzle-orm@^0.45.4 \
  p-retry@^8.0.1 pino@^10.4.0 execa@^10.2.1

# Dev
npm i -D typescript@~6.0.3 tsx@^4.23.0 vitest@^5.0.5 drizzle-kit@^0.31.0 @types/react @types/node@^24
```

Use `-E` (exact) for all `@remotion/*` packages, since Remotion requires identical versions across its packages. Upgrade them together with `npx remotion upgrade`.

---

## Alternatives Considered

| Recommended | Alternative | When to Use Alternative |
|---|---|---|
| `@anthropic-ai/sdk` behind own `LlmProvider` interface | Vercel AI SDK (`ai` 7.0.x + `@ai-sdk/anthropic` 4.0.x / `@ai-sdk/openai`) | If you expect to switch providers often. `generateObject({ schema })` gives provider-agnostic structured output with Zod. It is a reasonable choice, but it adds a fast-moving dependency (major 7 already) for what is 3 call sites. |
| `claude-haiku-5-5` | `claude-sonnet-5-5` for the fact-check pass only | If Haiku's fact-check misses errors in practice. Sonnet costs $2/$10 per MTok, still fractions of a cent per video. Worth an A/B in the fact-check phase. |
| `msedge-tts` | `@andresaya/edge-tts` 1.9.1, `edge-tts-universal` 1.4.0 | Both also expose WordBoundary. Swap only if msedge-tts stops tracking Microsoft's token changes. |
| Azure Speech F0 fallback | Google Cloud TTS (`@google-cloud/text-to-speech` 7.2) | Google gives timepoints only via SSML `<mark>` tags, which is clumsier than Azure's word-boundary events. |
| Turso | Committed JSON on a dedicated `state` branch | Acceptable only if you refuse any external service. Commit and push after **every** platform upload, with a workflow-level `concurrency` group. |
| Turso | Self-hosted SQLite on a VPS (`better-sqlite3` 13.x) | After moving off Actions to a VPS. libSQL `file:` URLs make this a config change. |
| GitHub-hosted runner | Self-hosted runner on a cheap VPS | When render minutes exceed the free quota. Reuse the same Dockerfile. |
| Pexels primary | Pixabay primary | If Pexels search relevance for a niche topic is poor. Query both and score by portrait aspect plus duration. |

## What NOT to Use

| Avoid | Why | Use Instead |
|---|---|---|
| `claude-haiku-4-5-20251001` as default | Legacy, past its "not sooner than" retirement date, and 10x the price of Haiku 5.5 | `claude-haiku-5-5` (configurable) |
| `temperature` / `top_p` params with Claude | Removed in API version 2026-10-21 (400 error) | Prompt-level variation |
| OpenAI `tts-1` / `gpt-4o-mini-tts` | Shut down 2027-01-06. No word timestamps either. | ElevenLabs / Azure / Edge |
| `snoowrap` | Deprecated on npm, unmaintained | `fetch` + OAuth (only if Reddit approves) |
| Unauthenticated `reddit.com/*.json` scraping from CI | IP blocks on datacenter ranges and ToS exposure | LLM topic bank, or approved API |
| `googleapis` (monolith, 188.x) | Huge install and slower CI | `@googleapis/youtube` |
| `elevenlabs` (old npm name, 1.59) | Superseded | `@elevenlabs/elevenlabs-js` 2.x |
| `pexels` npm package | Stale since 2024 and trivial wrapper | `fetch` |
| `discord.js` / `grammy` / `node-telegram-bot-api` | Gateway or bot frameworks for a send-only need | `fetch` to webhook / `sendMessage` |
| TikTok `PULL_FROM_URL` / IG `video_url` | Requires public hosting (and a verified domain for TikTok) | Chunked FILE_UPLOAD / resumable `rupload` |
| Remote URLs inside the Remotion composition | Network-dependent render. Timeouts flake the daily run. | Download assets first and render from local files |
| `@remotion/lambda` | Paid AWS, plus setup overhead, for 2 videos/day | Local `renderMedia()` on the runner |
| TypeScript 7.0 (for now) | typescript-eslint peer range `<6.1.0` | TS 6.0.x |
| Supabase for state | Free-tier inactivity pausing (LOW confidence on current policy), and more than this project needs | Turso |

## Stack Patterns by Variant

**If Reddit API approval is denied or slow (likely):**
- Run the LLM topic bank only, seeded with category lists (science, body, space, tech, history, everyday-things).
- Reason: removes the external dependency and the commercial-use risk entirely.

**If Edge TTS starts returning 403 or empty audio:**
- Config flip to `tts.provider: azure` (same voice names, official API, free 0.5M chars/month).
- Reason: identical voice continuity, so the channel's "voice" does not change.

**If render time on the 2 vCPU private runner exceeds about 25 min per video:**
- Lower `concurrency` contention (render one video per job and use a matrix of 2 jobs), use `jpeg` frames, avoid heavy CSS blur/shadows, and pre-transcode stock clips to 1080x1920 H.264 with ffmpeg.
- Or make the repo public (4 vCPU, unlimited minutes) and keep all sensitive config in Secrets and Turso.

**If moving to a VPS:**
- Same Docker image plus host cron. Turso, or switch `DATABASE_URL` to `file:/data/state.db`.

## Version Compatibility

| Package A | Compatible With | Notes |
|---|---|---|
| `remotion@4.0.539` | All `@remotion/*@4.0.539` | Must be identical. Mismatches cause runtime errors. |
| `@remotion/install-whisper-cpp@4.0.539` | whisper.cpp >= 1.5.5 (for `tokenLevelTimestamps`); >= 1.7.3 needs `cmake` | ubuntu-latest has cmake. Pin a whisper.cpp version and cache the build. |
| `@elevenlabs/elevenlabs-js@2.75` | Node >= 22 | Fine on Node 24. |
| `typescript-eslint@8.72` | `typescript >=4.8.4 <6.1.0` | Pin TS 6.0.x. |
| `@anthropic-ai/sdk@1.x` | Anthropic API version 2026-10-21 | No sampling params. Adaptive thinking is default on Haiku 5.5 (default effort `medium`); set effort `low` for the cheap script calls if latency or cost matters. |
| Meta Graph API | v26.0 (released 2026-07-29) | Pin the version in the base URL. Meta deprecates about 2 years after release. |
| Chrome Headless Shell (Remotion-managed) | Ubuntu 24.04 libs list (`libasound2t64`, not `libasound2`) | The Debian (bookworm) Docker image uses `libasound2`. |

## Platform Setup Gotchas That Affect Stack Choices

- **Google OAuth consent screen must be set to "In production"**, not "Testing". Refresh tokens for Testing-mode apps that request YouTube scopes expire after **7 days**, which would silently break the daily upload. An unverified "In production" app works for your own account (it shows a warning screen once). (HIGH; long-standing Google OAuth policy)
- **TikTok:** until the audit passes, every post is `SELF_ONLY`. Build the uploader against the sandbox or private mode early so the code is ready when the audit lands. The integration must call `creator_info/query` before each post and honour the returned `privacy_level_options` and `max_video_post_duration_sec`.
- **Instagram/Facebook:** "Instagram API with Instagram Login" avoids needing a linked Page for IG. **Facebook Reels still needs a Page and a Page token**, plus app review for `pages_manage_posts` before non-admin use (for your own Page with you as app admin, dev mode suffices). (MEDIUM: verify during setup)

## Sources

- npm registry (`npm view`, 2026-10-29): exact versions and modified dates for every package listed. HIGH
- https://github.com/remotion-dev/remotion/blob/main/LICENSE.md: free for individuals and orgs with up to 3 employees, commercial OK. HIGH
- Remotion docs source (`packages/docs/docs/`): `docker.mdx`, `ssr.mdx` (GitHub Actions workflow), `miscellaneous/linux-dependencies.mdx`, `captions/*`, `install-whisper-cpp/*`, `media/index.mdx`. HIGH
- https://platform.claude.com/docs/en/about-claude/models/overview, `/model-deprecations`, `/pricing`: Haiku 5.5 id and price, Haiku 4.5 legacy status, sampling-param removal. HIGH
- https://developers.openai.com/api/docs/guides/text-to-speech: TTS models deprecated, shutdown 2027-01-06. HIGH
- https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps: alignment response format. HIGH
- msedge-tts README (github.com/Migushthe2nd/MsEdgeTTS) and @andresaya/edge-tts README: WordBoundary support, 403 clock correction. MEDIUM (unofficial service)
- https://azure.microsoft.com/pricing/details/cognitive-services/speech-services: F0 0.5M neural chars/month. MEDIUM-HIGH
- https://developers.google.com/youtube/v3/getting-started and https://developers.google.com/youtube/v3/docs/videos/insert: 100 uploads/day bucket, 1 unit, `containsSyntheticMedia`, unverified projects not private. MEDIUM-HIGH (recent change; confirm on first upload)
- https://developers.tiktok.com/doc/content-posting-api-get-started and `/content-posting-api-reference-direct-post`: init flow, `is_aigc`, SELF_ONLY for unaudited apps, 6 req/min. HIGH
- https://developers.facebook.com/docs/instagram-platform/content-publishing/: REELS, resumable rupload, 100 posts/24h, v26.0. HIGH
- https://developers.facebook.com/docs/video-api/guides/reels-publishing/: FB Reels flow, 3-90 s, 30 posts/24h. HIGH
- https://developers.facebook.com/blog/post/2026/07/29/introducing-graph-api-v26-and-marketing-api-v26/: v26.0 current. HIGH
- https://www.pexels.com/api/documentation/ and https://pixabay.com/api/docs/: limits, attribution, orientation filters. HIGH
- https://turso.tech/pricing.md: free plan limits. MEDIUM
- r/redditdev "Introducing the Responsible Builder Policy" (2025-11-11, via mirror r.datuan.dev): self-service API closed. MEDIUM
- https://docs.github.com/en/billing/concepts/product-billing/github-actions: free minutes, runner sizes by repo visibility. HIGH
- https://nodejs.org/dist/index.json: Node 24 "Krypton" LTS 24.22.2, Node 26 "Lithium" LTS 26.13.0. HIGH

---
*Stack research for: automated faceless ELI5 short-form video pipeline*
*Researched: 2026-10-29*
