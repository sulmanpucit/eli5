# Pitfalls Research

**Domain:** Automated faceless short-form video pipeline (LLM-written ELI5 explainers, Remotion render on GitHub Actions, auto-publish to YouTube Shorts / TikTok / IG Reels / FB Reels for monetization)
**Researched:** 2026-10-29
**Confidence:** MEDIUM overall. Platform API mechanics are HIGH (checked against official docs). Monetization-policy enforcement is MEDIUM/LOW, because platforms don't publish their enforcement rules and most sources are secondary.

> **Phase names used below** are descriptive. The roadmapper should map them onto its final numbering:
> P1 Foundation (repo, state store, CI skeleton, secrets, notifications) · P2 Content engine (topics, script, fact-check, metadata) · P3 Voice + captions · P4 Render (Remotion in CI) · P5 YouTube publish + idempotency · P6 Unattended scheduling and ops hardening · P7 TikTok · P8 Meta (IG + FB Reels) · P9 Monetization and growth hygiene

---

## Changes since the PROJECT.md assumptions were written

These findings update or correct statements in PROJECT.md. The roadmapper should read them first.

1. **YouTube upload quota is no longer the constraint.** On Dec 4, 2025 an upload went from ~1,600 units to ~100 units. Since June 1, 2026, `videos.insert` and `search.list` have their own call-count buckets: the default is 100 `videos.insert` calls/day, separate from the 10,000-unit pool for other methods. 2 uploads/day is far below the limit. (HIGH: official quota page + revision history.)
2. **The "unverified project uploads are forced private" rule may have changed.** The July 28, 2020 revision-history entry is still published. However, the current `videos.insert` reference says: *"Videos uploaded from unverified API projects are not restricted to private viewing mode."* The official sources contradict each other. **Treat this as unconfirmed.** Upload one unlisted test video early in P5, check that it does not get locked, and still file the YouTube API Services compliance audit. (MEDIUM.)
3. **Reddit ended self-service API access in Nov 2025** under the "Responsible Builder Policy". New OAuth tokens need Reddit's approval, and commercial use is restricted further. A greenfield project cannot assume it will get Reddit API credentials. (MEDIUM: r/redditdev announcement thread plus secondary coverage.)
4. **Remotion's free license covers this project**, including automation: "If you are eligible for the Free License, you can also run an automation." That holds while total headcount is 3 or fewer. If the operation grows past 3 people, "Remotion for Automators" costs $0.01/render with a $100/month minimum. (HIGH: remotion.dev license FAQ.)
5. **Facebook Reels have a hard maximum of 90 s**, and the project's target window is 61–90 s. If TTS speed varies, a 90.4 s render gets rejected by FB while TikTok rejects anything at or under 60 s for rewards purposes. The real safe window is about **62–88 s**. (MEDIUM: FB Reels spec, verify in P8.)

---

## Critical Pitfalls

### Pitfall 1: Building the pipeline on Reddit API access you can't legally or practically get

**What goes wrong:**
The topic fetcher is built on Reddit OAuth (snoowrap etc.) or the unauthenticated `.json`/RSS endpoints. Then one of three things happens:
- (a) no API approval is ever granted, under the Responsible Builder Policy;
- (b) GitHub Actions datacenter IPs get 403/429 on unauthenticated endpoints;
- (c) the commercial, monetized use of Reddit data breaches the Data API Terms. That puts the whole project's legal footing at risk.

**Why it happens:**
Older tutorials show `reddit.com/r/explainlikeimfive/top.json` working with no auth. Developers test from a home IP, where it works, and only discover the block once the job runs in CI.

**How to avoid:**
- Treat the topic source as an interface (`TopicSource`) from day one. The **default implementation is not Reddit**: use an LLM-generated topic bank plus a curated seed list committed to the repo, generating 500+ "why/how does X" questions offline in one batch.
- Reddit is an optional adapter, enabled only if API approval is granted. Use titles only, never post bodies or answers, and keep the request rate far below 100 QPM.
- Store only the question title and an internal hash. Don't store Reddit IDs or usernames, and never copy text verbatim into the video.
- Paraphrase the seed question before scripting, so the title isn't a verbatim Reddit title.

**Warning signs:**
- HTTP 403/429 or HTML "blocked" pages from Reddit in CI logs.
- The Reddit app registration page asks for a use-case review.
- More than 0 videos whose title exactly matches a Reddit post.

**Phase to address:** P2 (content engine). Use the topic-bank fallback for the MVP and keep Reddit as a stretch adapter.

---

### Pitfall 2: The YouTube OAuth app stays in "Testing", so the refresh token dies every 7 days

**What goes wrong:**
In week one, uploads work. On day 8 every run fails with `invalid_grant`. In "Testing" publishing status with External user type, Google refresh tokens for non-basic scopes such as `youtube.upload` expire after 7 days.

**Why it happens:**
"Testing" is the default, and local scripts work fine in it. Moving to "In production" shows a scary verification prompt for sensitive scopes, so people put it off.

