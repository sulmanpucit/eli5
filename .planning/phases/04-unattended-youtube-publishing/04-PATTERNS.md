# Phase 4: Unattended YouTube Publishing - Pattern Map

**Mapped:** 2026-12-14
**Files analyzed:** 44 (21 modified, 23 new, counting the test files)
**Analogs found:** 42 / 44. The two without an analog are the GitHub cron workflows' slot logic and the SQL dump. Both have partial analogs, listed below.

All paths are relative to `/Applications/MAMP/htdocs/eli5`. Line numbers refer to the files as of commit `0fe36f7`.

## File Classification

### Modified files

| File | Role | Data Flow | Closest Analog | Match Quality |
|------|------|-----------|----------------|---------------|
| `apps/pipeline/src/stages/upload.ts` | stage / state machine | request-response + CRUD | itself (lines 95-190) | exact (extend) |
| `apps/pipeline/src/adapters/publish/youtube.ts` | adapter (publisher) | request-response | itself: `withClients` 152-172, `classifyThumbnailError` 129-134, `googleStatusReason` 119-126 | exact (extend) |
| `apps/pipeline/src/adapters/publish/fake.ts` | adapter (test fake) | in-memory | itself (lines 1-36) | exact (extend) |
| `apps/pipeline/src/adapters/publish/index.ts` | factory | config → adapter | itself (lines 15-39) | exact |
| `packages/core/src/ports/publisher.ts` | port (types) | — | itself | exact |
| `packages/core/src/ports/notifier.ts` | port (types) | — | itself | exact |
| `apps/pipeline/src/container.ts` | composition root | — | itself (line 59) | exact |
| `apps/pipeline/src/db/schema.ts` | model | CRUD | `uploads` table, lines 121-139 | exact |
| `apps/pipeline/drizzle/0005_*.sql` + `meta/_journal.json` | migration | — | `drizzle/0003_remarkable_punisher.sql` | exact |
| `apps/pipeline/src/db/repo.ts` | repository | CRUD | `uploads`/`stockCache`/`tokens` blocks, lines 361-443 | exact |
| `apps/pipeline/src/orchestrator/run.ts` | orchestrator | batch | itself: `openJob` 165-200, `retireJob` 124-158, `settleAfterThrow` 602-654, `JOB_STATUS_FOR_UPLOAD` 673-678 | exact |
| `apps/pipeline/src/orchestrator/switches.ts` | utility (pure gates) | transform | `isKillSwitchOn` lines 25-29 | exact |
| `apps/pipeline/src/cli.ts` | CLI controller | request-response | itself: `isJobAbandon` 128-146, `isDbStatus` 234-240, `isStockSearch` 180-199 | exact |
| `apps/pipeline/src/db/abandon.ts` | utility (raw libSQL) | CRUD | itself | exact |
| `apps/pipeline/src/exit-codes.ts` | config | — | itself | exact |
| `packages/core/src/schemas/config/index.ts` (+ new `schedule.ts`/`ops.ts`) | config schema | — | `QaConfigSchema` 113-155, `PublishingConfigSchema` 158-160 | exact |
| `packages/core/src/schemas/config/publisher.ts` | config schema | — | itself | exact |
| `apps/pipeline/src/config.ts` | config loader | — | `ENV_OVERRIDES` 17-36 | exact |
| `config/default.yaml`, new `config/actions.yaml` | config | — | `config/real.example.yaml` | exact |
| `packages/core/src/metadata/limits.ts` / `apps/pipeline/src/stages/metadata.ts` | utility (metadata) | transform | `buildYouTubeMetadata` limits.ts 69-94 | exact |
| `packages/core/src/ports/llm.ts` + `adapters/llm/anthropic.ts` + `orchestrator/topic-loop.ts` | port/adapter | request-response | anthropic.ts 81-90 (usage debug-logged); topic-loop.ts 299 (factcheck meta) | exact |
| `docs/SETUP.md` | docs | — | Step 8 (line 267) and Step 11 (line 330) | exact |

### New files

