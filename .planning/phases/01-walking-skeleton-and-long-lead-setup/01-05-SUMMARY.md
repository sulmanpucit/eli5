---
phase: 01-walking-skeleton-and-long-lead-setup
plan: 05
subsystem: publishing-and-secrets
tags: [oauth, pkce, aes-256-gcm, youtube, token-store, publisher]
requires: ["01-03"]
provides:
  - "encrypt/decrypt (AES-256-GCM, v1:iv:tag:ct, AAD platform:accountId) and loadEncryptionKey(env) in apps/pipeline/src/security/crypto.ts"
  - "createTokenStore({repo, key, logger}): TokenStore (apps/pipeline/src/security/token-store.ts)"
  - "ReauthRequiredError, OAuthStateError, MissingRefreshTokenError (apps/pipeline/src/security/errors.ts)"
  - "`pnpm eli5 oauth youtube`: runYoutubeOAuth, buildAuthUrl, handleCallback, persistYoutubeTokens, requireGoogleOAuthClient, YOUTUBE_SCOPES"
  - "publisher.youtube.provider youtube: YoutubePublisherConfigSchema {privacy default private, containsSyntheticMedia default true, categoryId '27', notifySubscribers false, accountId?}"
  - "createYoutubePublisher({config, tokenStore, logger, env, clientFactory?}), shortsTitle(), sanitizeGoogleError()"
  - "Deps.tokenStore: TokenStore | null (built only when TOKEN_ENC_KEY is set)"
affects: [01-06, 01-07]
tech-stack:
  added: []
  patterns:
    - "Google clients are injected through clientFactory (called once per publish), so tests stub insert/list and no listener piles up"
    - "googleapis errors are rebuilt from status/reason only and Bearer strings are scrubbed before they reach logs or the uploads row"
    - "A real publisher validates its secrets at container build time, so a missing key fails before any LLM spend"
key-files:
  created:
    - apps/pipeline/src/security/crypto.ts
    - apps/pipeline/src/security/token-store.ts
    - apps/pipeline/src/security/errors.ts
    - apps/pipeline/src/oauth/youtube-helper.ts
    - apps/pipeline/src/adapters/publish/youtube.ts
    - apps/pipeline/test/crypto.test.ts
    - apps/pipeline/test/token-store.test.ts
    - apps/pipeline/test/oauth-helper.test.ts
    - apps/pipeline/test/youtube.test.ts
    - apps/pipeline/test/fixtures/youtube-insert-response.json
  modified:
    - apps/pipeline/src/cli.ts
    - apps/pipeline/src/container.ts
    - apps/pipeline/src/adapters/publish/index.ts
    - packages/core/src/schemas/config/publisher.ts
decisions:
  - "The #Shorts suffix is always kept: the title is trimmed to 92 chars before ' #Shorts' is added, instead of slicing the combined string to 100"
  - "The OAuth CLI checks GOOGLE_OAUTH_CLIENT_ID/SECRET before TOKEN_ENC_KEY, so the first missing secret named is the client id"
  - "A privacy mismatch between request and read-back is logged at warn. It does not fail the upload, because the video already exists"
  - "If saving a refreshed token fails, the upload continues and a warn is logged with the error class only"
  - "The container closes the libSQL client when any adapter factory throws, so fail-fast ConfigErrors do not leak connections"
metrics:
  duration: ~8 min
  completed: 2026-10-30
  tasks: 3
  files: 14
---

# Phase 1 Plan 05: Encrypted tokens, OAuth helper and YouTube publisher Summary

The pipeline can now publish for real. `pnpm eli5 oauth youtube` runs a one-time host-only consent flow (127.0.0.1 loopback, PKCE S256, verified random state). It requires a refresh token and stores the grant as AES-256-GCM ciphertext bound to `youtube:<channelId>`. With `publisher.youtube.provider: youtube`, the publisher uploads the MP4 through `videos.insert` as a private-by-default `#Shorts` video, with `selfDeclaredMadeForKids: false` and `containsSyntheticMedia: true`. It then reads back the status YouTube actually applied and stores it on the uploads row. Refreshed access tokens are merged with the stored refresh token and re-encrypted.

## Tasks

| # | Task | Commits |
|---|------|---------|
| 1 | AES-256-GCM token encryption and encrypted TokenStore | 10de29c (test, RED), ecf3e2f (feat, GREEN) |
| 2 | One-time YouTube OAuth helper CLI | 8fcebe0 (test, RED), cb5707f (feat, GREEN) |
| 3 | YouTube Publisher (private Short, MFK false, synthetic media, read-back, auto-refresh) | 1b710b0 (test, RED), 43a7dc5 (feat, GREEN) |