**How to avoid:**
- Set the consent screen to **In production** before generating the long-lived refresh token.
- For a single-owner app you can keep using it without finishing verification. You will see the "unverified app" interstitial during consent and be limited to 100 users. Both are fine here.
- Request the narrowest scopes: `youtube.upload`, plus `youtube.readonly` for the duplicate check in Pitfall 10.
- Google keeps at most 100 refresh tokens per account per client. Re-running the consent flow repeatedly silently invalidates old tokens, so mint the token once and store it in a single secret.
- Add a daily "token health" step that refreshes the access token at the start of each run. On `invalid_grant`, send a **distinct** Telegram/Discord alert ("re-auth required") instead of a generic failure.

**Warning signs:**
- Failure exactly 7 days after token creation.
- `invalid_grant` / "Token has been expired or revoked".

**Phase to address:** P5 (YouTube publish). Also add the setup checklist item in P1.

---

### Pitfall 3: Assuming TikTok or Meta posts are public before their audits or reviews land

**What goes wrong:**
TikTok's restrictions for unaudited clients, from the official Content Sharing Guidelines:
- Posts can only be `SELF_ONLY`.
- The target account **must itself be set to private** at posting time, or `/publish/video/init/` is blocked.
- At most 5 users can post per 24 h.

Videos posted during that time stay private. Making them public means a manual per-video privacy change after the account goes public. Meta publishing needs:
- a professional IG account linked to a FB Page;
- the `instagram_content_publish` / `instagram_business_content_publish` permissions;
- possibly Page Publishing Authorization;
- Advanced Access through app review for anything beyond app-role accounts.

**Why it happens:**
People expect the API to work the same way the app does. The audit needs a working demo video of your app's UX, which takes days to weeks and can be rejected for UX non-compliance (Pitfall 4).

**How to avoid:**
- Submit the TikTok audit and Meta app review **as early as possible**. They are long-lead and should start in parallel with P2–P4, not after YouTube ships.
- Build the TikTok and Meta adapters behind feature flags, and make "posted privately" a first-class state in post history.
- For Meta: the publishing accounts belong to the app's admin, so Standard Access for app-role users may be enough without full Advanced Access review. **Confirm this in P8.** (LOW–MEDIUM confidence.)
- While TikTok is unaudited, don't post to the real TikTok account at all. Posting privately to a private account and then flipping it public is tedious and doesn't help the account grow. Queue the renders instead, or skip TikTok.

**Warning signs:**
- TikTok `init` errors mentioning privacy level or unaudited client.
- Videos showing "Only me" in the TikTok app.
- Meta `(#10) Application does not have permission` / `(#200)` errors.

**Phase to address:** P1 for submitting the applications (a calendar item, not code). P7 and P8 for implementation.

---

### Pitfall 4: Hard-coding TikTok privacy/interaction settings and failing the audit

**What goes wrong:**
The audit requires your app to:
- call `creator_info/query` before each post;
- show the creator the privacy options that endpoint returns, with no default selection;
- respect `max_video_post_duration_sec` and the comment/duet/stitch disable flags;
- show commercial-content disclosure toggles and obtain explicit consent.

A headless pipeline that hard-codes `PUBLIC_TO_EVERYONE` fails review. It can also fail at runtime when `creator_info` doesn't offer that level.

**Why it happens:**
Fully automated, zero-UI design conflicts with TikTok's "user must choose" UX rules.

**How to avoid:**
- Build a minimal one-time "settings/consent" page: a static page or a tiny local CLI-plus-HTML. There the account owner picks privacy and interaction settings, and those choices are saved as config. This is the UX you show in the audit demo video.
- At post time, still call `creator_info/query` and validate the stored choice against the returned options. If it's no longer allowed, abort TikTok and alert; never downgrade silently.
- Set `is_aigc: true` (AI voice and AI script).
- Respect the limit of 6 requests/minute per user token.
- Use `FILE_UPLOAD` (chunked), not `PULL_FROM_URL`, which needs domain verification of a public host.

**Warning signs:**
- Audit rejection citing "Content Sharing Guidelines".
- Runtime `privacy_level_option_mismatch` errors.

**Phase to address:** P7. Build the consent page before submitting the audit.

---

### Pitfall 5: Hallucinated "facts" auto-published under a confident ELI5 voice

**What goes wrong:**
The script states a false mechanism with total confidence, for example "your stomach digests itself every 2 weeks" or a wrong number. The video goes public with no human review. This leads to:
- misinformation strikes, community notes or comments calling out the error;
- trust loss on a new channel;
- on medical or health-adjacent topics, YouTube's medical misinformation policy, which leads to a strike rather than just demonetization.

**Why it happens:**
- ELI5 simplification *invites* inaccuracy, because analogies get treated as facts.
- A second call to the **same model** with the same context tends to agree with itself (correlated errors).
- A single 0–10 "accuracy score" is easy to game and poorly calibrated.

**How to avoid:**
- **Topic-level filtering first.** Use a deny-list classifier for medical, legal, financial, political, tragedy, current events, and contested science. Prefer stable physics, biology, everyday-tech and history-of-things questions.
- **Claim-level verification.** Extract each factual claim (numbers, dates, causal statements) into a list, then verify each one separately. Fail closed: any claim marked "uncertain" rejects the script.
- **Use a different model/provider (or at least a stronger model) as verifier** than the generator. Haiku generating and Sonnet verifying is cheap at 2 videos/day.
- Ban specific numbers unless verified. Instruct the writer to prefer qualitative statements ("about", "roughly") and flag every analogy as an analogy.
- Keep a JSON audit trail per video (script, claims, verdicts, model versions) in state, so you can trace which check failed.
- Add a **kill switch**: a repo variable `PUBLISHING_ENABLED=false` that the workflow checks first. Add a documented runbook for privating or deleting a video on every platform, using the stored post IDs.