| File | Role | Data Flow | Closest Analog | Match Quality |
|------|------|-----------|----------------|---------------|
| `apps/pipeline/src/adapters/notify/telegram.ts` | adapter (notifier) | request-response (fetch) | `adapters/stock/common.ts` (fetch + pRetry + Retry-After + redaction) and `adapters/notify/console.ts` | role-match + data-flow match |
| `apps/pipeline/src/adapters/notify/composite.ts` | adapter (fan-out) | event-driven | `adapters/notify/console.ts` | role-match |
| `apps/pipeline/src/stages/publish-upload.ts` | stage entry point | request-response | `stages/upload.ts` + `run.ts` 553-589 (settle by upload status) | exact |
| `apps/pipeline/src/ops/slots.ts` | service (pure + repo) | transform + CRUD | `orchestrator/switches.ts` (pure, env/clock injected) + `repo.ts` upserts | partial |
| `apps/pipeline/src/ops/ramp.ts` | service (pure) | transform | `orchestrator/switches.ts` `canResumeUnder` 76-81 | partial |
| `apps/pipeline/src/ops/heartbeat.ts` | service | CRUD read + alert | `orchestrator/run.ts` `retireJob` (repo read → alert) | partial |
| `apps/pipeline/src/ops/token-health.ts` | service | request-response | `youtube.ts` `withClients` 152-172 + `cli.ts` oauth branch 201-213 | role-match |
| `apps/pipeline/src/ops/dump.ts` | utility (raw libSQL) | file-I/O | `db/preflight.ts` `withClient` 22-30, `db/abandon.ts` raw SQL | partial (no dump exists) |
| `apps/pipeline/src/ops/lock.ts` | utility (raw libSQL CAS) | CRUD | `db/abandon.ts` compare-and-set batch, lines 64-88 | exact data-flow |
| `apps/pipeline/src/ops/video-log.ts` | service + formatter | CRUD + transform | `repo.ts` upserts + `seeds-check.ts` report shape | role-match |
| `.github/workflows/publish.yml` | CI workflow | batch (cron) | `.github/workflows/render-benchmark.yml` | role-match |
| `.github/workflows/retry-upload.yml` | CI workflow | dispatch | `render-benchmark.yml` (`workflow_dispatch` inputs) | role-match |
| `.github/workflows/{heartbeat,token-health,backup}.yml` | CI workflow | cron | `render-benchmark.yml` | role-match |
| `scripts/ci/run-eli5.sh` | script | — | `scripts/docker-smoke.sh` lines 109-116 (args array, `-e`) | role-match |
| `apps/pipeline/test/{publish-classify,reconcile,platforms,slots,ramp,heartbeat,telegram,upload-retry,video-log,token-health,db-dump,lock,workflows}.test.ts` | test | — | `upload-resume.test.ts`, `youtube.test.ts` (client stubs), `real-config.test.ts` (YAML parse), `stock-adapters.test.ts` (mocked fetch) | exact |

---

## Pattern Assignments

### `apps/pipeline/src/stages/upload.ts` (stage, state machine): extend in place

**Analog:** itself.

**Imports and constants** (lines 1-8). Keep this shape. `PLATFORM` becomes a parameter (`PlatformId`) for PUB-07:
```ts
import { access } from 'node:fs/promises';
import type { PublishMetadata, Publisher, ThumbnailResult, UploadSummary } from '@eli5/core';
import type { Deps } from '../container.js';
import type { JobRow, UploadRow } from '../db/schema.js';
import type { Logger } from '../logger.js';
import { isDryRun, isKillSwitchOn } from '../orchestrator/switches.js';

const PLATFORM = 'youtube';
```

**Typed error carrying the row** (lines 22-31). Copy this for a new `UploadInterruptedError` (D-03 `unknown` kind):
```ts
export class UploadFailedError extends Error {
  override name = 'UploadFailedError';
  constructor(message: string, readonly upload: UploadRow) { super(message); }
}
```

**Branch to REPLACE: the CR-02 fail-closed rule** (lines 118-136). The `uploading`/`interrupted` branch currently alerts and returns `interrupted`. D-01 replaces it with the reconcile call: `publisher.findExisting` → posted / defer / re-upload / needs_attention, using the pure D-04 decision function. Keep the alert wording style (job id, title sliced to 100, guidance):
```ts
if (existing?.status === 'uploading' || existing?.status === 'interrupted') {
  log.error({ stage: 'upload', attempts: existing.attempts }, 'previous publish was interrupted; outcome unknown, not re-posting');
  await notifier.alert({ level: 'error', stage: 'upload', jobId: job.id, message: `...Title: "${metadata.title.slice(0, 100)}". ...` });
  return repo.uploads.set(job.id, PLATFORM, { status: 'interrupted', lastError: '...' });
}
```

**Gate order to keep** (lines 106-163). Posted short-circuit (a), dry run (b), kill switch (c), persist `uploading` + `attempts+1` (d), kill switch re-check (e). The reconcile branch must go **after (a)** and **before (b)/(c)**. A found video is recorded as posted even under dry run or the kill switch, because recording makes no API write. A re-upload must still pass (b)/(c)/(e). Step (d) must also persist `attemptStartedAt` and `sentJson`:
```ts
await repo.uploads.set(job.id, PLATFORM, {
  status: 'uploading',
  attempts: (existing?.attempts ?? 0) + 1,
  privacyRequested: requestedPrivacy(deps),
  lastError: null,
});
if (isKillSwitchOn(config, deps.env)) return block();
```

**The WR-14 bug to fix** (lines 165-185). The `posted` write sits inside the publish `try`, so a DB failure there records `failed`. Split it into two try blocks, following RESEARCH Pattern 1:
```ts
try {
  const res = await publisher.publish({ jobId: job.id, videoPath: video.videoPath, metadata });
  const row = await repo.uploads.set(job.id, PLATFORM, { status: 'posted', remoteId: res.remoteId, url: res.url, ... });  // <- move out
  ...
} catch (e) {
  const message = e instanceof Error ? e.message : String(e);
  const row = await repo.uploads.set(job.id, PLATFORM, { status: 'failed', lastError: message.slice(0, 1000) });
  throw new UploadFailedError(message, row);
}
```
In the catch, branch on `PublishError.kind` (`rejected` → `failed` + `UploadFailedError`; `unknown` → `interrupted` + `UploadInterruptedError`). Keep `message.slice(0, 1000)` and the message-only rule (T-01-09).

**Thumbnail stays outside the try** (lines 187-189, helper 47-80). The reconcile "found" path should also call `attachThumbnail` when `thumbnail === null`, the same way as the posted short-circuit at lines 111-114.

---

### `apps/pipeline/src/adapters/publish/youtube.ts` (adapter, request-response): extend

**Analog:** itself.

