# Phase 1: Walking Skeleton and Long-Lead Setup - Pattern Map

**Mapped:** 2026-10-29
**Files analyzed:** 52 (new; greenfield repo, nothing modified except docs wording)
**Analogs found:** 0 in-repo / 52. 9 files have a **verified scratch-workspace analog** (run live during research). The rest use the 01-RESEARCH.md code examples.

## Analog Sources (read this first)

The repo contains only `.planning/` and `CLAUDE.md`, so there are **no in-repo analogs**. There are two reference sources, in this order of preference:

1. **Scratch workspace (verified, ephemeral):** `/private/tmp/claude-501/-Applications-MAMP-htdocs-eli5/5ca4ba73-0d04-495f-ae50-9794cbd48b62/scratchpad/ws/` (plus `probe/tts.mjs` and `probe/db.mjs`). It installed, bundled and rendered a 1080x1920 MP4 on the host and in Docker. **This is a session scratchpad and may disappear**, so the load-bearing excerpts are copied below. Executors should copy from this file, not from the scratch path.
2. **01-RESEARCH.md code examples:** cited by line number (e.g. `RESEARCH L401-414`).

**Command-name override (D-16 beats research):** RESEARCH recommends `pnpm run pipeline run` as canonical with `eli5` as an alias. CONTEXT D-16 locks **`pnpm eli5 run`** as canonical. The root script is `"eli5"`. A `"pipeline"` script alias is optional, and docs say `pnpm eli5 run`. The Dockerfile ENTRYPOINT uses `eli5`, not `pipeline`.

**zod override:** pin `zod` **4.5.4 exact** everywhere and add `overrides: { zod: 4.5.4 }` (RESEARCH Pitfall 3). This deviates from CLAUDE.md's 4.6.x.

## File Classification

