---
phase: 01-walking-skeleton-and-long-lead-setup
verified: 2026-12-02T16:20:00Z
status: passed
score: 5/5 roadmap success criteria verified (2 sub-parts passed by owner override); 13/13 requirement IDs accounted for
overrides_applied: 2
overrides:
  - must_have: "TikTok developer app is created with scopes requested and sandbox ready; Meta app is created with the operator's own IG/FB accounts connected and a token test passing (SC5 tail, SETUP.md steps 6-8, Plan 07 Task 3)"
    reason: "Owner decision 2026-12-01: YouTube only for now. The setup guide for these steps exists (SET-01 is a documentation requirement and is satisfied); the live account work is deferred and tracked in STATE.md Deferred Items. Legal pages (step 6a) already public. Must be done before Phase 6 (TikTok audit / SET-03 and Meta publishing)."
    accepted_by: "owner (Salman)"
    accepted_at: "2026-12-01T00:00:00Z"
  - must_have: "Video uploads to YouTube as private/unlisted (unlisted live test)"
    reason: "Criterion wording is private/unlisted; two private uploads were verified live (host vzQbme4Ox7I, Docker 88PdeGxipSc). The unlisted run was deferred by the owner until the new visuals ship and is required before Phase 4 public publishing (STATE.md Deferred Items). Code path exists: ELI5_YOUTUBE_PRIVACY=unlisted maps to publisher.youtube.privacy enum private|unlisted|public."
    accepted_by: "owner (Salman)"
    accepted_at: "2026-12-01T00:00:00Z"
deferred:
  - truth: "Unlisted privacy behaviour confirmed on the unverified Google app"
    addressed_in: "Phase 4"
    evidence: "STATE.md Deferred Items: 'Unlisted YouTube upload privacy test - required before Phase 4'"
  - truth: "TikTok developer app + sandbox, Meta app with own IG/FB connected + token test, Telegram/Discord notifier set up"
    addressed_in: "Phase 6 (TikTok/Meta) and Phase 4 (alerts)"
    evidence: "ROADMAP Phase 6 'TikTok and Meta Publishing ... once approvals land'; Phase 4 'alerts, heartbeat'"
  - truth: "Review findings CR-01, CR-03, WR-01, WR-02 (upload retry, cross-environment job dirs, uploading marker, locking)"
    addressed_in: "Phase 4"
    evidence: "STATE.md: Phase 4 success criterion 2 (idempotent unattended publishing)"
  - truth: "Review findings WR-04, WR-05, WR-06 (stage chaining, revision lacks previous script, 62-88 s enforcement)"
    addressed_in: "Phase 2"
    evidence: "ROADMAP Phase 2 SC4 (62-88 s duration loop); STATE.md script-rewrite deferral"
  - truth: "Review finding WR-10 (render.fps/captions config ignored by the composition)"
    addressed_in: "Phase 3"
    evidence: "STATE.md: WR-10 goes with Phase 3"
---

# Phase 1: Walking Skeleton and Long-Lead Setup Verification Report

**Phase Goal:** The operator can run one command that takes a topic through script, fact-check, voice, captions, render and a private YouTube upload, the same way locally and in Docker. All long-lead platform approvals are submitted.
**Verified:** 2026-12-02
**Status:** passed (with 2 owner-accepted overrides; see below)
**Re-verification:** No, initial verification

Note on mode: ROADMAP marks the phase `mode: mvp`, but the goal is not written as a user story ("As a ..., I want to ..., so that ..."). Verified against the roadmap success criteria instead of a User Flow Coverage table. Consider rewriting the goal as a user story if MVP-mode tooling is expected to parse it.

## Goal Achievement

