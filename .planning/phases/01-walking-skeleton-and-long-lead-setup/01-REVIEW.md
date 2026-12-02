---
phase: 01-walking-skeleton-and-long-lead-setup
reviewed: 2026-12-01T18:00:00Z
depth: standard
files_reviewed: 76
files_reviewed_list:
  - CLAUDE.md
  - Dockerfile
  - scripts/docker-smoke.sh
  - config/default.yaml
  - config/real.example.yaml
  - config/prompts/script.md
  - config/prompts/factcheck.md
  - apps/pipeline/drizzle.config.ts
  - apps/pipeline/drizzle/0000_goofy_vapor.sql
  - apps/pipeline/src/adapters/deps.ts
  - apps/pipeline/src/adapters/llm/anthropic.ts
  - apps/pipeline/src/adapters/llm/fake.ts
  - apps/pipeline/src/adapters/llm/index.ts
  - apps/pipeline/src/adapters/llm/prompts.ts
  - apps/pipeline/src/adapters/notify/console.ts
  - apps/pipeline/src/adapters/publish/fake.ts
  - apps/pipeline/src/adapters/publish/index.ts
  - apps/pipeline/src/adapters/publish/youtube.ts
  - apps/pipeline/src/adapters/topics/fake.ts
  - apps/pipeline/src/adapters/topics/index.ts
  - apps/pipeline/src/adapters/topics/seed-file.ts
  - apps/pipeline/src/adapters/tts/edge-captions.ts
  - apps/pipeline/src/adapters/tts/edge.ts
  - apps/pipeline/src/adapters/tts/fake.ts
  - apps/pipeline/src/adapters/tts/index.ts
  - apps/pipeline/src/adapters/tts/wav.ts
  - apps/pipeline/src/adapters/tts/xml-escape.ts
  - apps/pipeline/src/cli.ts
  - apps/pipeline/src/config.ts
  - apps/pipeline/src/container.ts
  - apps/pipeline/src/db/client.ts
  - apps/pipeline/src/db/repo.ts
  - apps/pipeline/src/db/schema.ts
  - apps/pipeline/src/exit-codes.ts
  - apps/pipeline/src/logger.ts
  - apps/pipeline/src/oauth/youtube-helper.ts
  - apps/pipeline/src/orchestrator/checkpoint.ts
  - apps/pipeline/src/orchestrator/run.ts
  - apps/pipeline/src/orchestrator/switches.ts
  - apps/pipeline/src/orchestrator/topic-loop.ts
  - apps/pipeline/src/repo-root.ts
  - apps/pipeline/src/security/crypto.ts
  - apps/pipeline/src/security/errors.ts
  - apps/pipeline/src/security/token-store.ts
  - apps/pipeline/src/stages/factcheck.ts
  - apps/pipeline/src/stages/metadata.ts
  - apps/pipeline/src/stages/props.ts
  - apps/pipeline/src/stages/render.ts
  - apps/pipeline/src/stages/script.ts
  - apps/pipeline/src/stages/tts.ts
  - apps/pipeline/src/stages/upload.ts
  - apps/pipeline/test/helpers/deps.ts
  - apps/pipeline/test/e2e-fake.test.ts
  - apps/pipeline/test/real-config.test.ts
  - apps/pipeline/test/publish-gate.test.ts
  - apps/pipeline/test/youtube.test.ts
  - apps/pipeline/test/topic-loop.test.ts
  - apps/pipeline/test/checkpoint.test.ts
  - apps/video/remotion.config.ts
  - apps/video/src/captions/CaptionPage.tsx
  - apps/video/src/Eli5Short.tsx
  - apps/video/src/fonts.ts
  - apps/video/src/index.ts
  - apps/video/src/Root.tsx
  - apps/video/src/TitleCard.tsx
  - packages/core/src/captions/pages.ts
  - packages/core/src/errors.ts
  - packages/core/src/index.ts
  - packages/core/src/ports/index.ts
  - packages/core/src/schemas/config/index.ts
  - packages/core/src/schemas/config/llm.ts
  - packages/core/src/schemas/config/publisher.ts
  - packages/core/src/schemas/config/topics.ts
  - packages/core/src/schemas/config/tts.ts
  - packages/core/src/schemas/topic.ts
findings:
  critical: 3
  warning: 10
  info: 9
  total: 22
status: issues_found
---