**Client-interface seam** (lines 32-52). Add `channels.list` and `playlistItems.list` to `YoutubeClients['youtube']` so tests can stub them, and widen `videos.list` items to carry `id`, `snippet.tags`, `snippet.description` and `status.publishAt`:
```ts
export interface YoutubeClients {
  oauth: { setCredentials(credentials: Credentials): void; on(event: 'tokens', listener: (tokens: Credentials) => void): unknown };
  youtube: {
    videos: { insert(...): Promise<{ data: { id?: string | null } }>; list(params: { part: string[]; id: string[] }): Promise<...> };
    thumbnails: { set(...): Promise<unknown> };
  };
}
```

**Auth wrapper to reuse for `findExisting`, `checkHealth` and the `publish` refactor** (lines 152-172). `publish()` repeats this logic at lines 243-267. Refactor it to call `withClients`:
```ts
async function withClients<T>(ctx: Record<string, unknown>, fn: (yt: YoutubeClients['youtube']) => Promise<T>): Promise<T> {
  const stored = await tokenStore.get('youtube', config.accountId);
  if (!stored) throw new ReauthRequiredError('youtube', 'no stored OAuth token');
  const { oauth, youtube: yt } = makeClients();
  let current: Record<string, unknown> = { ...stored.tokens };
  oauth.setCredentials(stored.tokens as Credentials);
  const pendingSaves: Array<Promise<void>> = [];
  oauth.on('tokens', (fresh) => { current = { ...current, ...(fresh as Record<string, unknown>) }; pendingSaves.push(tokenStore.save(...).catch(...)); });
  try { return await fn(yt); } finally { await Promise.all(pendingSaves); }
}
```
The token-health forced refresh means calling `oauth.setCredentials({ ...stored.tokens, access_token: undefined, expiry_date: 0 })` inside this wrapper. The wrapper needs a small option to do that.

**Classifier pattern to copy for `classifyPublishError`** (lines 119-134). It must run on the **raw** error **before** `sanitizeGoogleError` (line 298):
```ts
function googleStatusReason(err: unknown): { status: number | null; reason: string | null } { ... }

export function classifyThumbnailError(err: unknown): ThumbnailResult {
  const { status, reason } = googleStatusReason(err);
  if (status === 429 || reason === 'uploadRateLimitExceeded') return 'pending';
  if (status === 403 || reason === 'forbidden') return 'unsupported';
  return 'failed';
}
```

**Insert call site to change** (lines 269-299). Add `publishAt` to `status` (only for public + future slot, RESEARCH Pattern 4), put `eli5job-<jobId>` first in `tags`, add the description marker, and include `publishAt` in `sent`. The catch at 297-299 becomes `throw new PublishError(classifyPublishError(e), sanitizeGoogleError(e).message)`. Keep `ReauthRequiredError` as `rejected`.
```ts
const status = { privacyStatus, selfDeclaredMadeForKids: false, containsSyntheticMedia: config.containsSyntheticMedia };
const sent = { privacyStatus, containsSyntheticMedia: config.containsSyntheticMedia, selfDeclaredMadeForKids: false, title, categoryId: config.categoryId };
...
} catch (e) {
  throw sanitizeGoogleError(e);
}
```

**Read-back comparison** (line 313). Compare with the **sent** privacy (`private` when scheduled), per Pitfall 3:
```ts
if (privacyReported !== null && privacyReported !== privacyStatus) { log.warn(...'youtube applied a different privacy'); }
```

**Non-throwing list-call pattern** (lines 190-199, the processing poll). Use it for the paged `playlistItems.list` → `videos.list` in `findExisting`. Unlike the poll, `findExisting` must **throw** on API error, because D-01 says a failed check means needs_attention:
```ts
try {
  const res = await yt.videos.list({ part: ['processingDetails'], id: [remoteId] });
  ...
} catch (e) {
  const err = sanitizeGoogleError(e);
  if (err instanceof ReauthRequiredError) throw err;
  log.warn({ ...ctx, err: err.message }, '...');
}
```

---

### `packages/core/src/ports/publisher.ts` (port): extend

**Analog:** itself (lines 1-35). Widen `platform: 'youtube'` (line 27) to `PlatformId = 'youtube' | 'tiktok' | 'instagram' | 'facebook'`. Add to `PublishInput` (lines 7-11): `publishAt?: string | null` and `privacy`. Add an optional method next to `setThumbnail?` (line 34), with a JSDoc in the same style:
```ts
setThumbnail?(remoteId: string, coverPath: string): Promise<ThumbnailResult>;
// new: findExisting?(jobId: string, sinceIso: string): Promise<{ remoteId; url; privacyReported; publishAt } | null>;  // throws on check failure (D-01)
```
Export the `PublishError { kind: 'rejected' | 'unknown' }` class from core so `upload.ts` can import it without importing the adapter.

### `apps/pipeline/src/adapters/publish/fake.ts` (test fake): extend

**Analog:** itself. Follow the `calls` / `thumbnailCalls` recording pattern (lines 3-18). Add `findCalls`, a settable `existing` map for `findExisting`, and a `nextError: { kind } | null` to drive classify tests. Keep "never touches the network" (line 11).

### `apps/pipeline/src/adapters/publish/index.ts` (factory)

**Analog:** itself. `Publishers` (lines 15-17) becomes `Partial<Record<PlatformId, Publisher>>`. The fail-closed rule (an enabled platform with no adapter throws ConfigError, PUB-07) copies the exhaustive-switch + ConfigError style at lines 30-33:
```ts
default: {
  const unreachable: never = cfg;
  throw new ConfigError(`unknown publisher.youtube.provider: ${String((unreachable as { provider: unknown }).provider)}`);
}
```
The "fail fast at container build time, names the variable, never its value" comment (line 24) applies to Telegram too.