### Observable Truths (roadmap success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | `pnpm eli5 run` with no keys gives a 1080x1920 MP4 with word-synced animated captions from fake adapters; swapping an adapter is config only | VERIFIED | `package.json` script `eli5` -> `apps/pipeline/src/cli.ts`; `config/default.yaml` all providers `fake`/`seed-file`; `container.ts` picks adapters only through factories keyed by config; `e2e-fake.test.ts` strips every KEY/TOKEN/SECRET/PROVIDER env var, runs the CLI and asserts 1080x1920 h264 via ffprobe (passes in this run); `CaptionPage.tsx` highlights the active word per frame from `Caption[]` in 3-5 word pages |
| 2 | Real keys: haiku writes, sonnet fact-checks (failures discarded, next topic tried), Edge-TTS voices, Remotion renders, private upload with selfDeclaredMadeForKids=false, ID in Turso; same from Docker | VERIFIED (unlisted sub-part: override) | `llm.ts` defaults `claude-haiku-5-5` / `claude-sonnet-5-5`, no sampling params in `anthropic.ts`; `topic-loop.ts` computes verdict in code, one revision, marks topic rejected, tries next up to `maxTopicsPerRun`; `edge.ts` uses msedge-tts with `wordBoundaryEnabled`; `youtube.ts` always sends `privacyStatus` (refuses undefined), `selfDeclaredMadeForKids: false` (not configurable), `containsSyntheticMedia`, reads status back; `upload.ts` writes `posted` + remoteId immediately. Live evidence (operator, 01-07-SUMMARY): host vzQbme4Ox7I and Docker 88PdeGxipSc, both read back private / madeForKids false, Turso rows posted, job_stages show haiku/sonnet/edge. Dockerfile: node:24-bookworm-slim, Chrome libs, fonts-inter + emoji, `ensureBrowser()` |
| 3 | Killed run resumes from last completed stage without re-calling LLM/TTS | VERIFIED | `checkpoint.ts` reuses `<stage>.json` only when row done + sha256 match + schema parse + isValid; `run.ts` resumes `findRunning()` job; `checkpoint.test.ts` crashes after tts, rebuilds container on same DB, asserts writeScript/factCheck/synthesize/topics.next called 0 times (passes). Docker live run resumed after an Edge TTS failure |
| 4 | Dry-run flag runs everything except upload; kill switch stops all publishing; each one flip | VERIFIED | `switches.ts`: `--dry-run` / `pipeline.dryRun` / `ELI5_DRY_RUN`; kill switch `ELI5_KILL_SWITCH` or `publishing.enabled: false`, fail-closed on unknown values, re-read immediately before publish; `publish-gate.test.ts` cases 1-4 + WR-08 pass |
| 5 | YouTube OAuth helper once; token AES-GCM in DB, auto-refresh; Google app In production; TikTok app + sandbox; Meta app + own accounts + token test | VERIFIED (YouTube/Google part); TikTok/Meta part PASSED (override) | `pnpm eli5 oauth youtube` -> `youtube-helper.ts` (loopback + PKCE, offline+consent); `crypto.ts` AES-256-GCM, random IV, AAD `platform:accountId`; `youtube.ts` merges refreshed tokens and re-saves encrypted; tests in token-store/oauth-helper/crypto pass. Live: token stored `v1:` ciphertext, refresh during upload re-saved, consent screen In production (01-07-SUMMARY). TikTok/Meta/notifications deferred by owner 2026-12-01 |

**Score:** 5/5 truths verified (2 sub-parts via owner override)

### Deferred Items