# Phase 1: Code Review Report

**Reviewed:** 2026-12-01T18:00:00Z
**Depth:** standard
**Files Reviewed:** 76
**Status:** issues_found

## Narrative Findings (AI reviewer)

## Summary

The adapter layer is careful. Secrets stay out of logs and error messages, the Google errors are sanitized, AES-GCM uses AAD bound to the row, privacy is always sent, the kill switch fails closed, and LLM output is validated with Zod. The weak spots are in **job and topic lifecycle state**, the part that has to make "at least one video per day, unattended" true:

- A job only resumes while its status is `running`. The job is set to `rendered` (and the topic marked `used`) **before** the upload. So a crash or timeout during upload, or any upload failure, loses the day's video with no automatic retry.
- One `--topic` run with a question that is also in `seeds.json` wedges the pipeline later: a UNIQUE-constraint crash that every later run hits again.
- `jobs.dir` is an absolute host path in a DB that is shared across host, Docker and Actions. A crashed job from one environment blocks all the others.

I checked the two fixes from commit 3a935eb:
- The logger fix is correct for an empty value.
- The `loadConfig` overlay fix is correct.
- The e2e hermeticity fix is a denylist and still lets `ELI5_*_PROVIDER` overrides from `.env` into the "fake" run (WR-09).

The revision prompt not receiving the previous script is already known. It is listed briefly as WR-05, and the 2026-12-01 run artifact shows its effect.

## Critical Issues

### CR-01: An upload that crashes or fails is never retried, and its topic is already burned

**File:** `apps/pipeline/src/orchestrator/run.ts:154-171`, `apps/pipeline/src/db/repo.ts:80-82`
**Issue:** `runPipeline` calls `repo.jobs.setStatus(jobId, 'rendered')` and `repo.topics.markUsed(topic.id)` before `uploadStage`. `openJob` resumes only through `repo.jobs.findRunning()`, which filters on `status = 'running'`. As a result:
- (a) If the process is killed during upload (Actions timeout, runner preemption, OOM), or `uploadStage` throws anything other than `UploadFailedError` (for example a libSQL write error in `repo.uploads.set`), the job stays `rendered` forever. The next scheduled run creates a new job with a new topic, and no alert fires.
- (b) Any `UploadFailedError` (a transient 5xx, a network reset, quota) sets the job to `failed`, which is also never resumed.

In both cases the rendered and fact-checked video is lost unless someone runs `--job <id>` by hand. The topic is already `used`, so it is never produced again. This breaks the core value ("generate -> verify -> render -> upload to YouTube must work") on the first transient YouTube error.
**Fix:** Keep the job resumable until the upload reaches a terminal state, and retry transient failures:
```ts
// run.ts: do not leave 'running' before the upload is terminal
await repo.jobs.setStatus(jobId, 'running'); // or a dedicated 'awaiting_upload' that findRunning also returns
...
// repo.ts
async findResumable() {
  return db.select().from(jobs)
    .where(inArray(jobs.status, ['running', 'rendered']))
    .orderBy(desc(jobs.createdAt)).get() ?? null;
}
```
Mark the topic `used` only once the upload is `posted` (or dry-run/blocked, see WR-03). Treat upload failures classified as transient (5xx, ECONNRESET, quota) as retryable on the next run with a cap on `uploads.attempts`, and keep only `ReauthRequiredError` and 4xx-validation failures as terminal `failed`.

### CR-02: A seed whose question was already used via `--topic` crashes with a UNIQUE violation on every run

**Status:** Fixed in 6c2531e. The seed source also checks status by question; `markInProgress` reuses an existing row with the same question and returns the canonical topic, which a wedged job also recovers through.

**File:** `apps/pipeline/src/db/repo.ts:44-50`, `apps/pipeline/src/adapters/topics/seed-file.ts:34-41`, `apps/pipeline/src/db/repo.ts:61-69`
**Issue:**
1. `upsertCliTopic` stores a `--topic` question under id `cli-<sha1>`.
2. The seed-file source later picks seeds by **id** only (`status.get(s.id)`). A seed with the same question text, for example `sci-001` "Why is the sky blue?" (the obvious thing to test `--topic` with), therefore counts as unused.
3. `markInProgress` then runs `INSERT ... ON CONFLICT(id) DO UPDATE`. The conflict is on the separate `topics_question_unique` index, not on `id`, so SQLite raises `UNIQUE constraint failed: topics.question`.
4. The error is not handled, so the job stays `running`.
5. On every later run, `topic.t1` is a checkpoint hit (the same seed), and `markInProgress` throws again.