---

### `apps/pipeline/src/adapters/notify/telegram.ts` (adapter, fetch request-response): NEW

**Analogs:** `adapters/notify/console.ts` (port shape) and `adapters/stock/common.ts` (fetch, retry, redaction).

**Port shape** (`console.ts` lines 1-12):
```ts
import type { Notifier, NotifyEvent } from '@eli5/core';
import type { Logger } from '../../logger.js';

export function createConsoleNotifier(logger: Logger): Notifier {
  return {
    async alert(event: NotifyEvent): Promise<void> {
      const { level, message, ...rest } = event;
      logger[level]({ notify: true, ...rest }, message);
    },
  };
}
```

**Injectable deps for tests** (`common.ts` lines 64-74). Copy `fetch?`, `retryMinTimeoutMs?` and `sleep?`:
```ts
export interface StockHttpDeps {
  apiKey: string;
  logger: Logger;
  fetch?: typeof fetch;
  retryMinTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}
```

**Retry with Retry-After and AbortError for non-retryable errors** (`common.ts` lines 94-130). For Telegram, read `parameters.retry_after` from the JSON body. Map 429/5xx to retry, any other 4xx to AbortError, and a 400 "can't parse entities" to one plain-text resend (Pitfall 8):
```ts
if (res.status === 429 || res.status >= 500) {
  const retryAfter = Number(res.headers.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) await sleep(Math.min(retryAfter * 1000, MAX_RETRY_AFTER_MS));
  return err(`... HTTP ${res.status}: ${detail}`, 'transient');
}
return new AbortError(err(`... HTTP ${res.status}: ${detail}`, 'unknown'));
...
return await pRetry(async () => { const res = await doFetch(url, { ...init, signal: AbortSignal.timeout(cfg.requestTimeoutMs) }); ... }, { retries: cfg.retries, minTimeout, factor: 2 });
```

**Redaction** (`common.ts` lines 34-49, `redactStock`). Copy the `out.split(apiKey).join('[REDACTED]')` pattern for the bot token. The token sits in the URL path (`/bot<token>/`), not in `key=`, so also redact `/bot[^/]+/`. Never log `err.cause`.

**Never throws.** Wrap the whole `alert()` in try/catch and log `{status, description}` only. This mirrors `attachThumbnail` in `upload.ts` lines 64-76, where every failure is logged and swallowed.

### `apps/pipeline/src/adapters/notify/composite.ts`: NEW

**Analog:** `console.ts`. `createCompositeNotifier(console, telegram | null)` calls console first, then Telegram inside try/catch. Wire it in `container.ts` line 59, replacing `notifier: createConsoleNotifier(logger)`. Choose Telegram only when both `env.TELEGRAM_BOT_TOKEN` and `env.TELEGRAM_CHAT_ID` are set, the same way `tokenStore` is chosen at line 50:
```ts
const tokenStore = env.TOKEN_ENC_KEY ? createTokenStore({ repo: deps.repo, key: loadEncryptionKey(env), logger }) : null;
```

### `packages/core/src/ports/notifier.ts`: extend

**Analog:** itself (lines 1-10). Add optional fields only (`kind?: 'published'|'scheduled'|'failure'|'needs_attention'|'ramp'|'heartbeat'|'token'`, `url?`, `runUrl?`, `publishAt?`) so every existing `notifier.alert({level, stage, message, jobId})` call still compiles.

---

### `apps/pipeline/src/db/schema.ts` (model) + migration `0005`

**Analog:** `uploads` table (lines 121-139), `oauthTokens` (172-183) for a composite PK, and `jobVariations` (108-119) for a single text PK.

Status enums are TS-only `as const` arrays with a JSDoc per new value (lines 8-41). Add `upload_pending` to `JOB_STATUSES` in the same style:
```ts
  /**
   * CR-02: the publish outcome is unknown ...
   */
  'needs_attention',
] as const;
```
Column style (timestamps as ISO text; nullable unless needed):
```ts
attempts: integer().notNull().default(0),
lastError: text(),
/** VID-05 / D-19: custom thumbnail status; null when no thumbnail was attempted. */
thumbnail: text({ enum: THUMBNAIL_STATUSES }),
updatedAt: text().notNull(),
},
(t) => [primaryKey({ columns: [t.jobId, t.platform] })],
```
Export `XRow = typeof x.$inferSelect` for every new table (lines 185-198).

**Migration format** (`drizzle/0003_remarkable_punisher.sql`). Generate with `drizzle-kit` (`apps/pipeline/drizzle.config.ts`, dialect `turso`). The expected output has CREATE TABLE plus `ALTER TABLE ... ADD` separated by `--> statement-breakpoint`:
```sql
CREATE TABLE `stock_search_cache` (
	`provider` text NOT NULL,
	...
	PRIMARY KEY(`provider`, `queryNorm`)
);
--> statement-breakpoint
ALTER TABLE `job_variations` ADD `style` text;--> statement-breakpoint
ALTER TABLE `uploads` ADD `thumbnail` text;
```
Put all Phase 4 schema in this single migration in Plan 1 (Pitfall 12).

### `apps/pipeline/src/db/repo.ts` (repository)