| # | Item | Addressed In | Evidence |
|---|------|-------------|----------|
| 1 | Unlisted privacy live test | Before Phase 4 | STATE.md Deferred Items |
| 2 | TikTok dev app + sandbox, Meta app + IG/FB + token test (SC5 tail, "all long-lead approvals submitted") | Phase 6 | Owner deferral; STATE.md Deferred Items |
| 3 | Telegram/Discord notifier setup (SETUP.md step 8) | Phase 4 | Owner deferral |
| 4 | CR-01, CR-03, WR-01, WR-02 | Phase 4 | STATE.md |
| 5 | WR-04, WR-05, WR-06 | Phase 2 | STATE.md |
| 6 | WR-10 | Phase 3 | STATE.md |

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `apps/pipeline/src/cli.ts` | run / db migrate / oauth youtube | VERIFIED | Parses args, builds container, prints RunSummary, exit codes |
| `apps/pipeline/src/orchestrator/run.ts` | topic loop -> tts -> props -> render -> upload | VERIFIED | Each stage via `runStage` |
| `apps/pipeline/src/orchestrator/checkpoint.ts` | Durable stage checkpoints | VERIFIED | Atomic write, sha256 check |
| `apps/pipeline/src/orchestrator/topic-loop.ts` | Fact-check loop D-09..D-12 | VERIFIED | Wired from run.ts |
| `apps/pipeline/src/orchestrator/switches.ts` | Dry-run + kill switch | VERIFIED | Used in cli.ts, run.ts, upload.ts |
| `apps/pipeline/src/adapters/llm/anthropic.ts` | Haiku writer, Sonnet verifier | VERIFIED | Selected via `llm.provider` |
| `apps/pipeline/src/adapters/tts/edge.ts` | Edge TTS + word boundaries | VERIFIED | Selected via `tts.provider: edge` |
| `apps/pipeline/src/adapters/publish/youtube.ts` | Private upload + read-back | VERIFIED | Selected via `publisher.youtube.provider` |
| `apps/pipeline/src/security/{crypto,token-store}.ts` | AES-GCM token store | VERIFIED | Used by container and oauth helper |
| `apps/pipeline/src/oauth/youtube-helper.ts` | One-time OAuth CLI | VERIFIED | Wired to `oauth youtube` |
| `apps/pipeline/src/db/*`, `drizzle/0000_*.sql` | libSQL/Turso state + migrations | VERIFIED | `TURSO_DATABASE_URL` overrides `db.url` |
| `apps/video/src/Eli5Short.tsx`, `captions/CaptionPage.tsx` | 9:16 composition, animated captions | VERIFIED | Rendered by `stages/render.ts` |
| `packages/core/src/ports/*` | Ports for topics, llm, tts, stock-media, music, publisher, tokens, notifier | VERIFIED | Stock/music interface-only by plan design |
| `Dockerfile`, `scripts/docker-smoke.sh` | Node 24 + Chrome + fonts image, fake/real smoke | VERIFIED | Live Docker upload 88PdeGxipSc |
| `docs/SETUP.md` | Setup guide incl. Google, TikTok, Meta, Turso, notifications, GitHub secrets | VERIFIED | Steps 0-11 + troubleshooting present |
| `seeds/seeds.json`, `config/*.yaml`, `.env.example` | Seeds, default/real config | VERIFIED | |

### Key Link Verification

| From | To | Via | Status |
|------|----|-----|--------|
| cli.ts | runPipeline | `buildContainer` + `runPipeline` | WIRED |
| container.ts | adapters | `createX(config.x, deps)` factories | WIRED |
| run.ts | uploadStage -> youtube publisher | `deps.publishers.youtube.publish` | WIRED |
| youtube.ts | token store | `tokenStore.get/save`, `oauth.on('tokens')` | WIRED |
| upload.ts | uploads table | `repo.uploads.set('posted', remoteId)` right after publish | WIRED |
| config.ts | env overrides | `ELI5_*`, `TURSO_*`, `ELI5_YOUTUBE_PRIVACY` | WIRED |

### Data-Flow Trace (Level 4)

| Artifact | Data | Source | Real data | Status |
|----------|------|--------|-----------|--------|
| Eli5Short / CaptionPage | `captions`, `audioFile`, `hook` | props stage from tts stage (Edge WordBoundary or fake timings) and script stage | Yes (live MP4s uploaded) | FLOWING |
| uploads row | remoteId, privacyReported | `videos.insert` + `videos.list` read-back | Yes (live) | FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Hermetic suite incl. fake e2e (ffprobe 1080x1920 h264), resume, publish gate, token store, OAuth | `pnpm vitest run` | 18 files passed, 1 skipped; 142 passed, 1 skipped | PASS |
| Types | `pnpm typecheck` | 3 projects, exit 0 | PASS |
| Live YouTube / Docker | not re-run (forbidden by brief) | operator evidence vzQbme4Ox7I, 88PdeGxipSc | Accepted (operator-verified) |