## Verification

- `pnpm vitest run`: 16 files passed and 1 skipped (edge-live, opt-in). 118 tests passed and 1 skipped.
- `pnpm typecheck`: clean across core, video and pipeline.
- `env -u GOOGLE_OAUTH_CLIENT_ID pnpm eli5 oauth youtube`: exit 1 with `ConfigError: GOOGLE_OAUTH_CLIENT_ID is not set ...`.
- `ELI5_YOUTUBE_PROVIDER=youtube pnpm eli5 run` fails at container build: first naming GOOGLE_OAUTH_CLIENT_ID, then (with client vars set) naming TOKEN_ENC_KEY. The fake path (e2e-fake.test.ts) still runs with no keys.
- Acceptance greps: `aes-256-gcm` 1, `setAAD` 2, `randomBytes(12)` 1 in crypto.ts. Token-store log grep 0. `'127.0.0.1'` 1, `generateCodeVerifierAsync` 1, OOB 0 in youtube-helper.ts. `selfDeclaredMadeForKids: false` 2, `videos.list` 1, `#Shorts` 2, `on('tokens'` 1 in youtube.ts. `default('private')` 1 and `default(true)` 1 in publisher.ts. `case 'youtube'` 1 in publish/index.ts.
- No real Google call was made. Tests stub the OAuth2Client and youtube client, and the auth-URL test uses a real OAuth2Client with dummy ids (no network). The live authorization and upload are Plan 07's job.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing functionality] Container closes the DB when a factory throws**
- **Found during:** Task 2
- **Issue:** With the new fail-fast ConfigErrors from the real publisher, buildContainer would throw after opening libSQL and leave the client open.
- **Fix:** Wrapped adapter construction in try/catch that calls `close()` before rethrowing.
- **Files modified:** apps/pipeline/src/container.ts
- **Commit:** cb5707f

**2. [Rule 3 - Blocking] tokenStore passed via a PublisherDeps extension instead of AdapterDeps**
- **Found during:** Task 2
- **Issue:** The plan's file ownership excludes adapters/deps.ts, but the publisher factory needs the shared token store.
- **Fix:** `PublisherDeps extends AdapterDeps { tokenStore?: TokenStore | null }` in adapters/publish/index.ts. The container passes `{ ...deps, tokenStore }` and exposes `Deps.tokenStore`.
- **Commit:** cb5707f

**3. [Rule 2 - Security hardening] Bearer scrubbing in rebuilt error messages**
- **Found during:** Task 3
- **Issue:** Rebuilding errors from fields alone still copies the API's `message` text.
- **Fix:** sanitizeGoogleError also replaces any `Bearer <token>` in the detail with `[REDACTED]` and caps it at 500 chars.
- **Commit:** 43a7dc5

**4. Added test:** oauth-helper.test.ts has a fifth case for requireGoogleOAuthClient (names only the missing variable).

## Known Stubs

- `config/default.yaml` still selects `publisher.youtube.provider: fake`, by design (FND-01). Switch with `ELI5_YOUTUBE_PROVIDER=youtube` after running the OAuth helper.
- The comment on `ELI5_YOUTUBE_PRIVACY` in apps/pipeline/src/config.ts ("Read once Plan 05 adds ...") is now out of date. The override works. config.ts was outside this plan's file ownership, so the comment was left as is.

## Threat Flags

None beyond the plan's threat model. T-01-19 (127.0.0.1-only listener, PKCE S256, 16-byte state, one callback then close, 5-minute timeout, no OOB), T-01-20/21 (AES-256-GCM, random IV, AAD binding, 32-byte key validated, tamper and swap tests), T-01-22 (errors rebuilt from status/reason; the helper prints only channel title and id), T-01-23 (privacy always sent from a zod enum defaulting to private, adapter assertion, read-back logged), T-01-24 (two scopes only) and T-01-25 (MFK hard-coded false, synthetic-media flag sent and logged) are all mitigated. T-01-26 is transferred to the operator's consent-screen setup (Plans 06/07).

## TDD Gate Compliance

Every task has a RED `test(...)` commit followed by a GREEN `feat(...)` commit: 10de29c then ecf3e2f, 8fcebe0 then cb5707f, 1b710b0 then 43a7dc5. No refactor commits were needed.

## Self-Check: PASSED

- All created files listed above exist on disk.
- Commits 10de29c, ecf3e2f, 8fcebe0, cb5707f, 1b710b0 and 43a7dc5 are present in git log.