The daily loop is wedged until someone edits the DB.
**Fix:** Resolve seeds against the DB by question as well as id, and make the insert tolerant:
```ts
// seed-file.ts
const byQuestion = await repo.topics.getStatusByQuestion(); // Map<question, status>
const seed = seeds.find((s) => {
  const st = status.get(s.id) ?? byQuestion.get(s.question);
  return st === undefined || st === 'new';
});
```
In `markInProgress`, look up an existing row by `question` first and reuse its id, as `upsertCliTopic` already does.

### CR-03: Absolute `jobs.dir` in a shared Turso DB wedges other environments and orphans topics

**File:** `apps/pipeline/src/orchestrator/run.ts:76-79,92`, `apps/pipeline/src/orchestrator/topic-loop.ts:69-80`
**Issue:**
- New jobs store `dir: path.join(config.paths.runsDir, id)`, an absolute path for the machine that created the job.
- The state DB is Turso, shared by the host, the Docker image (`/app/runs/...`) and Actions (`/home/runner/work/...`). All three were used against the same DB on 2026-12-01.
- `findRunning()` returns the latest `running` job regardless of where it was created, and `mkdir(jobDir, { recursive: true })` then runs:
  - On the macOS host, a Docker-created job means `mkdir /app/runs/...`, which fails (read-only root, EROFS/ENOENT).
  - In the container (uid `node`), a host-created `/Applications/MAMP/...` job fails with EACCES.
  - Every later run in that environment crashes at the same point.
- Even when the path is creatable (Actions to Actions), the artifacts are gone on a fresh runner:
  - The `topic.t1` checkpoint is stale, so `deps.topics.next()` runs again and picks a **different** seed.
  - The original topic stays `in_progress` forever, because `seed-file.ts:36-39` only selects absent or `new` statuses. Seeds silently leak.
**Fix:**
- Store `dir` relative to `runsDir` (the job id is enough) and resolve it against the current `config.paths.runsDir` at open time.
- When a resumed job's artifacts are missing, re-run `topic.tN` with the topic id recorded on `jobs.topicId` (`repo.topics.get`), not `topics.next()`.
- Also reset or reclaim `in_progress` topics whose job is no longer `running`.

## Warnings

### WR-01: The `uploading` intent row is never read, so ambiguous failures re-publish

**File:** `apps/pipeline/src/stages/upload.ts:63-68,86-116`
**Issue:** Before the call, `uploading` is persisted as the T-01-08 intent marker, but on the next attempt only `posted` short-circuits. A crash after YouTube accepted the bytes but before `posted` is written leaves `uploading`. A client timeout after a server-side success records `failed`. Either way, a retry (manual `--job`, or the automatic retry CR-01 asks for) uploads a **duplicate** video. There is also no retry or backoff around `videos.insert`, although the project stack calls for p-retry on every platform call.
**Fix:**
- If `existing.status === 'uploading'`, or it is `failed` with a network/timeout class error, do not re-publish blindly. Either query the channel's recent uploads (`search.list`/`playlistItems.list` on the uploads playlist, matching title and recent `publishedAt`) and adopt the found id, or stop and alert for human confirmation.
- Wrap the insert in p-retry only for errors where no bytes were accepted (for example 5xx on session init).

### WR-02: No lease or lock on jobs, so two processes can resume and publish the same job

**File:** `apps/pipeline/src/orchestrator/run.ts:68-80`, `apps/pipeline/src/db/repo.ts:80-82`
**Issue:** The Actions `concurrency` group only serializes Actions runs. A host or Docker run against the same Turso DB (the documented real-mode workflow) can call `findRunning()` at the same moment as a scheduled run. Both then resume the same job, spend the LLM calls twice and both reach `uploadStage`. Both see no `posted` row and both publish.
**Fix:** Add `lockedBy` and `lockedUntil` columns and claim the job atomically: `UPDATE jobs SET lockedBy=?, lockedUntil=? WHERE id=? AND (lockedUntil IS NULL OR lockedUntil < now)`, then check `rowsAffected`. Refuse to publish without holding the lease.

### WR-03: Dry runs and kill-switch runs burn a seed each and can never be published later