### Probe Execution

No `scripts/*/tests/probe-*.sh` exist and no probes are declared. `scripts/docker-smoke.sh` was not run (it builds an image and, in real mode, uploads).

### Requirements Coverage

All 13 IDs in the brief are claimed by at least one plan (01: FND-01/02, VID-01; 02: same; 03: FND-03/04/06; 04: CONT-03/04; 05: FND-05, SET-02, PUB-01; 06: FND-07, SET-01; 07: re-verifies live). REQUIREMENTS.md maps exactly these 13 to Phase 1. No orphans.

| Requirement | Plan | Status | Evidence |
|-------------|------|--------|----------|
| FND-01 | 01, 02 | SATISFIED | Fake e2e passes with no keys |
| FND-02 | 01, 02 | SATISFIED | Ports in `packages/core/src/ports`, factories in container; notifier is console-only for now (real notifiers Phase 4) |
| FND-03 | 03 | SATISFIED | checkpoint.ts + resume test |
| FND-04 | 03 | SATISFIED | libSQL client, Turso via env, live rows in Turso |
| FND-05 | 05 | SATISFIED | AES-256-GCM + AAD, refresh re-saved encrypted (live) |
| FND-06 | 03 | SATISFIED | switches.ts + publish-gate tests |
| FND-07 | 06, 07 | SATISFIED (local + Docker) | Live Docker upload. GitHub Actions/VPS parity not yet exercised (Phase 4 scheduling) |
| CONT-03 | 04, 07 | SATISFIED | Script schema: hook, beats, analogy, diagramCue, loopBackClose; haiku default |
| CONT-04 | 04, 07 | SATISFIED | Sonnet verifier, verdict in code, bounded topics/revisions |
| VID-01 | 01, 02 | SATISFIED | 1080x1920 h264 + per-word highlight captions |
| PUB-01 | 05, 07 | SATISFIED | madeForKids false, configured privacy, live read-back |
| SET-01 | 06, 07 | SATISFIED (guide) | SETUP.md covers every listed item; executing the TikTok/Meta/notification steps is owner-deferred |
| SET-02 | 05, 07 | SATISFIED for YouTube | `pnpm eli5 oauth youtube`. "each platform" (TikTok/Meta) helpers do not exist yet; tokens for those platforms come with Phase 6 together with the deferred app setup |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| (src, scripts, config, docs) | - | TBD/FIXME/XXX | none found | - |
| (src) | - | TODO/HACK/placeholder impl | none found | `channel.name` placeholder in default.yaml is intentional (D-01); local.yaml sets "Tiny Big Questions" |
| `.planning/ROADMAP.md` | 39, 64 | Plan 01-07 unchecked, "6/7 plans executed" | Info | Bookkeeping: update when the phase is closed |
| `docs/SETUP.md` | Step 4 | Missing note that Google Publish needs Branding links + authorized domain first | Info | Open item from 01-07-SUMMARY |

### Human Verification Required

None outstanding for Phase 1. The live checks (OAuth consent, host and Docker private uploads, Turso read-back) were done by the operator on 2026-12-01 and recorded in 01-07-SUMMARY.md. The remaining human checks (unlisted test, TikTok/Meta/notifications) are owner-deferred, listed above.

### Gaps Summary

No unaccepted gaps. The walking skeleton is real: one command takes a topic through fact-checked script, Edge voice, word captions, Remotion render and a private YouTube upload, on the host and in Docker, with resume, dry-run and kill switch working and tested.

The second sentence of the goal, "All long-lead platform approvals are submitted", is NOT met. Only the Google side is done (app In production). TikTok and Meta app creation and the notifier setup were deferred by the owner on 2026-12-01. This affects the tail of Success Criterion 5 and the "each platform" part of SET-02. SET-01 is met as a guide. It is recorded as an owner override, not a silent pass. TikTok's audit is the longest-lead item, so the owner should schedule this setup well before Phase 6 rather than at its start.

---

_Verified: 2026-12-02_
_Verifier: Claude (gsd-verifier)_