**Analog:** the `uploads` block (lines 361-389) and `stockCache` (405-424).

Upsert-and-return pattern (durable on resolve, T-01-08):
```ts
async set(jobId: string, platform: string, patch: UploadPatch): Promise<UploadRow> {
  const ts = now();
  await db.insert(uploads).values({ status: 'pending', ...patch, jobId, platform, updatedAt: ts })
    .onConflictDoUpdate({ target: [uploads.jobId, uploads.platform], set: { ...patch, updatedAt: ts } });
  const row = await this.get(jobId, platform);
  if (!row) throw new Error(`upload row ${jobId}/${platform} missing after write`);
  return row;
},
```
New `slots`, `pipelineRuns`, `opsState` (kv with `JSON.parse` via `parseJsonOrNull`, lines 28-35) and `videoLog` blocks follow it. For time comparisons, copy the age check at lines 414-415. Make `now` injectable for the clock-driven ops code (RESEARCH Wave 0 "injectable clock"). The module-level `now` is at line 37.

### `apps/pipeline/src/db/abandon.ts`: extend

**Analog:** itself. Add `'upload_pending'` to `ABANDONABLE` (line 26) and to the CAS `status IN (...)` (line 70). The refusal message style (lines 52-59) applies to "a reconcile check is in progress".

---

### `apps/pipeline/src/orchestrator/run.ts` (orchestrator)

**Analog:** itself.

- **CR-03 missing-dir guard:** add it in `openJob`'s resume loop (lines 184-197), before `bumpResumeAttempts`. Use the existing `exists()` helper (lines 80-81) and `retireJob(deps, running, 'job dir missing on this runner', log)`. Follow the same `continue` pattern as lines 187-189:
```ts
if (!canResumeUnder(running.runMode, runMode, allowFake)) {
  await retireJob(deps, running, `not resumable by a ${runMode} run (created as ...)`, log);
  continue;
}
```
- **`retireJob`** (lines 124-158) and **`settleAfterThrow`** (lines 630-647). The `uploading`/`interrupted` → `needs_attention` branches become → `upload_pending` (the job stays reconcilable). Keep the "burn the topic" behaviour (lines 133, 636), because the video may be live.
- **`JOB_STATUS_FOR_UPLOAD`** (lines 673-678): `interrupted: 'upload_pending'`.
- **Upload call site** (lines 553-565). Add a catch for `UploadInterruptedError` next to `UploadFailedError`, using the same shape (markUsed, setStatus, alert, return summary).
- **Metadata step** (lines 547-551). Persist the `video_log` row here, before `uploadStage`: `buildMetadata(...)`, then `repo.videoLog.upsert(...)`. Also record `jobs.artifactRunId = env.GITHUB_RUN_ID`.

### `apps/pipeline/src/stages/publish-upload.ts` (NEW entry point used by run + retry)

**Analog:** `run.ts` lines 553-589 (call `uploadStage`, then settle job/topic from `upload.status` through `JOB_STATUS_FOR_UPLOAD`). Input is `{ jobId, videoPath, coverPath }` only. Metadata comes from `video_log` (title/description/tags), never from the job dir. Verify the sha256 with `sha256File` from `orchestrator/checkpoint.js` (already used in `upload-resume.test.ts` line 21) against the `mix`/`mix.r2` stage row.

### `apps/pipeline/src/orchestrator/switches.ts`

**Analog:** `isKillSwitchOn` (lines 25-29), a pure function of `(config, env)` read at call time. Add `isPlatformEnabled(config, platform)` and `enabledPlatforms(config)` in the same style, with a one-line requirement tag in the JSDoc (`/** PUB-07: ... */`).

---

### `apps/pipeline/src/cli.ts` (CLI controller)

**Analog:** itself.

**Arg parsing** (lines 68-100). Add `last`, `json`, `video`, `cover`, `slot` and `trigger` options to the `parseArgs` options block. Add `isX` flags matching `command`/`sub` positionals, and extend the usage guard at lines 101-107. Document each command in `USAGE` (lines 26-64) with the same 2-column format.

**Raw-DB command (works without container), use for `db dump`, `heartbeat`, `lock`** (lines 128-146):
```ts
if (isJobAbandon) {
  if (!arg) { process.stderr.write('job abandon needs a job id\n'); return 64; }
  try {
    const r = await abandonJob(config.db, arg);
    process.stdout.write(JSON.stringify({ abandoned: true, ...r }) + '\n');
    return 0;
  } catch (e) {
    if (e instanceof AbandonRefusedError) { process.stderr.write(`eli5: ${e.message}\n`); return 1; }
    throw e;
  }
}
```

**Container command with `finally closeDb`, use for `slot plan`, `publish`, `upload pending`, `upload retry`, `token check`, `log`** (lines 185-198):
```ts
const deps = await buildContainer({ config, logger, env: process.env });
try {
  const report = await ...;
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  return ...;
} finally {
  deps.closeDb();
}
```
Rules to keep:
- Usage errors exit `64` (lines 111-112).
- The RunSummary (or plan JSON) is the **last stdout line** (line 292). Workflows parse it into `$GITHUB_OUTPUT`.
- Top-level errors print only `e.name: e.message` (lines 301-305).
- Validate `--job` against `^j_\d{14}_[0-9a-f]{6}$` before use (RESEARCH Security). `newJobId` at `run.ts` line 75 defines the format.

### `apps/pipeline/src/exit-codes.ts`