| New File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `package.json` (root) | config | — | scratch `ws/package.json` | exact (rename script to `eli5`) |
| `pnpm-workspace.yaml` | config | — | scratch `ws/pnpm-workspace.yaml` | exact (+ overrides) |
| `.nvmrc`, `.gitignore`, `.env.example`, `.dockerignore` | config | — | scratch `ws/.dockerignore` (partial); RESEARCH L585, L708 | partial |
| `tsconfig.base.json` + per-package `tsconfig.json` | config | — | none; RESEARCH Pitfall 6 (L368-370) | no analog |
| `vitest.config.ts` | config/test | — | none; RESEARCH L605, L668 | no analog |
| `Dockerfile` | config/infra | batch | scratch `ws/Dockerfile` | exact (change CMD) |
| `config/default.yaml` | config | — | none; RESEARCH Pattern 1 (L277-279) | no analog |
| `config/prompts/script.md`, `factcheck.md` | config (prompt) | — | none; CONTEXT D-02..D-04, D-09 | no analog |
| `seeds/seeds.json` | data | — | none; CONTEXT D-05..D-07 | no analog |
| `docs/SETUP.md` | docs | — | none; RESEARCH L587-599 | no analog |
| `packages/core/package.json` | config | — | scratch `ws/packages/core/package.json` | exact |
| `packages/core/src/schemas/caption.ts`, `render-props.ts` | model (zod) | transform | scratch `ws/packages/core/src/index.ts` | exact |
| `packages/core/src/schemas/script.ts`, `factcheck.ts` | model (zod) | transform | RESEARCH L451-471 | no analog (research snippet) |
| `packages/core/src/schemas/config.ts`, `job.ts` | model (zod) | transform | RESEARCH Pattern 1, Pattern 4 | no analog |
| `packages/core/src/ports/{llm,tts,topics,publisher,tokens,notifier}.ts` | interface | request-response | none; RESEARCH L112-114 | no analog |
| `packages/core/src/index.ts` (barrel) | utility | — | scratch `ws/packages/core/src/index.ts` | role-match |
| `apps/video/package.json` | config | — | scratch `ws/apps/video/package.json` | exact (+ `@remotion/fonts`, `@remotion/cli`) |
| `apps/video/src/index.ts` | entry | — | scratch `ws/apps/video/src/index.ts` | exact |
| `apps/video/src/Root.tsx`, `Eli5Short.tsx`, `captions/*`, `theme.ts` | component | transform (props→frames) | scratch `ws/apps/video/src/Root.tsx` | exact (split + add fonts/title card) |
| `apps/video/public/fonts/Inter-*.woff2` | asset | — | none; RESEARCH Pitfall 8 | no analog |
| `apps/pipeline/package.json` | config | — | scratch `ws/apps/pipeline/package.json` | exact (+ SDK deps from RESEARCH L173-175) |
| `apps/pipeline/src/cli.ts` | controller (CLI) | request-response | scratch `ws/apps/pipeline/src/cli.ts` | role-match (spike to real CLI) |
| `apps/pipeline/src/config.ts` | config loader | transform | none; RESEARCH Pattern 1/4 | no analog |
| `apps/pipeline/src/container.ts` | provider (composition root) | — | none; RESEARCH Pattern 1 | no analog |
| `apps/pipeline/src/db/schema.ts`, `client.ts`, `drizzle.config.ts`, `drizzle/*.sql` | model/migration | CRUD | scratch `probe/db.mjs` + RESEARCH L533-562 | role-match |
| `apps/pipeline/src/orchestrator/checkpoint.ts` | service | file-I/O + CRUD | RESEARCH L286-300 | no analog (sketch) |
| `apps/pipeline/src/orchestrator/run.ts`, `topic-loop.ts` | service | batch | RESEARCH diagram L199-239, Pattern 3 | no analog |
| `apps/pipeline/src/stages/render.ts` | service | batch / file-I/O | scratch `ws/apps/pipeline/src/cli.ts` L1-20 | exact |
| `apps/pipeline/src/stages/captions.ts` | utility | transform | scratch `cli.ts` L11-12 + RESEARCH L401-414 | exact |
| `apps/pipeline/src/stages/{script,factcheck,tts,props,upload}.ts` | service | request-response | RESEARCH Pattern 2/3 | no analog |
| `apps/pipeline/src/adapters/llm/anthropic.ts` | adapter | request-response | RESEARCH L432-448 | no analog |
| `apps/pipeline/src/adapters/tts/edge.ts` | adapter | streaming → file | scratch `probe/tts.mjs` | role-match (switch to toStream) |
| `apps/pipeline/src/adapters/{llm,tts,publish}/fake.ts` | adapter | transform | RESEARCH L416-430 (WAV writer) | no analog |
| `apps/pipeline/src/adapters/publish/youtube.ts` | adapter | request-response (upload) | RESEARCH L513-531 | no analog |
| `apps/pipeline/src/adapters/topics/seedFile.ts` | adapter | file-I/O + CRUD | none; CONTEXT D-08 | no analog |
| `apps/pipeline/src/adapters/notify/console.ts` | adapter | event | none | no analog |
| `apps/pipeline/src/security/crypto.ts`, `token-store.ts` | utility/service | CRUD | RESEARCH L475-492 | no analog |
| `apps/pipeline/src/oauth/youtube-helper.ts` | controller (CLI) | request-response | RESEARCH L494-511 | no analog |
| `apps/pipeline/test/**` (helpers, fixtures, ~12 test files) | test | — | fixture: scratch `ws/runs/job1/metadata.json` | partial (fixture only) |

## Pattern Assignments

### Root `package.json` + `pnpm-workspace.yaml` (config)

**Analog:** scratch `ws/package.json` L1, `ws/pnpm-workspace.yaml` L1-5
```json
{"name":"eli5","private":true,"type":"module","packageManager":"pnpm@12.16.1","scripts":{"pipeline":"pnpm --filter @eli5/pipeline exec tsx src/cli.ts"}}
```
```yaml
packages:
  - packages/*
  - apps/*
allowBuilds:
  esbuild: true
```
**Changes:** rename the script key to `"eli5"` (D-16); add `engines.node ">=24"`, plus `studio`, `test`, `typecheck` and `db:generate` scripts; add `overrides: { zod: 4.5.4 }` to the workspace yaml. Without `allowBuilds`, pnpm 12 fails with `ERR_PNPM_IGNORED_BUILDS`.

