# Phase 1: Walking Skeleton and Long-Lead Setup - Context

**Gathered:** 2026-10-29
**Status:** Ready for planning

<domain>
## Phase Boundary

The operator runs one command (`pnpm pipeline run`) that takes a topic through script → fact-check → voice → captions → Remotion render → **private** YouTube upload. It behaves the same on the host and in the Docker image, and runs with fake adapters (no keys) or real ones (config switch). Stages checkpoint so a killed run resumes. State and encrypted OAuth tokens live in Turso. Dry-run mode and a kill switch exist. The setup guide plus a local OAuth helper get the Google app to "In production" and the TikTok audit and Meta review submitted.

Requirements: FND-01..07, CONT-03, CONT-04, VID-01, PUB-01, SET-01, SET-02.

Not in this phase: topic bank and dedupe beyond "next unused seed" (Phase 2), safety filter (Phase 2), TTS fallback chain and the 62–88s enforcement loop (Phase 2), music and voice rotation (Phase 2), diagrams, stock footage, themes, thumbnails and the QA gate (Phase 3), the scheduled cron, retries and notifications (Phase 4), TikTok/Meta uploaders (Phase 6).

</domain>

<decisions>
## Implementation Decisions

### Channel identity & voice
- **D-01:** The channel name is a **placeholder config value** (e.g. `channel.name`) used everywhere: metadata, setup guide, consent text. The operator decides the real name before creating accounts. The setup guide must flag "pick final channel name" as step 0.
- **D-02:** Narrator persona is a **"smart friend"**: casual, warm, confident, light humor, written for an adult/general audience. Avoid kid-directed phrasing (it supports `selfDeclaredMadeForKids=false` and avoids a "Made for Kids" classification).
- **D-03:** Every video **opens with a question hook**: the seed question itself (or a punchier rewording) in the first ~2s, spoken and shown on screen.
- **D-04:** Videos end with a **loop-back ending**: the last line flows naturally back into the opening question/hook to encourage rewatches. No spoken "follow for more" CTA.

### Topic niche & first seeds
- **D-05:** Subject areas: **Science & nature, Tech & how things work, Everyday life & body, History & society.** Seeds must avoid medical advice, politics and other unsafe categories, even before the Phase 2 safety filter exists. "Everyday life & body" is framed as curiosity, not health advice.
- **D-06:** Claude generates **~100 seed questions** into a committed, operator-editable `seeds.json` (roughly balanced across the 4 categories, each tagged with its category).
- **D-07:** Seeds are phrased as **ELI5-style questions** ("Why is the sky blue?"). The question doubles as the on-screen hook.
- **D-08:** Phase 1 picks the **next unused seed** in file order and records it as used/in-progress in Turso. (Claude may add a dev-only `--topic` override for local testing.)

### Fact-check strictness
- **D-09:** The verifier (`claude-sonnet-5-5`) extracts each factual claim and labels it (e.g. `accurate` / `oversimplified-but-fair` / `misleading` / `false`). **Any `misleading` or `false` claim rejects the script.** `oversimplified-but-fair` is acceptable for ELI5.
- **D-10:** On rejection, the writer gets **one revision** using the verifier's feedback, and the revised script is checked again. If it still fails, move to the next topic.
- **D-11:** At most **3 topics per run**. If all fail, the run stops, raises an alert (Phase 1 logs it and the CLI exits non-zero; real notifications come in Phase 4), and the slot is skipped. **An unchecked script is never posted.**
- **D-12:** Topics that fail fact-check are marked **`rejected` with the verifier's reason** stored, and are never auto-retried.

### Skeleton video look
- **D-13:** Background is a **slowly animated gradient** with **a title card showing the question** at the start. No external assets in Phase 1.
- **D-14:** Captions use **bold word-highlight**: 3–5 words on screen, the current word in an accent color, positioned center/lower-third (inside platform safe zones), driven by word timings in `@remotion/captions` format.
- **D-15:** Phase 1 YouTube uploads are **private**. Visibility is a config value defaulting to `private`. After upload, read back the API-reported `privacyStatus` and log it (this addresses the research flag about unverified apps).