**Analog:** itself (lines 9-18). Add `upload_pending` to `RunOutcome` with its own code (for example 5), and document it in the JSDoc header the same way `needs_attention = 4` is documented.

---

### Config: `packages/core/src/schemas/config/index.ts`, `publisher.ts`, `apps/pipeline/src/config.ts`, `config/default.yaml`, `config/actions.yaml`

**Schema section pattern** (`index.ts` lines 113-155, `QaConfigSchema`). Nested `z.object(...).prefault({})` with defaults and a requirement tag in the JSDoc. Register each new section in `AppConfigSchema` (lines 162-177) with `.prefault({})`:
```ts
export const PublishingConfigSchema = z.object({
  enabled: z.boolean().default(true),
});
...
publishing: PublishingConfigSchema.prefault({}),
```
Add `platforms: { youtube: true, tiktok: false, instagram: false, facebook: false }` to `PublishingConfigSchema`. Add new `schedule`, `reconcile` (with `autoReupload: false` default per Open Question 1), `heartbeat` and `llm.pricing`. Put large groups in a new `schemas/config/ops.ts` and re-export it like lines 9-14.

**Per-platform disclosure** (`publisher.ts` lines 11-22): `containsSyntheticMedia` is already there with default true (PUB-06). Keep it.

**Env overrides** (`config.ts` lines 17-36, and `BOOLEAN_PATHS` line 39 for booleans). Add an `ELI5_*` entry per owner-flippable value, for example slot times. `ELI5_YOUTUBE_PRIVACY` and `ELI5_KILL_SWITCH` already exist.

**CI overlay:** copy `config/real.example.yaml` to `config/actions.yaml` (committed, no secrets). Add a test case to `apps/pipeline/test/real-config.test.ts` (lines 10-40 pattern: `deepMerge(readYaml(default), readYaml(overlay))` → `AppConfigSchema.parse` → `expectRealProviders`).

### `packages/core/src/metadata/limits.ts` / `apps/pipeline/src/stages/metadata.ts`

**Analog:** `buildYouTubeMetadata` tag loop (limits.ts lines 86-92). Prepend `eli5job-<jobId>` **first**, so the 500-char cap never drops it (Pitfall 4). The description marker goes into `tail` (line 81), which counts against the byte budget (line 82). The function needs a `jobId` input, threaded through `buildMetadata` (`stages/metadata.ts` line 29):
```ts
const tags: string[] = [];
let chars = 0;
for (const t of ['eli5', 'explained', clean(category)]) {
  if (!t || chars + t.length > LIMITS.youtube.tagsChars) continue;
  tags.push(t); chars += t.length;
}
```

### LLM usage + fact-check counts (OPS-06 cost data)

- `packages/core/src/ports/llm.ts` lines 6-11: add `usage?: { inputTokens; outputTokens }` to `LlmResult`.
- `adapters/llm/anthropic.ts` lines 81-90: `msg.usage` is currently only passed to `log.debug`. Return it in the result object at line 90.
- `orchestrator/topic-loop.ts` line 299 (`meta: res.result`) and line 225: store `{claims, passing, attempt, usage}` in the stage meta. TTS cost is already in the tts stage meta (`stages/tts.ts` line 40, `estimatedCostUsd`).

---

### `apps/pipeline/src/ops/lock.ts` (WR-02 lease): NEW

**Analog:** `db/abandon.ts` lines 64-88. Compare-and-set in one `c.batch(..., 'write')`, with `rowsAffected === 0` meaning the race was lost:
```ts
const results = await c.batch(statements, 'write');
if ((results[0]?.rowsAffected ?? 0) === 0) {
  throw new AbandonRefusedError(`job ${jobId} changed while abandoning; re-run`);
}
```
SQL: `INSERT INTO ops_state(key,value,updatedAt) VALUES('pipeline_lock',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updatedAt=excluded.updatedAt WHERE json_extract(ops_state.value,'$.until') < ?`. All SQL is parameterised (T-03-17-01).

### `apps/pipeline/src/ops/dump.ts` (OPS-08): NEW, partial analog

**Analog:** `db/preflight.ts` `withClient` (lines 22-30), which opens a raw client from config or reuses a client and always closes it. It also tolerates missing tables via `isNoSuchTable` (line 32):
```ts
export async function withClient<T>(target: PreflightTarget, fn: (c: Client) => Promise<T>): Promise<T> {
  if (isClient(target)) return fn(target);
  const client = createClient(target.authToken ? { url: target.url, authToken: target.authToken } : { url: target.url });
  try { return await fn(client); } finally { client.close(); }
}
```
The dump algorithm itself has no codebase analog. Use RESEARCH Pattern 13 (`sqlite_schema`, `SELECT *`, quoting, `X'hex'` blobs, `BEGIN;…COMMIT;`, `node:zlib` gzip). Never print the URL or token (preflight.ts header comment, lines 5-10).

### `apps/pipeline/src/ops/token-health.ts` (OPS-07): NEW

**Analogs:** `youtube.ts` `withClients` (above). Use the `cli.ts` oauth branch (lines 201-213) for building a token store outside the container: `requireGoogleOAuthClient` → `loadEncryptionKey` → `createTokenStore`. Map errors with `ReauthRequiredError` (`security/errors.ts`). Its message already contains the re-auth command, so the alert can forward `e.message`. `token-store.ts` lines 27-42 already throw `ReauthRequiredError` on a key-version or decrypt mismatch. Classify those as "alert + exit non-zero".