**Warning signs:**
- Fact-check pass rate near 100%: the verifier is rubber-stamping.
- Comments containing "wrong", "actually", "false".
- The same misconception appearing across multiple scripts.

**Phase to address:** P2. The kill switch belongs in P6.

---

### Pitfall 6: Being classified as "inauthentic / mass-produced" content by YPP and TikTok rewards

**What goes wrong:**
The channel gets demonetized at review, or YPP rejects the application. On July 15, 2025, YouTube renamed "repetitious content" to **"inauthentic content"**, explicitly targeting mass-produced, template-driven, low-variation videos. The review happens **at channel level**: one look at 20 thumbnails and voices that all look the same is enough to reject.

TikTok Creator Rewards requires original content longer than 1 minute. Secondary sources report that fully AI-generated content is excluded and that unlabeled AI content is penalized with escalating strikes. (LOW confidence on the exact enforcement, but the direction is clear.)

**Why it happens:**
The value of automation is sameness: one template, one voice, one stock-footage style, one script structure. Reviewers and classifiers look for exactly that pattern.

**How to avoid:**
- Make **per-topic visual work** mandatory. Each video should have at least 2 topic-specific motion-graphic or diagram scenes generated from the script, not just stock B-roll behind captions. This is the strongest "added value" signal.
- Vary structure and presentation:
  - several hook styles;
  - 3+ caption themes and colour palettes;
  - rotated voices within a consistent "host";
  - varied pacing.
  Randomize from a seeded config and record which variant was used.
- Keep a consistent channel persona and voice so it reads as a *show*, not spam. Variety goes in visuals, consistency in brand.
- Never use Reddit text or other creators' clips (already out of scope; keep it that way).
- Hand-check a sample before applying to YPP. Plan a "pre-monetization review" milestone where the user watches 10 random videos.

**Warning signs:**
- YPP rejection email citing "reused" or "inauthentic content".
- Views flatlining after the first ~200 (the Shorts feed stops testing the content).
- TikTok "ineligible for For You" notices.

**Phase to address:** P4 (render variety, topic-specific diagrams) and P9 (pre-YPP audit).

---

### Pitfall 7: ELI5 content gets flagged "Made for Kids"

**What goes wrong:**
"Explain like I'm 5", cartoonish motion graphics and simple language can lead YouTube's classifier, or a careless default, to mark videos as made for kids. Under COPPA rules this:
- disables comments and the notification bell;
- removes personalized ads, so Shorts revenue drops sharply;
- blocks the video from many features.

**Why it happens:**
The project name and style look child-directed. Developers also leave `selfDeclaredMadeForKids` unset.

**How to avoid:**
- Always send `status.selfDeclaredMadeForKids: false` explicitly.
- Set the channel-level audience setting to "No, not made for kids".
- Aim style and wording at curious adults/teens: "simple explanation", not "for kids". Avoid nursery-style visuals or child characters.
- Don't put "for kids" in titles or tags.

**Warning signs:**
- `status.madeForKids: true` coming back from `videos.list` even though you declared false. YouTube overrode you.
- Comments disabled on uploads.

**Phase to address:** P5 (API fields), with the style guide in P4.

---

### Pitfall 8: Unofficial Edge-TTS breaks silently and takes down the whole daily loop

**What goes wrong:**
Edge-TTS is an undocumented Microsoft endpoint. It needs a rotating `Sec-MS-GEC` token and version constant that change with Edge releases, and it rate-limits or 403s bursts from one IP. Datacenter IPs such as GitHub runners are higher risk. When it breaks, Node ports like `msedge-tts` lag behind the Python `edge-tts` fixes by days. Usage is also not covered by any commercial license; the legal position is grey. (LOW–MEDIUM.)

Related: newer `edge-tts` versions changed the default boundary metadata from word-level to sentence-level. If you rely on WordBoundary events for captions, you have to request them explicitly or the captions de-sync. (LOW: verify against the version you pin.)

**Why it happens:**
Free and good quality, so it becomes the default with no fallback.

**How to avoid:**
- Use the TTS provider interface (already planned) **with automatic fallback**: Edge-TTS → OpenAI `gpt-4o-mini-tts` or similar (~$0.01/video) → alert.
- Don't depend on TTS word timestamps for captions. Run **forced alignment / ASR on the output audio** (whisper.cpp via `@remotion/install-whisper-cpp`, or OpenAI transcription with word timestamps). That gives provider-independent word timing, which makes swapping TTS actually work.
- Pin the TTS library version. Add a weekly canary job that synthesizes one sentence and alerts on failure.
- Normalize loudness to about -14 LUFS with ffmpeg `loudnorm`, so voices from different providers sound the same.

**Warning signs:**
- 403 / 401 / WebSocket close codes from the TTS step.
- Empty or zero-length MP3.
- Caption timing drifting after a dependency bump.