**Status:** Fixed in 21825a0. The topic is marked `used` only after the upload outcome is known; dry-run and kill-switch runs hand it back as `new`. Still open with CR-01: a blocked job is not resumed and published automatically once the switch is off, and a failed upload still consumes its topic.

**File:** `apps/pipeline/src/orchestrator/run.ts:154-155,173-174`
**Issue:** The topic is marked `used` right after render, before the upload gate. A `--dry-run`/`ELI5_DRY_RUN` run, or a run blocked by the kill switch, ends as `dry_run_complete`/`blocked_kill_switch`. Those jobs are never resumed, so every dry run consumes one seed from the finite `seeds.json`. Turning the kill switch off does not publish the video that was blocked.
**Fix:** Call `markUsed` only when the upload is `posted`. For dry run, return the topic to `new`. For `blocked_kill_switch`, keep the job resumable (see CR-01) so it publishes once the switch is off.

### WR-04: Checkpoints are not tied to upstream inputs, so a re-run script can ship with a stale fact-check

**File:** `apps/pipeline/src/orchestrator/checkpoint.ts:61-77`, `apps/pipeline/src/orchestrator/topic-loop.ts:92-115`, `apps/pipeline/src/orchestrator/run.ts:120-153`
**Issue:** `runStage` validates a cached artifact only against its own sha. If `script.t1.json` is missing or changed (partial artifact loss, manual edit), the writer runs again and produces a **new** script. `factcheck.t1` is still `done` with an intact file, so it is a cache hit: the verdict of the **old** script approves the new, never-checked one. The same applies to `tts`, `props` and `render` after an upstream re-run. This bypasses the D-09 accuracy gate.
**Fix:** Record each stage's input hash (for example `sha256` of the upstream artifact) in `job_stages` and treat a mismatch as stale:
```ts
runStage(ctx, `factcheck.${key}`, FactCheckSchema, fn, { inputSha: scriptSha })
// in runStage: if (row.inputSha !== opts.inputSha) -> re-run
```

### WR-05: The revision call does not include the previous script (known)

**File:** `apps/pipeline/src/adapters/llm/anthropic.ts:82-90`, `config/prompts/script.md:31-33`
**Issue:** This is already tracked. Listed here for completeness. The revision prompt says "keep everything else that was fine", but the writer only gets the feedback list. The 2026-12-01 run shows the effect: `script.t1.rev1` was written blind and includes "The sizes here describe the wave not a ball bumping into people", a line that answers feedback about an analogy the reader never saw.
**Fix:** Pass the prior `Script` JSON into `writeScript({ ..., previous })` and include it in the user message.

### WR-06: Nothing enforces the 62-88 s length constraint

**File:** `apps/pipeline/src/orchestrator/run.ts:120-140`, `packages/core/src/schemas/script.ts:19`, `config/prompts/script.md:21`
**Issue:**
- `estimatedWords` is self-reported and never checked. In the 2026-12-01 run the model claimed 200 words, but 224 were narrated.
- No stage checks the TTS duration (`captions.at(-1).endMs`) against the 62-88 s requirement, or against Facebook Reels' 90 s cap.
- An over-long or too-short script goes straight to render and publish.
**Fix:** After the TTS stage, check `lastEndMs + tailMs` against `[62_000, 88_000]`. On failure, request a revision (counted against `maxRevisions`) or reject the topic. Also count the words in code instead of trusting `estimatedWords`.

### WR-07: The OAuth flow stores the requested scopes and never checks what was granted

**Status:** Fixed in cb2025c. `grantedYoutubeScopes` reads `tokens.scope` right after the code exchange, throws `MissingScopeError` naming any missing scope, and the granted scopes are stored.

**File:** `apps/pipeline/src/oauth/youtube-helper.ts:152-167`
**Issue:** Google's granular consent lets the user untick individual scopes. `persistYoutubeTokens` is passed the constant `YOUTUBE_SCOPES` instead of `tokens.scope`. If `youtube.upload` was unticked, the oauth command reports success, and every daily upload then fails with 403 `insufficientPermissions`.
**Fix:**
```ts
const granted = (tokens.scope ?? '').split(' ').filter(Boolean);
for (const s of YOUTUBE_SCOPES) if (!granted.includes(s)) throw new OAuthStateError(`scope not granted: ${s}; re-run and tick every box`);
await persistYoutubeTokens({ ..., scopes: granted });
```