### Post-research decisions (2026-10-29)
- **D-16:** The CLI entry is **`pnpm eli5 run`** (script named `eli5`). `pnpm pipeline` is a built-in pnpm 11+ command that overrides a script of that name. Docs and requirements use `pnpm eli5 run`.
- **D-17:** **TikTok: prep only in Phase 1.** Create the developer app, request the `video.publish` scope, set up the sandbox and document the steps in the setup guide. The Direct Post audit is submitted in Phase 6 together with the SET-03 consent page, which the audit demo requires.
- **D-18:** **Meta: no app review.** The setup guide covers creating the app, connecting the operator's own FB Page and IG Business account, and a token smoke test. Review is not required when posting to your own accounts.
- **D-19:** YouTube **`status.containsSyntheticMedia` defaults to `true`** as a config value, and the value sent is logged.

### Claude's Discretion
- Color palette and font: Claude picks a clean, high-contrast palette and a bold sans font (e.g. Inter/Montserrat, bundled in the Docker image). Values live in a config/theme object so Phase 3 can vary them.
- TTS voice choice from the Edge-TTS catalog: a natural English voice that fits the smart-friend persona.
- Script JSON schema details, beyond needing slots for hook, explanation, analogy, diagram-scene cues (unused until Phase 3) and loop-back close.
- How checkpoints are stored (DB rows vs local files plus DB pointers).
- Repo layout, CLI flags, logging format.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Project scope & constraints
- `.planning/PROJECT.md` — Core value, constraints, key decisions (Turso, model ids, 62–88s, private repo)
- `.planning/REQUIREMENTS.md` — Full text of FND-01..07, CONT-03, CONT-04, VID-01, PUB-01, SET-01, SET-02
- `.planning/ROADMAP.md` §Phase 1 — Goal, success criteria, research flags

### Research
- `.planning/research/SUMMARY.md` — Resolved decisions (D1 Turso, TTS chain, verifier model) and corrections
- `.planning/research/STACK.md` — Versions: Node 24, TS 6.0.x, Remotion 4.0.539 (pinned), `@googleapis/youtube`, `@libsql/client` + `drizzle-orm`, `msedge-tts`
- `.planning/research/ARCHITECTURE.md` — Ports/adapters, stage checkpointing, Docker image (`node` bookworm-slim + Chrome Headless Shell + fonts), OAuth handling
- `.planning/research/PITFALLS.md` — Google OAuth "In production" before minting the refresh token, Remotion-in-CI pitfalls, kids flag, TikTok/Meta submission requirements
- `.planning/research/FEATURES.md` — Script structure and retention notes, AI-disclosure fields

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- None. Greenfield repo (only `.planning/` and `CLAUDE.md` exist).

### Established Patterns
- None yet. This phase establishes them: pnpm workspace, ports/adapters with fakes, zod schemas, stage checkpoints.

### Integration Points
- Later phases plug into the ports defined here (topic source, LLM, TTS, media, uploader, notifier) and the Turso schema (topics, jobs, per-platform post status, oauth_tokens).

</code_context>

<specifics>
## Specific Ideas

- The question hook and the loop-back ending should feel like one seamless loop when the Short auto-replays.
- The fake-adapter path must produce a real, watchable MP4 (fake script + silent or synthetic audio + fake word timings) so `pnpm pipeline run` with no keys demonstrates the whole chain.

</specifics>

<deferred>
## Deferred Ideas

- Choosing the final channel name: an operator decision before account creation (setup guide step 0), not a code task.
- Rotating hook types (question vs surprising fact): Phase 2 variation engine (CONT-06).

</deferred>

---

*Phase: 01-walking-skeleton-and-long-lead-setup*
*Context gathered: 2026-10-29*