**Phase to address:** P3.

---

### Pitfall 9: Remotion renders that work locally but fail or crawl in CI

**What goes wrong:**
- **Missing fonts:** fallback fonts appear in captions and emoji show as tofu, because Ubuntu runners lack your fonts and emoji fonts.
- **Chrome Headless Shell** downloads mid-render and gets cached inconsistently.
- **Stock footage:** 4K Pexels files make `<Video>`/`<OffthreadVideo>` decoding very slow, and runs time out.
- **Memory:** OOM when concurrency is too high.
- **Timing:** non-deterministic frames when `Math.random()` or `Date` is used inside components, so frames flicker.
- **Async assets:** fetched after render starts without `delayRender`, so frames come out blank.

**Why it happens:**
The developer's Mac has fonts, cached Chrome and fast cores. The runner starts clean every time.

**How to avoid:**
- Load fonts via `@remotion/google-fonts` or bundle local font files in the repo, and wait for them before rendering. Include an emoji font such as Noto Color Emoji, or avoid emoji in captions.
- Run `npx remotion browser ensure` as an explicit, cached workflow step (cache keyed on the Remotion version). Pin all `remotion`/`@remotion/*` packages to the **exact same version**; mismatched versions are a top Remotion error.
- Download stock video at **≤1080p** (Pexels and Pixabay offer size variants). Trim and pre-transcode it with ffmpeg to the exact segment length before rendering, and use `<OffthreadVideo>`.
- Use `random(seed)` from `remotion`, never `Math.random()`, inside compositions.
- Render at 30 fps and leave `--concurrency` at its default, or tune it to the runner's vCPU count. Measure: 2,700 frames per video should take a few minutes on a 4-vCPU public-repo runner.
- Add a render smoke test in CI: a 3-second composition rendered on every PR.

**Warning signs:**
- Render time above 15 min.
- `Timed out while waiting for delayRender`.
- Captions in Times New Roman in the output.
- Exit code 137 (OOM).

**Phase to address:** P4.

---

### Pitfall 10: Duplicate posts when a retry follows an upload that actually succeeded

**What goes wrong:**
The YouTube resumable upload completes server-side, but the response is lost through a timeout, runner cancellation or network blip. The job is marked failed, the retry uploads again, and the channel now has two identical videos. That is both a spam signal and embarrassing. The same thing happens on Meta: the container was created and published, then the retry creates a new one. And on TikTok: `init` succeeded, the status was never polled, and the retry re-posts.

**Why it happens:**
"Retry the failed step" logic treats every error as "didn't happen". None of the three APIs offers an idempotency key.

**How to avoid:**
- **Write-ahead state per platform:** `pending → uploading(started_at, local_video_hash, title) → posted(id) | failed(reason)`. Persist the intent **before** calling the API.
- On retry, if state is `uploading`, **reconcile before re-posting**:
  - YouTube: list the uploads playlist (`playlistItems.list`, 1 unit) and match on title, plus a unique per-video marker in the description, e.g. `#e5v-<shortid>`.
  - TikTok: query `publish/status/fetch` with the stored `publish_id`.
  - Meta: query the stored container ID's `status_code`; if `PUBLISHED`, record it. Don't create a new container.
- Make the retry policy per platform. A success on platform A is never redone when platform B fails, which is already a requirement.
- Never auto-retry an upload more than once per run. Escalate to alert instead.

**Warning signs:**
- Two videos with the same title within minutes on any platform.
- A state file showing `uploading` older than 1 hour.

**Phase to address:** P5. The pattern is designed here and reused in P7 and P8.

---

### Pitfall 11: GitHub Actions cron isn't reliable infrastructure

**What goes wrong:**
- Scheduled runs are **delayed during high load, especially at the top of the hour**, sometimes by 30–60+ minutes, and occasionally dropped.
- **In public repos, scheduled workflows are auto-disabled after 60 days without repository activity.** Commits made by the default `GITHUB_TOKEN` may not count reliably.
- Schedules only run from the **default branch**.
- Two runs overlap (a delayed run plus the next one, or manual plus scheduled) and both pick the same topic or both push state, which gives git conflicts and duplicates.
- Private repos get 2,000 free minutes/month (Linux). Two renders a day at 15–20 min, plus retries, can eat that up.

**Why it happens:**
Cron looks like a server cron, but it is best-effort.

**How to avoid:**
- Schedule at odd minutes (e.g. `17 13 * * *`, `43 20 * * *`). Make each run **idempotent per "slot"**, so a late or duplicated run detects "slot already published" and exits.
- Add `concurrency: { group: publish, cancel-in-progress: false }` at workflow level.
- Add a **heartbeat/dead-man's switch**. If no successful publish notification arrives within 26 h, alert. Use healthchecks.io (free) pinged at the end of each run; it alerts when pings stop. This catches dropped or disabled schedules, which by definition can't alert on their own.
- Keep the repo active. Committing state (Pitfall 12) counts as activity, but make sure it is a real commit to the default branch. Or keep the repo private, since auto-disable applies to public repos; then budget minutes.
- Public vs private trade-off: public gives unlimited standard-runner minutes and 4-vCPU runners, but **logs are public** (Pitfall 14). Recommendation: **private repo**, measure minutes in P6, and keep the container image portable for a VPS move.
- Set `timeout-minutes` on every job (default is 360, which burns minutes on a hang).