### WR-08: The kill switch reads `process.env`, not the injected env

**Status:** Fixed in 97388c0. `isKillSwitchOn(config, env)` has a required `env`; the pipeline passes `deps.env` and the CLI passes `process.env`. Fail-closed parsing is unchanged.

**File:** `apps/pipeline/src/stages/upload.ts:84,95`, `apps/pipeline/src/orchestrator/run.ts:96`, `apps/pipeline/src/orchestrator/switches.ts:20`
**Issue:** `isDryRun(config, deps.env, ...)` uses the injected env, but `isKillSwitchOn(config)` falls back to the global `process.env`. The two publish gates read different sources. An adapter-level `env` passed to `buildContainer` (tests, or a future VPS wrapper) cannot set the kill switch, which is why `publish-gate.test.ts` has to mutate `process.env`. Reading the env at call time is still possible with `deps.env`, as long as the caller passes `process.env`.
**Fix:** Call `isKillSwitchOn(config, deps.env)` everywhere and remove the default parameter, so a missing env becomes a type error.

### WR-09: The e2e hermeticity fix (3a935eb) is a denylist and still lets `.env` provider overrides in

**Status:** Fixed in 9239eb0. The e2e test spawns the CLI with an allowlisted env (process plumbing only), pins `ELI5_CONFIG_FILE=config/default.yaml` and sets the new `ELI5_NO_DOTENV=1`, which `loadConfig` honours.

**File:** `apps/pipeline/test/e2e-fake.test.ts:46-58`, `apps/pipeline/src/config.ts:96-108`
**Issue:**
- The child CLI inherits `...process.env` and loads `.env` into every variable that is still undefined.
- Only five secrets are blanked. `ELI5_TTS_PROVIDER`, `ELI5_LLM_PROVIDER`, `ELI5_YOUTUBE_PROVIDER`, `ELI5_TOPICS_PROVIDER`, `ELI5_YOUTUBE_PRIVACY` and `TOKEN_ENC_KEY` all appear in `.env.example`. If any of them is set in a developer's `.env`, it still flows in and beats `ELI5_CONFIG_FILE=config/default.yaml`:
  - `ELI5_TTS_PROVIDER=edge` makes the "fake" e2e test call the live Edge endpoint.
  - `ELI5_YOUTUBE_PROVIDER=youtube` makes it fail with a ConfigError.
- Any future secret added to `.env.example` will also leak unless someone remembers to add it here.

The `loadConfig` change itself is correct: an explicit env skips the implicit `local.yaml`, and `ELI5_CONFIG_FILE` still applies.
**Fix:** Spawn the CLI with an allowlisted env (`PATH`, `HOME`, `TMPDIR`, `NODE_OPTIONS`, plus the test vars), and add an explicit `ELI5_NO_DOTENV=1` that `loadDotEnv` honours. Do not rely on blanking names one by one.

### WR-10: `render.fps` and `render.captions.*` are dead config

**File:** `apps/video/src/captions/CaptionPage.tsx:33`, `apps/video/src/Root.tsx:7,28-33`, `packages/core/src/schemas/config/index.ts:26-37`
**Issue:** `CaptionPage` hard-codes `{ windowMs: 1600, minWords: 3, maxWords: 5 }`, and `Root` hard-codes `FPS = 30`. Neither value travels in `RenderProps`, so editing `render.captions` or `render.fps` in YAML has no effect, without any error. Validation also lacks the documented `maxWords >= 2*minWords - 1` precondition.
**Fix:** Add `captionPaging` and `fps` to `RenderPropsSchema`, pass them from `buildRenderProps`, use them in `CaptionPage` and `calculateMetadata` (return `fps`), and add a `.refine` for the paging precondition.

## Info

### IN-01: The logger fix covers only the empty string

**Status:** Fixed in 6f95ec4. The level is trimmed and lowercased; unknown values fall back to `info` with a warning.

**File:** `apps/pipeline/src/logger.ts:20`
**Issue:** `||` correctly handles `ELI5_LOG_LEVEL=` (the 3a935eb fix is sound). A value like `INFO`, `verbose` or `" "` still makes pino throw `unknown level` at startup.
**Fix:** Normalize the value with `.trim().toLowerCase()` and fall back to `info` (with a warning) when it is not in `pino.levels.values`.

