---
phase: 01-walking-skeleton-and-long-lead-setup
plan: 07
subsystem: live-setup-and-first-uploads
tags: [setup, oauth, youtube, turso, docker, live-run, hermetic-tests]
requires: ["01-06"]
provides:
  - "Live accounts: Turso DB, Anthropic key, GCP project tiny-big-questions (YouTube Data API v3, consent screen In production, Desktop OAuth client), brand channel Tiny Big Questions (UClI3yWMUJH2hRQw3zlzBJ9g, not made for kids)"
  - "Encrypted YouTube refresh token in Turso oauth_tokens (v1: ciphertext, scopes youtube.upload + youtube.readonly)"
  - "Two real private uploads: vzQbme4Ox7I (host) and 88PdeGxipSc (Docker)"
  - "Public legal pages: https://sulmanpucit.github.io/tiny-big-questions-legal/{,privacy,terms}"
  - "Hermetic test config: explicit env skips config/local.yaml; e2e blanks real secrets and pins the overlay"
affects: [02, 03, 04, 06]
key-files:
  created:
    - apps/pipeline/test/logger.test.ts
    - .planning/research/video-quality/ (script-audit.md, visual-direction.md, architecture.md, sky-blue-example.json, prototype stills)
  modified:
    - apps/pipeline/src/logger.ts
    - apps/pipeline/src/config.ts
    - apps/pipeline/test/e2e-fake.test.ts
    - apps/pipeline/test/real-config.test.ts
    - .planning/STATE.md
decisions:
  - "Channel is a separate brand account 'Tiny Big Questions', not the owner's personal channel; OAuth consent selected that brand account"
  - "GCP Branding needed home/privacy/terms links plus an authorized domain before Publish was allowed, so the legal pages were published early (public repo sulmanpucit/tiny-big-questions-legal, GitHub Pages)"
  - "Owner rejected the Phase 1 look after the first upload; approved direction: flat-vector mascot-led animated scenes, simple-words/adult-tone narration (not made for kids), visuals next after Phase 1"
  - "Owner deferred the unlisted privacy test and Task 3 (TikTok, Meta, notifications): YouTube only for now"
metrics:
  completed: 2026-12-01
  tasks: "Task 1 done, Task 2 done except the unlisted test (deferred), Task 3 deferred"
---

# Plan 01-07 Summary: live setup and first real uploads

## What was done

**Task 1 (operator setup, done interactively, partly through Claude in Chrome):**
- `config/local.yaml` set to real mode with channel name "Tiny Big Questions"; `TOKEN_ENC_KEY` generated and backed up by the owner.
- Turso database created through the web dashboard (the Homebrew tap needed an untrusted sqld tap, so it was not used); URL and token in `.env`; `pnpm eli5 db migrate` applied the schema.
- Anthropic API key in `.env` and verified with a test call.
- GCP project `tiny-big-questions`: YouTube Data API v3 enabled; consent screen External with scopes youtube.upload and youtube.readonly; Branding links and the `sulmanpucit.github.io` authorized domain; app **In production**; Desktop OAuth client "eli5 pipeline (desktop)" with id and secret in `.env`.
- Brand channel "Tiny Big Questions" created; channel audience set to "not made for kids".
- `pnpm eli5 oauth youtube`: consent granted for the Tiny Big Questions brand account; token stored encrypted (`v1:` prefix, 813 chars). The first two helper attempts timed out (5-minute limit) while the owner worked through the unverified-app warning.

**Task 2 (live runs):**

| Run | Topic | Result | Video | Read-back | Timings |
|---|---|---|---|---|---|
| Host, private | sci-001 "Why is the sky blue?" | published (fact-check failed once, revision passed) | vzQbme4Ox7I | privacyStatus private, madeForKids false | 79.6 s video, render 63 s (macOS 12-core) |
| Docker, private | tech-001 "How does Wi-Fi send data through the air?" | first attempt: Edge TTS "stream closed" error; resumed run published | 88PdeGxipSc | privacyStatus private, madeForKids false | 64.7 s video, bundle 33 s, render 318 s (arm64, 8 CPUs, no GPU) |
| Unlisted test | | **deferred by owner** until the new visuals ship | | | |

Turso check: both uploads rows `posted` with remoteId, privacyRequested/Reported private, madeForKidsReported 0; job_stages for both jobs show script.* on claude-haiku-5-5, factcheck.* on claude-sonnet-5-5 (with promptVersion), tts on edge. Sent values logged: privacyStatus private, containsSyntheticMedia true, selfDeclaredMadeForKids false. Token refresh during upload worked and re-saved the token encrypted.

**Task 3 (TikTok, Meta, notifications): deferred.** Owner decision 2026-12-01: YouTube only for now. The legal pages (step 6a) are already public.

## Deviations

1. **[Rule 1 bug] Empty `ELI5_LOG_LEVEL` crashed every CLI command.** `.env.example` ships `ELI5_LOG_LEVEL=` and `logger.ts` used `??`, so pino got level `""`. Fixed with `||`; regression test `logger.test.ts`. Commit 3a935eb.
2. **[Rule 1 bug, security-relevant] Tests were not hermetic once real config existed.** With `config/local.yaml` and a filled `.env` present, unit tests loaded the real-mode overlay, and the "fake" e2e subprocess re-loaded `.env` (deleted keys are refilled by loadDotEnv; TURSO_DATABASE_URL beats DATABASE_URL). Two test runs made real Anthropic calls and wrote jobs to the production Turso DB; one reached the YouTube upload step and failed only because no token existed yet. Fix: `loadConfig` with an explicit env skips the implicit `config/local.yaml`; the e2e test blanks real secrets and pins `ELI5_CONFIG_FILE=config/default.yaml`; new regression test in real-config.test.ts. The leaked Turso rows (2 jobs, 24 stages, 1 upload, 4 topics) were deleted with owner approval. Commit 3a935eb.
3. **Owner feedback on video quality.** After the first upload the owner rejected the plain look and the jargon in the script ("molecules"). Four research agents produced `.planning/research/video-quality/` (script audit with a new prompt and beat schema, visual direction, scene architecture) and a working animated prototype (branch `worktree-agent-afe41b2d4a54b7cd9`, commit 47c57fd). The script audit also found a revision bug: revisions do not receive the previous script, so the writer pasted the fact-checker's note into the narration. Decisions recorded in STATE.md. Commit 3e943ff.

## Open items carried forward

- Unlisted privacy test before Phase 4 public publishing.
- Edge TTS flaky (2 of 4 real-provider runs failed): the Azure fallback is required (Phase 2).
- Docker render about 5x slower than macOS: benchmark at `--cpus=2` and apply perf rules (Phase 3).
- TikTok, Meta and notification setup deferred (SETUP.md steps 6-8).
- docs/SETUP.md should note that Google's Publish needs Branding links and an authorized domain first.

## Self-Check: PASSED (with documented deferrals)
- Full test suite 128 tests (127 passed, 1 skipped) with real config present; typecheck clean.
- Live private uploads from host and Docker verified in Turso.