---

### Workspace package manifests (config)

**Analog:** scratch `ws/packages/core/package.json`, `ws/apps/video/package.json`, `ws/apps/pipeline/package.json`
```json
{"name":"@eli5/core","version":"0.0.0","private":true,"type":"module","exports":{".":"./src/index.ts"},"dependencies":{"zod":"4.5.4"}}
{"name":"@eli5/video","version":"0.0.0","private":true,"type":"module","exports":{".":"./src/index.ts"},"dependencies":{"@eli5/core":"workspace:*","remotion":"4.0.539","@remotion/captions":"4.0.539","@remotion/media":"4.0.539","react":"19.3.1","react-dom":"19.3.1","zod":"4.5.4"}}
```
**Key rule:** packages export **TS source** (`"exports": {".": "./src/index.ts"}`). tsx and Remotion's webpack both consume it with no build step (verified). Every `remotion`/`@remotion/*` entry is exactly `4.0.539`. The full pipeline dependency list is in RESEARCH L173-175.

---

### `packages/core/src/schemas/caption.ts`, `render-props.ts` (model, transform)

**Analog:** scratch `ws/packages/core/src/index.ts` L1-4
```typescript
import { z } from 'zod';
export const CaptionSchema = z.object({ text: z.string(), startMs: z.number(), endMs: z.number(), timestampMs: z.number().nullable(), confidence: z.number().nullable() });
export const RenderPropsSchema = z.object({ question: z.string(), audioFile: z.string().nullable(), captions: z.array(CaptionSchema), durationMs: z.number().positive() });
export type RenderProps = z.infer<typeof RenderPropsSchema>;
```
**Extend:** add a `theme` object (palette and font family; Claude's discretion, varied in Phase 3) and an optional `hook` string for the title card (D-03/D-13). `audioFile` is a **relative `staticFile` name** (`narration.mp3`), never a URL or absolute path.

### `packages/core/src/schemas/script.ts`, `factcheck.ts` (model)
**Source:** RESEARCH L451-471 (`ScriptSchema` with `hook`, `beats[{kind, narration, diagramCue}]`, `analogy`, `loopBackClose`; `FactCheckSchema` with `claims[{claim, label, reason, fix}]`). Label enum: `accurate | oversimplified_but_fair | misleading | false` (D-09).

---

### `apps/video/src/index.ts` (entry)

**Analog:** scratch `ws/apps/video/src/index.ts` L1-3
```typescript
import { registerRoot } from 'remotion';
import { Root } from './Root';
registerRoot(Root);
```

### `apps/video/src/Root.tsx`, `Eli5Short.tsx`, `captions/`, `theme.ts` (component, transform)

**Analog:** scratch `ws/apps/video/src/Root.tsx` L1-21 (rendered a valid MP4)

**Imports** (L1-5):
```typescript
import React from 'react';
import { Composition, AbsoluteFill, useCurrentFrame, useVideoConfig, staticFile, interpolate } from 'remotion';
import { Audio } from '@remotion/media';
import { createTikTokStyleCaptions } from '@remotion/captions';
import { RenderPropsSchema, type RenderProps } from '@eli5/core';
```
**Core pattern** (L6-17): gradient driven by frame, audio from `staticFile`, and caption page lookup with active-token highlight:
```typescript
const frame = useCurrentFrame(); const { fps } = useVideoConfig();
const ms = (frame / fps) * 1000;
const { pages } = createTikTokStyleCaptions({ captions, combineTokensWithinMilliseconds: 800 });
const page = pages.find(p => ms >= p.startMs && ms < p.startMs + p.durationMs);
const hue = interpolate(frame, [0, 300], [200, 280], { extrapolateRight: 'extend' });
// ...
{audioFile ? <Audio src={staticFile(audioFile)} /> : null}
{page?.tokens.map((t, i) => <span key={i} style={{ color: ms >= t.fromMs && ms < t.toMs ? '#FFD400' : 'white' }}>{t.text}</span>)}
```
**Composition registration** (L19-21): duration comes from props via `calculateMetadata`:
```typescript
<Composition id="Eli5Short" component={Short} schema={RenderPropsSchema} width={1080} height={1920} fps={30} durationInFrames={1}
  defaultProps={{ question: 'Why is the sky blue?', audioFile: null, captions: [], durationMs: 3000 }}
  calculateMetadata={({ props }) => ({ durationInFrames: Math.ceil((props.durationMs / 1000) * 30) })} />
```
**Required additions:**
- Load fonts locally. The spike rendered serif fallback (RESEARCH Pitfall 8): `loadFont({ family: 'Inter', url: staticFile('fonts/Inter-Black.woff2'), weight: '900' })` from `@remotion/fonts`.
- Title card for the hook in the first ~2s (D-03/D-13). Use `<Sequence>`/`interpolate` fade.
- Keep captions in the safe zone (center/lower-third; the spike used `top: 1150`).
- Move colors into `theme.ts`.
- No `Math.random()` or `Date.now()` in components. Use `random(seed)`.

---

### `apps/pipeline/src/stages/render.ts` (service, batch/file-I/O)

**Analog:** scratch `ws/apps/pipeline/src/cli.ts` L1-20 (exact; this is the verified render path)

**Imports + entry resolution** (L1-8):
```typescript
import path from 'node:path';
import { createRequire } from 'node:module';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition, ensureBrowser } from '@remotion/renderer';
import { RenderPropsSchema } from '@eli5/core';
const require = createRequire(import.meta.url);
const entryPoint = require.resolve('@eli5/video');
```
**Core render** (L13-19):
```typescript
const inputProps = RenderPropsSchema.parse({ ... });
await ensureBrowser();
const serveUrl = await bundle({ entryPoint, publicDir: path.join(jobDir, 'public'), webpackOverride: (c) => c });
const composition = await selectComposition({ serveUrl, id: 'Eli5Short', inputProps });
await renderMedia({ composition, serveUrl, codec: 'h264', outputLocation: path.join(jobDir, 'video.mp4'), inputProps,
  licenseKey: 'free-license' as any, chromiumOptions: { enableMultiProcessOnLinux: true } });
```
**Changes:** `jobDir` comes from `JobCtx` (DB `jobs.dir`), not `process.cwd()`. Before `bundle`, copy `apps/video/public/**` (fonts) and `narration.*` into `runs/<jobId>/public/` (RESEARCH Pattern 5, L310-315). Wrap the stage in `runStage` (checkpoint). Log `bundleMs` and `renderMs` as the spike did (L20).

### `apps/pipeline/src/stages/captions.ts` (utility, transform)

**Analog:** scratch `cli.ts` L11-12, cleaned up in RESEARCH L401-414:
```typescript
const TICKS_PER_MS = 10_000;
export function edgeToCaptions(meta): Caption[] {
  return meta.Metadata.filter((m) => m.Type === 'WordBoundary').map((m, i) => {
    const startMs = m.Data.Offset / TICKS_PER_MS;
    const endMs = (m.Data.Offset + m.Data.Duration) / TICKS_PER_MS;
    return { text: (i === 0 ? '' : ' ') + m.Data.text.Text, startMs, endMs, timestampMs: (startMs + endMs) / 2, confidence: null };
  });
}
```
**Leading-space rule** (Pitfall 10): every token after the first starts with `' '`. `durationMs` = last `endMs` + ~1,200 ms tail.
**Golden fixture:** copy scratch `ws/runs/job1/metadata.json` (real Edge response, `{"Type":"WordBoundary","Data":{"Offset":1000000,"Duration":1375000,"text":{"Text":"Why",...}}}`) into `apps/pipeline/test/fixtures/edge-metadata.json`.

---

### `apps/pipeline/src/adapters/tts/edge.ts` (adapter, streaming to file)

**Analog:** scratch `probe/tts.mjs` L1-9
```javascript
import {MsEdgeTTS, OUTPUT_FORMAT} from "msedge-tts";
const tts = new MsEdgeTTS();
await tts.setMetadata("en-US-AndrewMultilingualNeural", OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, {wordBoundaryEnabled: true});
const r = await tts.toFile("./out", text);   // writes audio.mp3 + metadata.json (fixed names)
// ...
tts.close();
```
**Changes (Pitfall 9):** XML-escape the text before calling (no SSML escaping in the lib). Use `toStream()` into `narration.mp3` and collect `metadataStream`, or `toFile` into a dedicated subdir, because the filenames are fixed. The voice comes from config (the spike voice `en-US-AndrewMultilingualNeural` fits the "smart friend" persona). Return `{ audioPath, captions }` via `edgeToCaptions`. On failure, throw an explicit error that names `tts.provider: fake` as the workaround.

### `apps/pipeline/src/adapters/{tts,llm,publish}/fake.ts` (adapter, transform)
**Source:** RESEARCH L416-430 (`writeWav`, 44-byte header, 24 kHz mono 16-bit, verified to render AAC). Fake timings use ~400 ms per word with a 220 Hz blip per word, and must be deterministic. The fake LLM returns a fixed valid `Script` and a `FactCheck` with all-`accurate` claims (plus an injectable failing variant for topic-loop tests). The fake publisher returns a fake `remoteId` and records calls.

---

### `apps/pipeline/src/db/schema.ts`, `client.ts` (model/migration, CRUD)

**Analog:** scratch `probe/db.mjs` (verified on `:memory:` and `file:`)
```javascript
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
const client = createClient({ url });          // ':memory:' | 'file:./.data/state.db' | Turso URL + authToken
const db = drizzle(client);
const tx = await client.transaction('write'); await tx.execute("..."); await tx.commit();
```
**Schema:** RESEARCH L533-560 (`topics`, `jobs`, `job_stages` PK(jobId,stage), `uploads` PK(jobId,platform), `oauth_tokens` PK(platform,accountId)).
**Migrations:** `drizzle-kit generate` (dialect `turso`) into committed `apps/pipeline/drizzle/`. At CLI startup, `migrate(db, { migrationsFolder: <abs path> })` from `drizzle-orm/libsql/migrator` (RESEARCH L562). Do **not** use `create table if not exists` raw SQL as the probe did.

---

### `apps/pipeline/src/orchestrator/checkpoint.ts` (service, file-I/O + CRUD)
**Source:** RESEARCH L286-300 (`runStage<T>(ctx, stage, schema, fn)`). Skip only if the row is `done` **and** the file sha256 matches. Write atomically (`*.tmp` then `rename`). Upsert the row after the write. Zod re-parses on load. Topic-attempt keyed artifacts: `script.t1.json`, `factcheck.t1.json`, `script.t1.rev1.json` (L284).

### `apps/pipeline/src/orchestrator/run.ts`, `topic-loop.ts` (service, batch)
**Source:** RESEARCH flow diagram L199-239 + Pattern 3 (L302-303) + Pattern 4 (L305-308).
- Verdict is computed in code: `claims.length > 0 && claims.every(c => c.label === 'accurate' || c.label === 'oversimplified_but_fair')`.
- One revision with feedback (D-10), max 3 topics (D-11), and then exit code **2**. Rejected topics are stored with the reason (D-12).
- Resume: pick a `jobs.status='running'` row or `--job <id>`.
- Publish gate: check the kill switch at start **and** immediately before the upload call. Dry-run sets `skipped_dry_run` / `dry_run_complete`. Kill switch sets `blocked_kill_switch` and exit 0.

---

### `apps/pipeline/src/adapters/llm/anthropic.ts` (adapter, request-response)
**Source:** RESEARCH L432-448
```typescript
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
const msg = await client.messages.parse({
  model: cfg.llm.writerModel, max_tokens: 4000, system, messages: [{ role: 'user', content }],
  output_config: { format: zodOutputFormat(ScriptSchema), effort: 'low' },   // verifier: effort 'high', model claude-sonnet-5-5
});
if (msg.stop_reason !== 'end_turn' || !msg.parsed_output) throw new LlmOutputError(msg.stop_reason);
```
**Hard rule:** never send `temperature`, `top_p` or `top_k`. A test asserts the request body has none (inject `fetch`). Record `model` and `promptVersion` on the `job_stages` row.

### `apps/pipeline/src/adapters/publish/youtube.ts` (adapter, upload)
**Source:** RESEARCH L513-531. `videos.insert` with `part: ['snippet','status']`, `privacyStatus` from config (**always sent**, because the API default is public, Pitfall 4), `selfDeclaredMadeForKids: false`, `containsSyntheticMedia` from config (default `true`, D-19, log the value sent), `categoryId: '27'`, title `#Shorts` capped at 100 chars, description stripped of `<` and `>`. Write `uploads.status='uploading'` **before** the call and `posted` + `remoteId` immediately after. Then read back with `videos.list part=status` and log/store `privacyReported` and `madeForKidsReported` (D-15).

### `apps/pipeline/src/security/crypto.ts`, `token-store.ts` (utility, CRUD)
**Source:** RESEARCH L475-492 (AES-256-GCM, 12-byte IV, `v1:iv:tag:ct`, AAD `platform:accountId`, 32-byte key from `TOKEN_ENC_KEY` validated at startup). Token store refresh: `oauth.on('tokens', t => save({ ...current, ...t }))`, merging so the refresh_token is kept (RESEARCH L511). `invalid_grant` maps to `ReauthRequiredError`.

### `apps/pipeline/src/oauth/youtube-helper.ts` (CLI controller, host only)
**Source:** RESEARCH L494-511. Loopback `127.0.0.1:0`, PKCE `generateCodeVerifierAsync`, random `state` that is verified on callback, `access_type: 'offline'`, `prompt: 'consent'`, scopes `youtube.upload` + `youtube.readonly`. Require `refresh_token`. Resolve the channel via `channels.list mine:true` and print its title. Close the server after one code.

---

### `Dockerfile` + `.dockerignore` (infra)

**Analog:** scratch `ws/Dockerfile` L1-17 (built and rendered on arm64). Identical to RESEARCH L564-584.
```dockerfile
FROM node:24-bookworm-slim
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN apt-get update && apt-get install -y --no-install-recommends \
  libnss3 libdbus-1-3 libatk1.0-0 libgbm-dev libasound2 libxrandr2 libxkbcommon-dev \
  libxfixes3 libxcomposite1 libxdamage1 libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2 \
  fonts-noto-color-emoji fonts-inter ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN npm i -g pnpm@12.16.1
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/core/package.json packages/core/
COPY apps/video/package.json apps/video/
COPY apps/pipeline/package.json apps/pipeline/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @eli5/pipeline exec node -e "import('@remotion/renderer').then(m=>m.ensureBrowser())"
ENTRYPOINT ["pnpm", "eli5"]
CMD ["run"]
```
**Changes from the spike:** ENTRYPOINT/CMD become `pnpm eli5` / `run` (D-16). `.dockerignore`: `**/node_modules`, `runs/`, `.data/`, `.env`, `.git`. Docs must use **named volumes** (`-v eli5-runs:/app/runs -v eli5-data:/app/.data`) plus `docker cp`, because bind mounts from `/Applications/MAMP/htdocs` are denied (Pitfall 7). The image uses `libasound2`, not `libasound2t64`.

---

## Shared Patterns

### Ports-only stages (composition root)
**Source:** RESEARCH Pattern 1 (L277-279). **Apply to:** every `stages/*.ts` and `orchestrator/*.ts`.
Stages import types only from `@eli5/core` (ports and schemas). Only `container.ts` imports `adapters/*`. Config uses zod discriminated unions on `provider` (`'fake' | 'anthropic'`, `'fake' | 'edge'`, `'fake' | 'youtube'`). **The default config is all fakes + `file:./.data/state.db`**, so a fresh clone runs with zero keys (FND-01).

### Zod at every boundary
**Source:** scratch `cli.ts` L13 (`RenderPropsSchema.parse(...)` before render). **Apply to:** config load, LLM outputs (`parsed_output`), checkpoint reads on resume, RenderProps. Fail fast and name the missing secret, never its value.

### Checkpointed stage wrapper
**Source:** RESEARCH L286-300. **Apply to:** script, factcheck, tts, captions, props, render. Upload is **not** wrapped; it uses the `uploads` row state machine instead.

### Logging + redaction
**Source:** RESEARCH L707, L713. **Apply to:** all modules. Use `pino` with `redact: ['*.access_token','*.refresh_token','authorization','apiKey', ...]`. Wrap googleapis errors to strip `config.headers`. At startup, log the effective `dryRun`, `killSwitch`, providers, `privacy` and `containsSyntheticMedia`.

### No network inside the composition
**Source:** scratch `Root.tsx` L13 (`staticFile(audioFile)`). **Apply to:** all `apps/video` code. Assets go through `staticFile` from the per-job `publicDir`. Do not use `@remotion/google-fonts`.

### Tests
**Source:** RESEARCH L664-693. **Apply to:** `apps/pipeline/test/**`, `packages/core/test/**`. Root `vitest.config.ts` uses `test.projects: ['packages/*','apps/*']`. DBs are `:memory:` or a tmp `file:`. HTTP is mocked via injected `fetch` or stubbed `yt.videos.insert`. Fixtures: Edge metadata (from scratch `ws/runs/job1/metadata.json`), an Anthropic parse response and a YouTube insert response.

## No Analog Found

Planner should use RESEARCH.md / CONTEXT.md as the spec for these:

| File | Role | Data Flow | Reason / Spec Source |
|---|---|---|---|
| `tsconfig.base.json` | config | — | TS 6 defaults: `types:["node"]`, `nodenext` (core/pipeline), `bundler` + `jsx: react-jsx` (video), `noEmit`, no `baseUrl` (RESEARCH L368-370) |
| `vitest.config.ts` | config | — | RESEARCH L605, L668 |
| `config/default.yaml`, `apps/pipeline/src/config.ts` | config | transform | RESEARCH Pattern 1 + 4; env overrides (`ELI5_DRY_RUN`, `ELI5_KILL_SWITCH`), `channel.name` placeholder (D-01), `youtube.privacy` default `private`, `youtube.containsSyntheticMedia` default `true` |
| `apps/pipeline/src/container.ts` | provider | — | RESEARCH Pattern 1 |
| `packages/core/src/ports/*.ts` | interface | — | RESEARCH L113 (LlmClient, TtsProvider returning `{audioPath, captions}`, TopicSource, Publisher, TokenStore, Notifier) |
| `adapters/topics/seedFile.ts` | adapter | file-I/O + CRUD | D-08: next unused seed in file order, mark `in_progress` in DB; dev `--topic` override (`source: 'cli'`) |
| `adapters/notify/console.ts` | adapter | event | Phase 1 logs only; Phase 4 adds Telegram/Discord |
| `config/prompts/*.md` | prompt | — | D-02 persona, D-03 hook, D-04 loop-back, D-09 labels; ~180-200 words |
| `seeds/seeds.json` | data | — | D-05..D-07: ~100 `{id, question, category}`, 4 balanced categories, no medical/political content |
| `docs/SETUP.md`, `.env.example` | docs | — | RESEARCH L587-599 (step 0 channel name; Google "In production" before the helper; TikTok prep only per D-17; Meta no review per D-18) |
| `apps/video/public/fonts/*` | asset | — | Inter (OFL) woff2, committed |

## Metadata

**Analog search scope:** repo root (only `.planning/`, `CLAUDE.md`); session scratchpad `ws/`, `probe/` (research spike workspace)
**Files scanned:** 14 (scratch) + CONTEXT.md + RESEARCH.md
**Pattern extraction date:** 2026-10-29