**Warning signs:**
- The "Actions → workflow disabled" banner.
- Notifications arriving at irregular times.
- Two notifications for the same slot.
- Billing page above 70% of minutes by mid-month.

**Phase to address:** P1 for the skeleton and concurrency, P6 for the heartbeat, timing and minutes budget.

---

### Pitfall 12: State lost or corrupted between ephemeral runs

**What goes wrong:**
- State is kept in `actions/cache`, which is evicted after 7 days unused and is not a database.
- Or it is kept in artifacts, which expire and are awkward to read.
- Or it is committed to the repo with no concurrency control, so pushes are rejected and state is lost.

Losing the used-topics list causes repeat videos, which counts as duplicate content. Losing post IDs breaks reconciliation (Pitfall 10).

**Why it happens:**
Ephemeral runners make persistence an afterthought.

**How to avoid:**
- Pick one durable store early. Options:
  - A JSON/SQLite file committed to a dedicated `state` branch, with `git pull --rebase` and retry, under the concurrency group;
  - A free managed store (Cloudflare D1/KV, Supabase, Turso).
  - Recommendation for $0 and simplicity: **committed JSON on a `state` branch**, plus a schema version field.
- Write state **after every platform step**, not only at the end of the run.
- Keep rendered MP4s out of git. Use a 7–14-day artifact, or a free R2 bucket if you need a public URL for Meta (Pitfall 13).

**Warning signs:**
- Same topic published twice.
- `! [rejected] ... (fetch first)` in logs.
- State file shrinking.

**Phase to address:** P1.

---

### Pitfall 13: Meta Reels publishing mechanics

**What goes wrong:**
- **IG:** `video_url` must be **publicly reachable**; Meta cURLs it. A GitHub artifact URL (auth-gated) or a presigned URL that expires too soon fails. Containers expire after 24 h if not published.
- **Polling:** publishing before `status_code=FINISHED` fails. Meta's guidance is to poll once a minute for no more than 5 minutes; anything else is wrong.
- **Limits:** 100 API posts per rolling 24 h per IG account. Not a constraint here, but don't hammer the API with retries.
- **FB Reels:** a different flow, `/{page-id}/video_reels` with start → upload (rupload) → finish, needing a **Page access token**. Duration must be 3–90 s.
- **Tokens:** long-lived user tokens expire after 60 days. The pipeline dies two months in.

**Why it happens:**
IG and FB are assumed to be "the same Graph API", and token lifetimes are underestimated.