### `apps/pipeline/src/ops/slots.ts`, `ramp.ts`, `heartbeat.ts`: NEW, pure decision functions

**Analog:** `orchestrator/switches.ts`. Small exported pure functions with all inputs injected (`config`, `env`) and a JSDoc that names the requirement and the fail-closed rule. Example (lines 76-81):
```ts
export function canResumeUnder(jobMode: JobRunMode | null, runMode: JobRunMode, allowFakeContent: boolean): boolean {
  if (runMode === 'dry_run' || runMode === 'fake_publisher') return true;
  if (jobMode === 'publish') return true;
  ...
  return false;
}
```
Pass `now: Date` as a parameter (no `new Date()` inside), so tests use a fixed clock. Keep the repo-touching wrappers separate from the pure `resolveSlot` / `evaluateRamp` / `checkHeartbeat` / `decideReconcile`. The heartbeat alert path copies `retireJob`'s alert call (`run.ts` lines 152-157), including the `.slice(0, 2000)` cap.

### `apps/pipeline/src/ops/video-log.ts` (OPS-06): NEW

**Analogs:** the `repo.ts` upsert (above) and the CLI JSON report convention (`seeds-check.ts` exports a typed `Report` interface; the CLI prints `JSON.stringify(report, null, 2)`). `--json` prints the rows. Without it, print a short table and reuse the same short-form formatter the Telegram success message uses.

---

### `.github/workflows/*.yml` (CI, cron/dispatch): NEW

**Analog:** `.github/workflows/render-benchmark.yml` (all 85 lines).

Header, permissions, concurrency (lines 5-25). Change the group to `pipeline` for publish and retry, add `queue: max`, and give heartbeat/token/backup their own groups (Anti-Patterns):
```yaml
on:
  workflow_dispatch:
    inputs:
      x264Preset:
        description: x264 preset (ELI5_X264_PRESET)
        type: choice
        ...
permissions:
  contents: read
concurrency:
  group: render-benchmark
  cancel-in-progress: false
```
Checkout and Docker build with the gha cache (lines 32-47):
```yaml
- uses: actions/checkout@v7
  with:
    persist-credentials: false
- uses: docker/setup-buildx-action@v4
- name: Build the pipeline image
  uses: docker/build-push-action@v7
  with: { context: ., load: true, tags: eli5:bench, cache-from: type=gha, cache-to: type=gha,mode=max }
```
Run with a named container (no `--rm`), capture the exit code, `docker cp` out, then upload with `if: always()` (lines 55-85). Pass inputs through `env:`, never as `${{ }}` inside `run:`; line 57 already does this:
```yaml
- name: Render benchmark
  env:
    X264_PRESET: ${{ inputs.x264Preset }}
  run: |
    set +e
    docker run --name bench -e ELI5_X264_PRESET="$X264_PRESET" -e ELI5_RENDER_GL=swangle eli5:bench bench ...
    rc=$?
    set -e
    docker cp bench:/app/runs/bench/. ./bench-out/ || true
    exit $rc
- name: Upload results
  if: always()
  uses: actions/upload-artifact@v7
  with: { name: render-benchmark, path: ..., if-no-files-found: warn, retention-days: 14 }
```
Phase 4 additions:
- `schedule:` crons at :17/:23/:37/:47.
- `actions: read` permission for download-artifact.
- `actions/download-artifact@v8` with `run-id` + `github-token`.
- Artifact name `video-<jobId>`.
- Retention 14 days (video) or 30 days (backup).
- Secrets passed as `-e NAME` from step `env:`.
- `ELI5_KILL_SWITCH: ${{ vars.ELI5_KILL_SWITCH || '0' }}`.
- `ELI5_CONFIG_FILE=config/actions.yaml`.
- The image entrypoint is `pnpm eli5` (`Dockerfile` line 43) and it runs as `USER node` (line 24), so copy retry inputs **into** a created container (Pitfall 9).

### `scripts/ci/run-eli5.sh`: NEW

**Analog:** `scripts/docker-smoke.sh` lines 109-116 (an args array with conditional `-e` entries):
```bash
local args=(--name "$BENCH_CTR" --cpus="${BENCH_CPUS:-2}" --memory="${BENCH_MEM:-7g}" -e ELI5_RENDER_GL=swangle)
if [ -n "${ELI5_RENDER_CONCURRENCY:-}" ]; then args+=(-e "ELI5_RENDER_CONCURRENCY=$ELI5_RENDER_CONCURRENCY"); fi
docker run "${args[@]}" "$IMAGE" bench ...
```
Do **not** copy line 157 (`--env-file`). CI must use `-e NAME` passthrough only (RESEARCH Security).

---

### Tests: NEW and extended

**Container-based test harness:** `apps/pipeline/test/helpers/deps.ts` (lines 32-49). It provides `makeTestDeps({ config, env })`, an isolated tmp DB and `cleanup()`. Use it for reconcile, upload-retry, video-log, heartbeat, lock and platforms.

**State-machine test pattern:** `apps/pipeline/test/upload-resume.test.ts`.
- `vi.mock` stand-ins for render/mix/qa (lines 10-48).
- Env save/restore in `beforeEach`/`afterEach` (lines 73-87).
- A helper that fabricates the mid-publish row (lines 61-67, `crashMidPublish`).
- `vi.spyOn(deps.publishers.youtube, 'publish')` plus `vi.spyOn(deps.notifier, 'alert')` assertions (lines 93-117).
- A direct `uploadStage(...)` unit call (lines 188-194).