### IN-02: A failed verifier produces misleading feedback for the writer

**File:** `apps/pipeline/src/orchestrator/topic-loop.ts:37,113`
**Issue:** A `verifier_error` (refusal or max_tokens) is stored as `claims: []`, and `buildFeedback` then tells the writer "The verifier found no checkable claims. State the explanation as clear factual sentences." The revision is spent fixing a problem the script did not have.
**Fix:** When `summary` starts with `verifier_error:`, re-run the verifier, or revise with neutral feedback.

### IN-03: The verifier's high effort can exhaust `maxTokens: 8000`

**File:** `packages/core/src/schemas/config/llm.ts:20-21`
**Issue:** Adaptive thinking tokens count toward `max_tokens`. If thinking at effort `high` reaches the cap, the result is `stop_reason: max_tokens`, which becomes an `LlmOutputError` and is counted as a failed fact-check. That burns topics without anything actually being wrong.
**Fix:** Raise the verifier's `max_tokens` (separate writer and verifier limits), and log `usage` at info level for the first runs.

### IN-04: Saving the refreshed token is fire-and-forget

**Status:** Fixed in 8688f52. Refreshed-token saves are tracked and awaited before `publish()` settles, on success and on failure.

**File:** `apps/pipeline/src/adapters/publish/youtube.ts:117-123`
**Issue:** `tokenStore.save` is not awaited. If a refresh happens late (during the status read-back), `cli.ts` can close the DB first, and the save fails with only a warning. The impact is low because the refresh_token survives.
**Fix:** Track the pending promise and `await` it before `publish()` returns.

### IN-05: A wrong `TOKEN_ENC_KEY` surfaces as an opaque crypto error

**Status:** Fixed in 35ff315. `TokenStore.get` checks `keyVersion` and maps a decrypt failure to `ReauthRequiredError` naming `TOKEN_ENC_KEY`.

**File:** `apps/pipeline/src/security/token-store.ts:25`, `apps/pipeline/src/security/crypto.ts:19-29`
**Issue:** A key mismatch between environments shows up as "Unsupported state or unable to authenticate data" in `uploads.lastError`. The stored `keyVersion` is never checked.
**Fix:** Catch the error in `get`, throw `ReauthRequiredError('youtube', 'token could not be decrypted (TOKEN_ENC_KEY mismatch?)')`, and compare `keyVersion`.

### IN-06: Any request to the OAuth loopback `/` aborts the flow

**Status:** Fixed in bae72c8. Requests on another path or without the expected `state` get a 404 and the flow keeps waiting.

**File:** `apps/pipeline/src/oauth/youtube-helper.ts:104-118`
**Issue:** The first request to `/` without the right `state` (browser preconnect, a stray local request) rejects and closes the server. The impact is an annoyance, not a security hole, because state is still verified.
**Fix:** Ignore (404) requests that carry neither `code` nor `error`, and only settle on a request that has a `state` parameter.

### IN-07: Caption pages render a leading space

**File:** `apps/video/src/captions/CaptionPage.tsx:58,62-68`
**Issue:** Every page after the first starts with a token whose text begins with `' '`. Under `whiteSpace: 'pre-wrap'` that space is rendered, so centered captions sit about half a space off-center.
**Fix:** Trim the start of the first token of each page (`i === 0 ? t.text.trimStart() : t.text`).

### IN-08: Title and tag edge cases

**File:** `apps/pipeline/src/adapters/publish/youtube.ts:56-58`, `apps/pipeline/src/stages/metadata.ts:13-16`
**Issue:**
- `slice` can split a UTF-16 surrogate pair (emoji), which gives an invalid title.
- A `--topic` made only of `<>` characters gives an empty title, which the API rejects.
- CLI topics get the tag `cli`.
**Fix:** Truncate by code points (`Array.from(title).slice(...)`), reject an empty title before publishing, and map the `cli` category to a generic tag.

### IN-09: The fake topic source ignores rejections

**File:** `apps/pipeline/src/adapters/topics/fake.ts:6-13`
**Issue:** With `llm.failFactCheck: true` and `topics.provider: fake`, the loop retries the same `fake-001` topic for t1 to t3. This only affects tests and development.
**Fix:** Return `fake-00${n}` based on how many times the source has been called, or throw `TopicsExhaustedError` after the first call.

---

_Reviewed: 2026-12-01T18:00:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