**How to avoid:**
- Prefer the IG resumable upload (`upload_type=resumable` via `rupload.facebook.com`, Facebook Login path), which avoids public hosting. Otherwise upload to a public bucket (Cloudflare R2 public dev URL, free) with an object lifetime of 1–2 days.
- Use a **System User token** from Meta Business Manager (non-expiring) for Page/IG publishing, or a Page token derived from a long-lived user token (non-expiring). Never use a 60-day user token directly.
- Poll the container status with backoff up to about 5–10 min. Treat `ERROR` as terminal and log `status` details.
- Enforce duration ≤ 88 s at render time (see "Changes" #5).

**Warning signs:**
- `Media ID is not available`, error 9007, or `2207026` (unsupported format/duration).
- Token errors around day 60.

**Phase to address:** P8. Add the duration cap in P4.

---

### Pitfall 14: Secrets and rotating tokens in GitHub Actions

**What goes wrong:**
- Tokens obtained at runtime are **not** auto-masked in logs. In a public repo, anyone can then read them. This includes refreshed access tokens and anything printed in an API error dump.
- TikTok refresh returns a **new refresh token** (access token about 24 h, refresh token about 365 d). If the pipeline can't write the new one back, it eventually breaks.
- Workflows triggered by `pull_request` from forks can't see secrets. That's fine, but `pull_request_target` misuse exposes them.

**How to avoid:**
- Call `echo "::add-mask::$TOKEN"` for every runtime token. Never log full API responses from auth endpoints.
- Store rotating refresh tokens in the **state store**, encrypted with a key held in a GitHub secret, not in GitHub Secrets. Writing to GitHub Secrets needs a PAT with admin scope, which is a bigger blast radius.
- Use a private repo, or at minimum keep no tokens in logs and no state with PII in a public repo.
- Keep a single `.env.example` and a startup config validator that fails fast and names any missing secret.

**Phase to address:** P1, extended in P7 and P8.

---

### Pitfall 15: Run length drifts outside the monetizable window

**What goes wrong:**
The script is written for "about 75 s", but TTS speed varies by voice and provider. Videos come out at 58 s, which makes them ineligible for TikTok Creator Rewards, or at 93 s, which FB Reels rejects. Shorts allow up to 3 min, so YouTube hides the problem.

**How to avoid:**
- Measure the **actual audio duration** after TTS. If it falls outside 62–88 s, adjust: regenerate with a length hint, apply ±8% playback rate, or trim the closing line.
- Add tail padding of about 1 s and assert the final MP4 duration with ffprobe before upload.

**Phase to address:** P3 and P4.

---

## Moderate Pitfalls

- **Stock-footage Content ID false claims.** Pixabay and Pexels clips are sometimes re-uploaded by third parties into Content ID, which produces copyright claims that divert revenue. *Prevention:* record the source URL and ID per clip in state for disputes, prefer Pexels, avoid the most-downloaded clips, and keep footage as background with heavy overlay. Read the Pexels API terms (attribution and no-standalone-redistribution rules).
- **AI disclosure flags not set.** Set `status.containsSyntheticMedia` on YouTube (meant for *realistic* altered/synthetic content). An AI voice narrating diagrams arguably doesn't require it, but setting it costs little. Set `is_aigc: true` on TikTok. Meta auto-labels C2PA-marked media as "AI info". *Prevention:* make disclosure a config default ON, documented per platform.
- **Affiliate links in Shorts/Reels/TikTok descriptions aren't clickable.** YouTube made Shorts description links non-clickable in 2023; IG and TikTok captions aren't clickable either. The "affiliate link slot" will earn close to nothing. *Prevention:* use a pinned comment on YouTube, a link-in-bio page, and a related long-form video link. FTC disclosure text ("#ad / affiliate") is required whenever links appear.
- **New-account cadence.** Brand-new accounts posting 2×/day via API from day 1 on 4 platforms look like spam farms. *Prevention:* warm up. Spend about a week of manual profile setup (avatar, bio, a few organic interactions), then start at 1/day and ramp to 2/day after about 2 weeks. Keep it a config value. (LOW: community wisdom, no official threshold.)
- **Identical metadata across platforms and days.** Using the same hashtags block and description template every time is a spam signal. *Prevention:* have the LLM generate per-video tags drawn from the topic, with a small rotating brand set.
- **Topic dedup by exact string.** "Why is the sky blue?" and "What makes the sky blue" both get through. *Prevention:* use embedding or normalized-keyword similarity against the used-topics list, rejecting similarity above about 0.85.
- **LLM output-format breakage.** The model returns prose instead of JSON, or the script exceeds the word budget. *Prevention:* use structured output (tool use / JSON schema), zod validation, and bounded retries with a different topic.
- **Fact-check loop burns budget.** A strict verifier plus "try another topic" can loop for a long time. *Prevention:* cap attempts at 3–5 topics per slot. On exhaustion, alert and skip the slot rather than lowering the threshold.
- **Pinned model IDs get deprecated.** `claude-haiku-4-5-20251001` will be retired eventually. *Prevention:* put the model ID in config, alert on model-not-found errors, and keep a fallback model.

## Minor Pitfalls

- **Cron is UTC.** Posting at 3 a.m. for the target audience hurts early velocity. Pick slots in the audience's evening.
- **Thumbnail calls (`thumbnails.set`).** These need a verified/phone-verified channel and cost 50 units. Shorts mostly ignore custom thumbnails anyway, so skip them.
- **Shorts classification.** Vertical and ≤3 min is enough; `#Shorts` in the title is optional. Make sure the render is truly 1080×1920, with no letterboxing.
- **Telegram/Discord notifier failing silently.** If notification fails the whole job, a publish success shows as a failure. Make notification best-effort and log its errors.
- **YouTube `publishAt` scheduling.** This requires `privacyStatus: private` at upload. Mixing it with public uploads can leave videos private forever if misconfigured.

---

## Technical Debt Patterns

| Shortcut | Immediate Benefit | Long-term Cost | When Acceptable |
|----------|-------------------|----------------|-----------------|
| Reddit `.json` scraping without OAuth | Topics in 10 minutes | Blocked from CI IPs; ToS breach on a monetized project | Never in production; local prototyping only |
| Using Edge-TTS word boundaries for captions | No ASR step | Captions break whenever the provider changes | MVP only, if ASR alignment is planned for P3 |
| Same model as generator and verifier | Simpler, cheaper | Correlated hallucinations pass | Never: a stronger model as verifier costs pennies |
| `actions/cache` as state store | Zero setup | Silent eviction → duplicate topics | Never |
| One fixed visual template | Faster to ship | "Inauthentic content" rejection | First 1–2 weeks while variety is built, never at YPP application |
| Hard-coded TikTok privacy | Fewer API calls | Audit failure | Never |
| 60-day Meta user token | Quick setup | Pipeline dies at day 60 | Never: use a System User or Page token |
| Retrying the whole workflow on any failure | Simple | Duplicate posts | Never: retry per step with reconciliation |

## Integration Gotchas

| Integration | Common Mistake | Correct Approach |
|-------------|----------------|------------------|
| YouTube Data API | Leaving the OAuth app in "Testing" | Publish the consent screen to Production before minting the refresh token |
| YouTube Data API | Not setting `selfDeclaredMadeForKids` | Always send `false` explicitly, and check `madeForKids` afterwards |
| YouTube Data API | Assuming uploads are forced private (or assuming they aren't) | Docs conflict: run a test upload in P5 and file the compliance audit anyway |
| TikTok Content Posting | Posting to a public account before the audit | Unaudited means private account + `SELF_ONLY` + ≤5 users/24 h; wait for the audit |
| TikTok Content Posting | Not persisting the rotated refresh token | Save the new refresh token to the encrypted state on every refresh |
| TikTok Content Posting | `PULL_FROM_URL` without a verified domain | Use chunked `FILE_UPLOAD` |
| Meta IG Reels | Artifact or private URL as `video_url` | Resumable upload, or a short-lived public R2 URL |
| Meta IG Reels | Publishing before the container is `FINISHED` | Poll `status_code` with backoff; `EXPIRED` after 24 h |
| Meta FB Reels | Reusing the IG flow | Separate `video_reels` start/upload/finish flow with a Page token; ≤90 s |
| Reddit | Assuming self-service API keys | Approval required since Nov 2025; default to the LLM topic bank |
| Edge-TTS | No fallback | Provider chain + weekly canary |
| Pexels/Pixabay | Downloading the original 4K file | Request the 1080p/HD variant; pre-trim with ffmpeg |
| Anthropic API | Free-text responses | Tool-use/JSON schema + zod validation |

## Performance Traps

| Trap | Symptoms | Prevention | When It Breaks |
|------|----------|------------|----------------|
| 4K stock decoding in Remotion | Render >20 min, timeouts | ≤1080p sources, pre-transcode, `<OffthreadVideo>` | Any video with 2+ 4K clips |
| Cold `npm ci` + Chrome download every run | 3–5 extra min/run | Cache `~/.npm` and the Remotion browser dir; or prebuild a Docker image in GHCR | Immediately; matters for private-repo minutes |
| Private-repo minutes | Runs blocked late in the month | Measure per-run minutes; ~2×30×20 min = 1,200 min/mo fits 2,000, but retries and CI tests add up | ~25+ min/run average |
| Remotion concurrency too high | Exit 137 OOM | Default concurrency; test on the runner size you use | Larger runners or many overlays |
| Whisper alignment on CPU | +2–5 min/run | `tiny.en`/`base.en` model, or the OpenAI transcription API | Using medium/large models |

## Security Mistakes

| Mistake | Risk | Prevention |
|---------|------|------------|
| Public repo with verbose API logging | Leaked OAuth tokens → channel hijack and spam posts | Private repo; `::add-mask::` for runtime tokens; redact error dumps |
| Broad YouTube scopes (`youtube`, `force-ssl`) | Token compromise can delete or edit the whole channel | `youtube.upload` + `youtube.readonly` only |
| Refresh tokens stored in plaintext in the state branch | Anyone with repo read access gets publishing rights | Encrypt with a key in GitHub Secrets (e.g. libsodium/age) |
| `pull_request_target` workflows with secrets | Fork PRs can exfiltrate secrets | Never use it; publishing workflows only on `schedule` / `workflow_dispatch` |
| Third-party GitHub Actions unpinned | Supply-chain token theft | Pin actions by commit SHA |

## UX Pitfalls (viewer-facing)

| Pitfall | User Impact | Better Approach |
|---------|-------------|-----------------|
| Slow intro / restating the question for 5 s | Swipe-away in the first 2 s kills reach | Hook in ≤1.5 s, with the answer teased in the first line |
| Captions covering the platform UI (bottom 20%, right rail) | Text hidden by buttons and descriptions | Keep captions in the center safe zone (roughly y 25–70%) |
| Robotic TTS cadence | Low retention, "AI slop" perception | Pick the best neural voice, add SSML or punctuation pauses, normalize loudness |
| Stock footage unrelated to the topic | Looks low-effort; inauthentic-content signal | Topic-specific diagrams carry the story; footage only as ambient background |
| Analogy presented as literal truth | Misinforms; angry comments | Script template marks analogies ("it's kind of like…") |

## "Looks Done But Isn't" Checklist

- [ ] **YouTube upload:** consent screen is *In production*, and the refresh token survives day 8.
- [ ] **YouTube upload:** the test video is actually public or unlisted (not locked private), `madeForKids=false`, and the duplicate-check marker is in the description.
- [ ] **TikTok:** the audit is passed *and* the account is public. `creator_info` is called before each post, `is_aigc` is set, and the new refresh token is persisted.
- [ ] **Meta:** the token never expires (System User/Page token). An FB Reel and an IG Reel are each published once, and the 90 s cap is enforced.
- [ ] **Render:** run in CI (not locally) with correct fonts, ≤15 min, final duration between 62 and 88 s per ffprobe.
- [ ] **TTS:** fallback provider was actually exercised by forcing Edge-TTS to fail.
- [ ] **Fact-check:** rejection rate is non-zero on a seeded set of known-false scripts (an adversarial test).
- [ ] **Idempotency:** killing the job mid-upload and re-running produces no duplicate.
- [ ] **Scheduling:** concurrency group set, odd-minute cron, heartbeat alert fires when a run is skipped, `timeout-minutes` set.
- [ ] **State:** two simultaneous `workflow_dispatch` runs don't corrupt state or reuse a topic.
- [ ] **Kill switch:** setting `PUBLISHING_ENABLED=false` stops all posting on the next run.

## Recovery Strategies

| Pitfall | Recovery Cost | Recovery Steps |
|---------|---------------|----------------|
| Factually wrong video published | LOW–MEDIUM | Kill switch on → use stored post IDs to private/delete on all platforms → add the topic to the deny list → add a regression case to the fact-check test set |
| Duplicate post | LOW | Delete the newer copy by stored ID; fix the reconciliation bug |
| YouTube refresh token expired/revoked | LOW | Re-run the local consent script → update the secret; confirm the app is In production |
| Workflow auto-disabled | LOW | Re-enable in the Actions UI; add a heartbeat if missing |
| Edge-TTS broken | LOW | Fallback runs automatically; bump the library version when fixed |
| YPP rejection for inauthentic content | HIGH | Wait out the 30-day reapply period; raise visual variety and per-topic diagrams; consider deleting the weakest templated uploads before reapplying |
| TikTok audit rejected | MEDIUM | Fix the consent-page UX per feedback, re-record the demo, resubmit; YouTube keeps earning meanwhile |
| Reddit access denied/blocked | LOW (if the interface exists) | Switch `TOPIC_SOURCE=llm_bank` |

## Pitfall-to-Phase Mapping

| Pitfall | Prevention Phase | Verification |
|---------|------------------|--------------|
| Reddit access/ToS (1) | P2 | Pipeline runs end-to-end with Reddit disabled |
| YouTube 7-day token (2) | P1 checklist, P5 | Token still valid 8+ days after minting |
| Unaudited TikTok/Meta (3) | P1 (submit early), P7/P8 | Audit approval emails; a test post is public |
| TikTok UX/creator_info (4) | P7 | Audit passed; runtime validation test |
| LLM hallucination (5) | P2, kill switch in P6 | Adversarial fact-check test set rejects known-false scripts |
| Inauthentic/mass-produced (6) | P4, P9 | 10-video manual review before YPP; variant distribution logged |
| Made for Kids (7) | P5 | `videos.list` shows `madeForKids=false` |
| Edge-TTS fragility (8) | P3 | Forced-failure test switches to the fallback |
| Remotion CI (9) | P4 | CI render smoke test; render time tracked per run |
| Duplicate posts (10) | P5 (pattern), P7/P8 | Kill-mid-upload test yields one post |
| Actions cron (11) | P1, P6 | Heartbeat alert test; concurrency test |
| State persistence (12) | P1 | Concurrent-run test; no repeated topics over 30 days |
| Meta mechanics/tokens (13) | P8 | Post published after day 60 without manual action |
| Secrets/rotating tokens (14) | P1, P7, P8 | Log grep for token patterns in CI; token rotation persisted |
| Duration window (15) | P3/P4 | ffprobe assertion in pipeline |

## Sources

- YouTube quota costs (official, HIGH): https://developers.google.com/youtube/v3/determine_quota_cost
- YouTube API revision history (official; Dec 4 2025 upload cost change, June 1 2026 granular quota, July 28 2020 private-lock rule): https://developers.google.com/youtube/v3/revision_history
- YouTube `videos.insert` reference (official; current text says unverified-project uploads are *not* restricted to private; `containsSyntheticMedia`, `selfDeclaredMadeForKids`): https://developers.google.com/youtube/v3/docs/videos/insert, https://developers.google.com/youtube/v3/docs/videos
- Google OAuth "Testing" 7-day refresh token expiry (MEDIUM, multiple secondary): https://discuss.google.dev/t/oauth2-refresh-token-expiration-and-youtube-api-v3/160874, https://nango.dev/docs/api-integrations/youtube/how-to-register-your-own-youtube-api-oauth-app
- TikTok Content Sharing Guidelines, unaudited client restrictions (official, HIGH): https://developers.tiktok.com/doc/content-sharing-guidelines
- TikTok Direct Post API reference (official, HIGH; `is_aigc`, `creator_info` first, 6 req/min, FILE_UPLOAD vs PULL_FROM_URL): https://developers.tiktok.com/doc/content-posting-api-reference-direct-post
- Meta Instagram content publishing (official, HIGH; public URL, status codes, 24 h expiry, 100 posts/24 h, resumable upload): https://developers.facebook.com/docs/instagram-platform/content-publishing
- Reddit Responsible Builder Policy / end of self-service API (MEDIUM): https://www.reddit.com/r/redditdev/comments/1oug31u/introducing_the_responsible_builder_policy_new/
- YouTube inauthentic-content YPP update, July 15 2025 (MEDIUM, multiple press): https://www.plagiarismtoday.com/2025/07/08/youtube-targets-inauthentic-content/, https://gulfnews.com/technology/youtube-updates-monetisation-policies-ai-and-repetitive-content-ban-begins-july-15-1.500192660
- TikTok Creator Rewards eligibility and AI content (LOW–MEDIUM, secondary): https://storrito.com/resources/what-tiktoks-ai-monetization-restrictions-signal-for-creator-income/, https://manychat.com/blog/tiktok-creator-rewards-program/
- Edge-TTS Sec-MS-GEC / 403 breakages (MEDIUM): https://github.com/rany2/edge-tts/issues/458, https://doc.pyvideotrans.com/en/edgetts-error
- Remotion license FAQ (official, HIGH): https://www.remotion.dev/docs/license/faq, https://www.remotion.dev/docs/license/pricing
- GitHub Actions schedule event behavior (official, HIGH): https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows

---
*Pitfalls research for: automated faceless ELI5 short-form video pipeline*
*Researched: 2026-10-29*