Its tests 1-6 assert the **old** CR-02 behaviour. Plan 1 must rewrite them for D-01 (found → posted, defer, re-upload once, check failure → needs_attention).

**Adapter test pattern with stubbed Google clients:** `apps/pipeline/test/youtube.test.ts` lines 1-75.
- The `stub()` builds `oauth` as an `EventEmitter` plus `vi.fn` `insert`/`list`/`thumbSet`.
- `store()` is a fake `TokenStore`.
- `ytConfig()` parses through the real Zod schema.

Extend `stub()` with `channels.list` and `playlistItems.list` for `findExisting`. Reuse it for token-health.

**Mocked-fetch adapter tests:** `apps/pipeline/test/stock-adapters.test.ts` (it injects `fetch`, `sleep` and `retryMinTimeoutMs` through `StockHttpDeps`). Use the same approach for `telegram.test.ts`.

**YAML-parse static tests:** `apps/pipeline/test/real-config.test.ts` lines 1-12 (a `repoRoot` from `import.meta.url`, plus `parseYaml(readFileSync(...))`). Use it for `workflows.test.ts`, which asserts crons, concurrency group/queue, permissions and `if: always()`.

Run tests with `PATH=$HOME/.nvm/versions/node/v24.11.1/bin:$PATH ./node_modules/.bin/vitest run --project pipeline <file>` (Pitfall 10).

---

## Shared Patterns

### Fail-closed publish gates
**Source:** `apps/pipeline/src/orchestrator/switches.ts` lines 25-29, used in `stages/upload.ts` lines 139-163.
**Apply to:** `stages/upload.ts` re-upload path, `publish-upload.ts`, the `upload retry` CLI and the slot run.
```ts
export function isKillSwitchOn(config: AppConfig, env: Env): boolean {
  const raw = env.ELI5_KILL_SWITCH;
  if (raw === undefined || OFF.has(norm(raw))) return !config.publishing.enabled;
  return true;
}
```
Read it at call time, right before every publisher call (insert **and** re-upload). Reconcile lookups are read-only and may run under the kill switch.

### Secret-safe errors (T-01-09 / T-01-22)
**Sources:** `youtube.ts` `sanitizeGoogleError` lines 103-116; `stock/common.ts` `redactStock` lines 34-49; `cli.ts` lines 301-305.
**Apply to:** the YouTube reconcile and health check, the Telegram adapter, the DB dump and every CLI command.
Error messages only. Never store request or response objects. Cap at 500/1000/2000 chars (`.slice`). Never print the DB URL or token.

### Alert call shape
**Source:** `run.ts` lines 152-157, `upload.ts` lines 123-131.
**Apply to:** every new alert (reconcile, ramp, heartbeat, token, catch-up skip).
```ts
await notifier.alert({
  level: 'error',
  stage: 'resume',
  jobId: job.id,
  message: `Job ${job.id} retired (${reason}); status ${status}; ${topicNote}; ...`.slice(0, 2000),
});
```

### Durable state write before/after each external call (D-06)
**Source:** `repo.uploads.set` (repo.ts lines 372-381) and `upload.ts` steps (d)/(g).
**Apply to:** reconcile (write `reconcileCheckedAt`/`reconcileFirstMissingAt` before deferring), slots (write `running` before render and `scheduled|published|failed` after), and the lock.

### Raw libSQL for commands that must work while migrations are pending
**Source:** `db/preflight.ts` `withClient` (lines 22-32) and `db/abandon.ts`.
**Apply to:** `db dump`, `heartbeat` (read-only), `lock`. Use parameterised SQL and `isNoSuchTable` tolerance.

### Injectable seams for tests
**Source:** `youtube.ts` `YoutubePublisherDeps` (`clientFactory`, `sleep`, lines 54-65); `stock/common.ts` `StockHttpDeps` (`fetch`, `sleep`, `retryMinTimeoutMs`).
**Apply to:** Telegram (`fetch`, `sleep`), token-health (`clientFactory`), and all ops decision functions (`now`).

### Never auto-retry `videos.insert`
**Source:** `youtube.ts` lines 282-299 (no pRetry around insert; pRetry is only used in `stock/common.ts`, `tts/fal.ts` and `tts/edge.ts`).
**Apply to:** the reconcile/re-upload path. pRetry may wrap `channels.list`, `playlistItems.list`, `videos.list` and Telegram only.

## No Analog Found

| File | Role | Data Flow | Reason |
|------|------|-----------|--------|
| `apps/pipeline/src/ops/dump.ts` (dump algorithm) | utility | file-I/O | No SQL serialisation exists. Only the raw-client plumbing (`preflight.ts`) has an analog. Use RESEARCH Pattern 13. |
| Cron/slot logic in `publish.yml` (multi-cron + `github.event.schedule` + gating `plan` job) | CI | cron | The only existing workflow is dispatch-only. Use RESEARCH Pattern 7 and Open Question 3 (a cheap setup-node `plan` job gating the Docker job). |

## Metadata

**Analog search scope:** `apps/pipeline/src/{stages,adapters/publish,adapters/notify,adapters/stock,adapters/llm,orchestrator,db,security}`, `packages/core/src/{ports,schemas/config,metadata}`, `apps/pipeline/test`, `.github/workflows`, `scripts`, `config`, `apps/pipeline/drizzle`
**Files scanned:** about 30 read directly
**Pattern extraction date:** 2026-12-14
