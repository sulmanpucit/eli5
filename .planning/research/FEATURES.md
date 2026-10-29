# Feature Research

**Domain:** Automated faceless short-form video pipeline (ELI5 explainers → YouTube Shorts, TikTok, Instagram Reels, Facebook Reels), monetized via platform payouts + affiliate + later sponsorships
**Researched:** 2026-10-29
**Confidence:** MEDIUM overall (API facts HIGH from official docs; monetization-policy enforcement details MEDIUM; retention heuristics LOW-MEDIUM, industry blogs only)

---

## The One Thing That Shapes Every Feature Decision

The commercial competitors (AutoShorts.ai, Revid, Faceless.video) and open-source tools (MoneyPrinterTurbo, ShortGPT) all ship the same pipeline: topic → LLM script → TTS → stock footage/AI images → word captions → auto-post. **That template is exactly what the platforms are now demonetizing.**

- **YouTube** renamed "repetitious content" to **"inauthentic content"** in the YPP policy (effective July 15, 2025). It targets "mass-produced and repetitious" content. AI use is *not* banned when the video adds original value (narration, editing, educational value). Enforcement is **channel-level**: reports describe a pattern judged across roughly the **last 30 uploads**, and a finding removes monetization from the whole channel. In January 2026, 16 large AI-slop channels (35M subs combined) were terminated. Faceless education channels (Bible stories, exam prep) were reported demonetized as collateral damage. Since March 2026, viewers can rate how much a video feels like "AI slop". (MEDIUM: press coverage, consistent across sources)
- **TikTok Creator Rewards** requires original, high-quality content **over 1 minute**, 10k followers, 100k views in 30 days, a personal (not Business) account, and an eligible country (US, UK, DE, JP, KR, FR, BR). Third-party sources say "fully AI-generated" content with "minimal original input" is excluded, and that the payout formula rewards **search value**. (Account thresholds: MEDIUM. The AI-exclusion claim is **LOW**: one blog, no official citation. It still matters a lot. See Gaps.)
- **Meta (FB/IG)**: accounts that repeatedly post unoriginal content lose monetization (in-stream ads, bonuses) and recommendations. Educational, transformative content counts as original. (MEDIUM)
- **YouTube YPP thresholds double on Feb 1, 2027**: 1,000 subs plus **20M Shorts views in 90 days** (was 10M), or 8,000 watch hours. A new channel started now will almost certainly apply under the 2027 bar. (MEDIUM: multiple outlets, Aug 2026)

**Implication:** the differentiators are not convenience features. They are what keeps the channel monetizable. Original diagram visuals, real explanatory value, structural variety across uploads, and verified accuracy are core work, not polish. A pipeline that produces "stock clip + TTS + karaoke captions" for every video is the anti-pattern YouTube's 30-upload review is built to catch.

---

## Feature Landscape

### Table Stakes (Must Have or the Pipeline Fails / Gets Demonetized)

#### A. Content Selection

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Pluggable topic source (Reddit ELI5 titles first, then LLM-generated or curated lists) | Reddit Data API terms restrict commercial use, so the source must be swappable from day one | LOW | Interface `TopicSource.fetch(): Candidate[]`. Store only the question text and source ID, never answers. Keep an LLM-generated evergreen backlog as a fallback when Reddit fails or is cut off. |
| Exact + semantic dedupe against used topics | Repeating the same topic is both a "repetitious content" signal and boring | MEDIUM | Normalize titles (lowercase, strip "ELI5:", punctuation). Then check semantic similarity: cheap embeddings, or an LLM "is this the same question as any of these N?" call. "Why is the sky blue" and "what makes the sky look blue" must collide. Persist every *attempted* topic, including rejected ones, so it is not retried forever. |
| Safety/sensitivity filter | Medical, legal, financial, political, tragedy and NSFW topics create advertiser-unfriendly content, misinformation risk, and YMYL accuracy liability | LOW | Two layers: a keyword denylist (cheap, deterministic), then LLM classification. Fail closed. |
| Topic scoring and selection | Not all ELI5 questions make good 75s visual explainers | LOW-MEDIUM | Score on: evergreen (not news), visualizable (a process, scale or comparison), answerable in ~200 words, broad curiosity. Reddit upvotes are only one input. |

#### B. Scripting

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Structured script output (JSON) with beats: hook → setup → explanation → analogy → payoff/loop | Rendering, captions and scene visuals all need structure, not prose | MEDIUM | Each beat should carry `narration`, `on_screen_text`, `visual_intent` (diagram type plus params, or b-roll keywords). Validate with a zod schema and retry on parse failure. |
| Hook in the first ~1-2 seconds | 3-second hold drives distribution. YouTube's "Viewed vs. Swiped Away" is the hook-health metric, and around 70% viewed is cited as strong | LOW (prompting) | For ELI5 the best hook is the question itself plus a curiosity gap, e.g. "Why don't birds get shocked on power lines? It's not what you think." The question must appear on screen in frame 1. Ban slow openers like "Have you ever wondered…" and "In this video…". |
| Duration targeting with a hard gate (61-90s, target ~70-80s) | TikTok Creator Rewards pays only for videos over 1 minute. Too long hurts retention | LOW | Target word count from measured TTS speed (Edge-TTS is roughly 150-170 wpm, so about 180-220 words). **Measure the real audio duration after TTS.** If it is under 62s or over 90s, regenerate or adjust rate. Check again with ffprobe after render. A 59.8s video silently loses TikTok eligibility. |
| Automated fact-check / quality gate (second LLM pass) | Fully automated with no human review means wrong facts get published under your brand. Misinformation also kills trust and monetization | MEDIUM | Separate prompt or model as an adversarial reviewer. Score accuracy, oversimplification-into-falsehood, safety, and "does this actually explain it". Discard below threshold and try the next topic. Log scores. ELI5 analogies can drift into falsehood ("electrons flow like water" is fine; "atoms are tiny solar systems" needs a caveat). |
| Originality guard | Platforms penalize content copied from sources | LOW | The script prompt never includes Reddit answers. Optionally run an n-gram overlap check against the top Reddit answer if you fetch it for fact grounding (better: don't fetch it). |

#### C. Voice

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Pluggable TTS (Edge-TTS default, OpenAI/ElevenLabs via config) | Cost now, quality later | LOW-MEDIUM | Interface returns `{audioPath, words: [{text, startMs, endMs}]}`. Edge-TTS emits WordBoundary events. For providers without word timings, use forced alignment (whisper-style). |
| Word-level timestamps | Animated captions and scene sync depend on them | MEDIUM | This is the critical data contract between TTS and render. Without it captions drift. |
| Loudness normalization (about -14 LUFS integrated) and music ducking | Inconsistent audio levels read as low quality, and platforms normalize anyway | LOW | ffmpeg `loudnorm`. Background music at -20 to -25 dB under voice, or none. |
| Pronunciation fixes | TTS mangles acronyms, units and numbers ("H2O", "km/h", "10^9") | LOW | A text-normalization pass before TTS (a "spoken form" separate from the "display form" in captions), or SSML where supported. |

#### D. Captions

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Word-by-word animated captions (karaoke highlight, 1-4 words per page) | The universal format. Many viewers watch muted. On-screen text is associated with watch-time lift | MEDIUM | Remotion has caption utilities (`@remotion/captions` `createTikTokStyleCaptions`). Large bold sans font, thick stroke or shadow, active-word color highlight. |
| Platform UI safe zones | TikTok, Reels and Shorts overlay buttons on the right and captions/handle at the bottom. Text under them is unreadable | LOW | Keep captions in roughly the vertical 25-70% band and away from the right ~15%. One safe-zone constant shared by all compositions. |
| Display text ≠ spoken text handling | Numbers, symbols and emphasis should look right on screen | LOW | Comes from the same spoken/display split as pronunciation fixes. |

#### E. Visuals

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| 1080×1920, 30fps, H.264/AAC MP4 master | Accepted by all four platforms | LOW | One clean master with **no watermarks**. Instagram deprioritizes videos with other platforms' watermarks. |
| Scene changes every ~2-4s | Static visuals leak retention. Pattern interrupts reset attention | MEDIUM | Driven by script beats and word timings: a new visual per beat or sub-beat, plus subtle zoom/pan on stock clips. |
| Stock b-roll retrieval (Pexels/Pixabay) by beat keywords | Free, licensed, fast | MEDIUM | Cache downloads. Avoid reusing the same clip across recent videos (track clip IDs, since reuse is a repetition signal). Fallback chain: Pexels → Pixabay → generated gradient/diagram scene. Store attribution data even when not required. |
| Motion-graphic diagram scenes (see Differentiators) | Without them the video is stock-slideshow slop | HIGH | Listed as table stakes for *monetization survival* and expanded under Differentiators. At minimum v1 needs 3-5 parametrized diagram templates. |
| Progress bar / persistent title chip | Common retention device. The question stays visible as context | LOW | Optional but cheap. Vary its style across templates. |

#### F. Metadata

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Per-platform title/caption/description/hashtags | Each platform has different limits and conventions | LOW-MEDIUM | YouTube title ≤100 chars, description ≤5000. TikTok caption ≤2200 UTF-16 runes (API `title` field) with hashtags inline. IG/FB caption ≤2200. 3-5 relevant hashtags, no stuffing (Instagram reportedly capped hashtags at 5 in late 2025, LOW confidence, verify). The title should be the question in searchable natural language. |
| Search-optimized wording (spoken + on-screen + caption keywords) | TikTok reportedly weights "search value" in Creator Rewards, and TikTok/YouTube index speech and on-screen text | LOW | Ensure the exact searchable question phrasing appears in the first spoken sentence, the on-screen hook text, and the caption. |
| AI-content disclosure flags per platform | Required by platform rules for realistic synthetic content. Undisclosed AI media is penalized at the channel level | LOW | APIs confirmed: **YouTube** `status.containsSyntheticMedia` on `videos.insert` (since Oct 30, 2024). **TikTok** `post_info.is_aigc` adds a "Creator labeled as AI-generated" tag. **Instagram** `is_ai_generated` on media container creation (added June 22, 2026). Facebook Reels: not verified, needs phase research. Make the flags config-driven per platform and log what was sent. See the disclosure policy note below. |
| Affiliate link slot (link-hub based, not per-video URLs) | Monetization requirement | LOW | **YouTube Shorts description and comment links are not clickable** (since Aug 2023). TikTok/IG captions aren't clickable either. Use a "link in bio/profile" hub. Description text points to it ("Resources → link in profile"). Include the platform-required affiliate/#ad disclosure text when a link is present. |

#### G. Publishing, Scheduling, Reliability

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| YouTube upload via Data API v3 (resumable) | Core Value: "upload to YouTube must work" | MEDIUM | Resumable upload protocol. Unaudited API projects (created after July 28, 2020) have uploads **forced to private** until the compliance audit passes, so the pipeline must work in "private mode" during setup. Set `selfDeclaredMadeForKids=false` explicitly, plus category (27 Education) and `containsSyntheticMedia`. |
| TikTok Content Posting API (Direct Post) | Payout platform | MEDIUM-HIGH | Must query `creator_info` before posting and respect allowed `privacy_level` values. Unaudited clients are forced to `SELF_ONLY`. Rate limit 6 req/min per token. Supports `video_cover_timestamp_ms`, `disable_duet/stitch/comment`, `brand_content_toggle`, `is_aigc`. Access tokens expire about every 24h, so refresh-token rotation must persist the **new** refresh token. |
| Instagram Reels + Facebook Reels via Graph API | Meta audience and bonuses | MEDIUM-HIGH | IG needs a publicly reachable `video_url` (temporary hosting, e.g. a GitHub Release asset or object storage), a container → poll status → publish flow, and a Business/Creator account linked to a Page. FB Reels uses a separate upload-session flow. Both need app review. |
| Per-platform publish state machine + idempotency | Partial failure is the norm across 4 platforms. Re-posting duplicates is a spam signal | MEDIUM | State per (video, platform): `pending → uploading → processing → published / failed(n)`. Store the remote post ID as soon as you get it. Never re-run `insert` once a remote ID exists; poll or resume instead. The idempotency key is the video ID. |
| Retries with exponential backoff and error classification | Transient 5xx, quota and processing delays | MEDIUM | Classify errors as retryable (5xx, timeouts, rate limits), auth (refresh token, then alert), or permanent (policy rejection, so alert and stop). Cap attempts. Retry failed platforms on the next scheduled run. |
| Scheduled unattended runs (GitHub Actions cron, 2/day) | Core requirement | LOW-MEDIUM | Cron plus a concurrency group (no overlapping runs) plus a timeout. Add **±15-45 min random jitter** to posting times so uploads aren't robotic. Note that GitHub cron itself is often delayed under load. |
| Durable state between runs | Ephemeral runners | LOW-MEDIUM | Used topics, post history, per-platform IDs, rotated tokens. Options include a committed JSON/SQLite file in a state branch or a free-tier hosted DB. Must be safe under concurrent runs. |
| Notifications (Telegram/Discord) on publish and failure | The only visibility in v1 (no dashboard) | LOW | Per video: links per platform, fact-check score, duration, cost. Per failure: stage, platform, error class, retry plan. |
| **Dead-man's switch / "nothing published" alert** | Silent failure is the biggest risk of an unattended pipeline (cron disabled after 60 days of repo inactivity, expired tokens, quota) | LOW | Alert if no successful YouTube publish in about 24h. A cheap external check (a second workflow or a free uptime ping) catches "the workflow never ran". GitHub disables scheduled workflows in repos with no activity for 60 days, and the pipeline's own state commits may or may not count. Verify in the stack/pitfalls research. |
| Global pause / kill switch and per-platform enable flags | You need to stop posting instantly if a policy strike lands | LOW | Config/env flag checked at the start of every run, plus per-platform toggles (TikTok/Meta come online later). |
| Dry-run / preview mode | Testing without publishing. Also needed during the audit periods | LOW | Render and send the MP4 to Telegram/Discord, but skip uploads. |

#### H. Analytics (minimal in v1)

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Record feature metadata per video at generation time | v2 analytics-driven optimization is impossible without knowing what each video *was* | LOW | Store topic category, hook pattern, template ID, voice, duration, word count, fact-check score, b-roll vs. diagram ratio, posting time. Costs nothing now and enables v2. |
| Basic metrics pull (views, avg view duration, viewed-vs-swiped) | Know whether anything works | MEDIUM | YouTube Analytics API (extra OAuth scope, so request it at setup to avoid re-consent later). TikTok/Meta insights later. A daily digest notification can be v1.x. |

### Differentiators (Competitive Advantage and Monetization Durability)

| Feature | Value Proposition | Complexity | Notes |
|---------|-------------------|------------|-------|
| **LLM-to-diagram scene DSL (parametrized Remotion motion graphics)** | The single biggest originality signal. Turns "stock slideshow" into "animated explainer". This is what Kurzgesagt-lite ELI5 viewers stay for, and what separates the channel from the AutoShorts-style slop the 30-upload review targets | HIGH | The LLM emits per-beat `visual: {type: "process_steps" \| "comparison" \| "scale_zoom" \| "cause_effect" \| "labeled_object" \| "timeline" \| "counter" \| "map_pin", params}`. Each type is a hand-built React component. Start with 4-5 types and add more over time. Validate params, falling back to b-roll if invalid. Use icons from an open icon set (Lucide, OpenMoji), not AI images. |
| **Structural variation engine** | Prevents "near-identical templated uploads" across the last-30 window while keeping a recognizable brand | MEDIUM | Rotate among several layout templates, color palettes, caption styles, hook archetypes (question / myth-bust / surprising-number / "imagine you're…"), and ending styles. Track the last N choices and avoid repeats. Brand constants stay fixed (logo chip, voice, font family). |
| **Hook archetype library + automated hook scoring** | Hook is the #1 driver of distribution | LOW-MEDIUM | Generate 3-5 hook candidates, have the LLM score them on curiosity, clarity, ≤12 words and honesty (no false clickbait), then pick the best. Later (v2), learn from viewed-vs-swiped data. |
| **Loop-friendly ending** | Rewatches raise average-view-percentage on Shorts/TikTok | LOW | The last line callbacks to the opening question, so the cut back to frame 1 feels seamless. No "like and subscribe" outro (retention killer). |
| **Verified sources in the description** | Trust signal and an "educational value" argument for originality reviews. Differentiates from hallucination-prone slop | MEDIUM | Only include URLs that are *verified to exist* (e.g. Wikipedia REST API lookup of the topic plus an HTTP 200 check). Never let the LLM free-type citations. |
| **Pre-publish automated QA gate** | Catches broken renders before they go public (black frames, silent audio, missing captions, wrong duration) | MEDIUM | ffprobe duration in [61,90]s, audio present and loudness in range, no long black or frozen segments (ffmpeg `blackdetect` / `freezedetect`), file size and codec OK. Fail, then re-render or skip. |
| **Topic demand signal (search value)** | TikTok reportedly pays more for search-valuable content, and evergreen search keeps Shorts alive longer | MEDIUM | YouTube/Google autocomplete suggestions as a free demand proxy, and an "is this a question people type?" check. Combine with the Reddit score. |
| **Series/format branding** (e.g. "Explained in 60 Seconds #142") | Encourages binge/follow and gives humans a reason to return. Series feel intentional, not mass-produced | LOW | Numbering and a consistent intro chip. Feeds the link-hub mapping ("resources for #142"). |
| **Auto-updated link hub page** (static site, e.g. GitHub Pages) | Turns non-clickable Shorts/TikTok links into a usable affiliate funnel. Each video number maps to resources, affiliate items and sources | LOW-MEDIUM | Generated from the state file on each publish. One URL in every bio. Also a sponsorship media kit later. |
| **Instagram Trial Reels via API** | Test content on non-followers without hurting the main grid/follower feed | LOW | `trial_params` on media container creation (API added Dec 3, 2025). Useful once IG approval lands. |
| **Per-video cost tracking** | Keeps the ~$0 budget honest. Shows when paid TTS is worth it | LOW | Sum token usage and TTS characters, then report in the notification. |
| **Premium-voice upgrade path tied to the monetization milestone** | Free Edge-TTS voices are recognizable as "that TikTok AI voice", which adds to the slop perception | LOW (already pluggable) | Config switch only. Recommend switching before applying to YPP / Creator Rewards. |
| **Pinned first comment (YouTube) with a prompt question** | Comments drive engagement. "Which ELI5 should I do next?" also generates topic ideas | LOW | `commentThreads.insert` (quota cost applies). Optional v1.x. |

### Anti-Features (Deliberately Do NOT Build)

| Feature | Why Requested | Why Problematic | Alternative |
|---------|---------------|-----------------|-------------|
| Reading Reddit answers/stories aloud ("Reddit story" format) | The most popular faceless format, and AutoShorts imports Reddit natively | Rights/ToS issues with Reddit and the author. The textbook "reused content". Explicitly out of scope | Use the question as a seed only and write the script fresh |
| One identical template for every video | Simplest to build | Exactly the "mass-produced / repetitious" pattern judged across the last ~30 uploads. Channel-wide demonetization | Variation engine plus diagram DSL |
| Scaling volume (5-20 videos/day, multiple channel farms) | "More shots on goal" | Spam signals on new accounts. More output to fact-check. Quality drops. Platforms enforce at channel level | Stay at 2/day. Raise to 3 only with data showing per-video quality holds |
| AI-generated video clips / photoreal AI imagery in v1 | Looks fancier than stock | Costs money. Raises "fully AI-generated" exposure on TikTok and the realistic-synthetic disclosure burden on YouTube. Viewers rate it as slop | Stock footage plus hand-built vector diagrams (clearly illustrative, not realistic) |
| Clickbait/false hooks ("Scientists are TERRIFIED…") | Short-term CTR | Retention drops when the payoff doesn't match. Misleading-metadata policy risk. Bad for an accuracy-branded channel | Curiosity-gap hooks that the video actually pays off, enforced by the hook scorer |
| Per-video affiliate URLs in Shorts/TikTok captions | "Monetize every video" | Non-clickable on Shorts/TikTok/IG captions. Looks spammy. Affiliate disclosure clutter | Link hub in profile, mentioned in the description |
| Auto-engagement bots (auto-like, auto-reply, follow/unfollow, view buying) | Growth hacking | Fake-engagement policy violations on all platforms. Fraudulent views are excluded from Creator Rewards anyway. Ban risk | Organic only. Pinned comment question at most |
| Trending sounds / copyrighted music | Algorithm boost on TikTok/Reels | Not available through the posting APIs. Copyright claims make Shorts ad revenue ineligible for that video | Royalty-free tracks with a clear license (store the license per track), or voice-only |
| Breaking-news / trending-current-events topics | Timely spikes | Accuracy risk with no human review. Sensitive-topic overlap. Fact-check LLM knowledge cutoff | Evergreen ELI5 questions only |
| Celebrity/real-person voice clones | Engagement | Impersonation policy. Requires realistic-synthetic disclosure. Legal risk | Stock TTS voices or your own cloned voice (later) |
| Downloading your TikTok (watermarked) to repost on Reels/Shorts | Easy cross-posting | Watermarked reposts are deprioritized by Instagram and count as unoriginal on Meta | Upload the clean master to each platform directly |
| Admin dashboard / web UI in v1 | Visibility | Already out of scope. Notifications plus the state file are enough | Telegram/Discord plus the link hub |
| Hashtag stuffing (#fyp #viral ×30) | Folk wisdom | No benefit, looks spammy, and Instagram reportedly caps hashtags | 3-5 topical hashtags |
| Auto-deleting underperforming videos | "Clean channel" | Pointless churn. Mass deletion can look irregular. Loses long-tail search views | Keep everything. Learn from the data in v2 |

---

## AI-Content Disclosure Policy (Decision Needed)

APIs exist on YouTube, TikTok and Instagram (see Table Stakes F). What to *set* is a policy decision, not a technical one:

- **YouTube** requires disclosure for *realistic* altered/synthetic content: making real people say or do things, altering real events, or generating realistic scenes. A stock TTS voice narrating facts over stock footage and vector diagrams is generally **not** in scope. Recommended default: `containsSyntheticMedia=false`, flipped to true if photoreal AI imagery or cloned voices are ever introduced. (MEDIUM)
- **TikTok** asks creators to label AI-generated content that is realistic. `is_aigc` is optional. Unresolved risk: if TikTok Creator Rewards really excludes "fully AI-generated" content, a self-applied AI label could affect eligibility. Leaving it off when it is required risks penalties. **Flag for validation against TikTok's official CRP terms before enabling TikTok monetization.** (LOW)
- **Instagram/Facebook** apply an "AI info" label. Meta also auto-detects AI content through C2PA/IPTC metadata. Remotion output won't carry C2PA by default, but stock clips might. (LOW-MEDIUM)

Build all flags config-driven, log exactly what was sent per post, and re-evaluate when premium/AI voices or AI visuals are added.

---

## What Makes ELI5 Shorts Perform (Synthesized Guidance for Prompts/Templates)

1. **Frame 1 = the question on screen and spoken immediately.** No logo sting or intro.
2. **Second sentence = promise or curiosity gap** ("…and the answer involves your microwave").
3. **One core idea, one analogy.** ELI5 fails when it lists 4 facts. Pick the mechanism and make it concrete.
4. **Visual demonstration of the mechanism** (diagram scene) at the explanation beat. This is where retention is usually lost with pure b-roll.
5. **Pattern interrupt every ~2-4s** (scene change, zoom, text pop, diagram step).
6. **"Wait, there's more" beat around 60-70%** (a surprising extra fact) to carry past the 1-minute mark that TikTok requires.
7. **Loop ending** that answers the question in one line echoing the opening.
8. **No outro CTA.** Put the subscribe ask on screen as a small chip mid-video, if anywhere.
9. **Accurate over cute.** Comments correcting errors hurt brand and trust, and the fact-check gate is what protects the "educational value" originality argument.

(Confidence LOW-MEDIUM: consistent across creator-tool blogs like vidIQ and OpusClip, not platform-official.)

---

## Feature Dependencies

```
Topic source (pluggable)
    └──> Dedupe + safety filter + scoring
             └──> Structured script (JSON beats, spoken/display text, visual_intent)
                      ├──> Fact-check / quality gate ──(fail)──> next topic
                      ├──> TTS w/ word timestamps ──> duration gate (61-90s)
                      │        └──> Animated captions (safe zones)
                      ├──> Visual resolver
                      │        ├──> Stock b-roll fetch + clip-reuse tracking
                      │        └──> Diagram scene DSL components
                      └──> Per-platform metadata (+ disclosure flags, link-hub text)
                                   │
Captions + visuals + audio ──> Remotion render ──> Pre-publish QA gate
                                                        └──> Publish state machine
                                                               ├──> YouTube (first)
                                                               ├──> TikTok (after audit)
                                                               └──> IG/FB Reels (after app review; needs public video_url hosting)
                                                                        └──> Notifications + dead-man's switch
Durable state store ──required by──> dedupe, idempotent publish, token rotation, analytics, link hub
Feature metadata logging ──enables──> v2 analytics optimization, hook learning
Variation engine ──enhances──> script (hook archetypes), render (templates/palettes)
Series numbering ──enables──> link hub mapping ──enables──> affiliate monetization
```

### Dependency Notes

- **Durable state is foundational.** Dedupe, idempotent multi-platform posting, OAuth refresh-token rotation (TikTok rotates refresh tokens) and analytics all need it. Build it in phase 1.
- **The script schema is the central contract.** Captions need display text, TTS needs spoken text, the visual resolver needs `visual_intent`, and metadata needs the question and keywords. Changing it later ripples everywhere, so design it with diagram DSL slots from the start even if v1 only implements a few diagram types.
- **TTS word timestamps → captions → render.** A provider without timings needs forced alignment. That dependency must be inside the TTS abstraction.
- **The duration gate sits between TTS and render.** It is cheaper to regenerate the script than to discover a 58s render.
- **IG/FB Reels requires public video hosting.** That is an extra infrastructure dependency YouTube and TikTok (file upload) don't have.
- **Variation engine vs. brand consistency.** Vary structure and visuals, keep voice, font family and series chip constant. Varying the voice per video would hurt brand recognition without helping originality.
- **The AI-disclosure flag conflicts with TikTok CRP eligibility (possibly).** Resolve via official terms before TikTok goes public.

---

## MVP Definition

### Launch With (v1): "one accurate, original video to YouTube every day, reliably"

- [ ] Pluggable topic source (Reddit titles + LLM evergreen fallback), exact + semantic dedupe, safety filter
- [ ] Structured JSON script with hook archetypes, spoken/display split, visual_intent per beat
- [ ] Fact-check gate with threshold and topic retry
- [ ] Edge-TTS with word timestamps, loudness normalization, duration gate (62-90s)
- [ ] Word-level animated captions in safe zones
- [ ] Remotion render: b-roll + **at least 3-4 diagram scene types** + 2-3 layout variants
- [ ] Pre-publish QA gate (duration, audio, black frames)
- [ ] YouTube upload (resumable, private-mode capable during audit), metadata, disclosure flag
- [ ] Per-platform publish state machine with idempotency + retries
- [ ] Durable state store
- [ ] Telegram/Discord notifications + dead-man's switch + kill switch + dry-run mode
- [ ] Feature-metadata logging per video
- [ ] Cron with jitter and concurrency guard

### Add After Validation (v1.x)

- [ ] TikTok Direct Post: when the audit is approved (build and test in SELF_ONLY earlier)
- [ ] IG + FB Reels: when Meta app review passes. Needs video hosting. Trial Reels optional
- [ ] Link hub page + series numbering: when the first affiliate program is approved
- [ ] Verified sources in description: once the base pipeline is stable
- [ ] More diagram types and the full variation engine: continuously, prioritized by which videos retain
- [ ] YouTube Analytics daily digest: after about 2 weeks of uploads
- [ ] Premium TTS switch: before applying to YPP / Creator Rewards
- [ ] Pinned comment with topic-request question

### Future Consideration (v2+)

- [ ] Analytics-driven topic/hook optimization: needs a baseline of roughly 60+ videos
- [ ] Topic demand scoring via autocomplete/trends
- [ ] Sponsorship media kit from the link hub stats
- [ ] Additional platforms (X, Pinterest, Snapchat)
- [ ] Localization (other-language channels reusing the same script and diagram data): high leverage, but it doubles the inauthentic-content surface

---

## Feature Prioritization Matrix

| Feature | User Value | Implementation Cost | Priority |
|---------|------------|---------------------|----------|
| Durable state + idempotent publish state machine | HIGH | MEDIUM | P1 |
| Structured script + fact-check gate | HIGH | MEDIUM | P1 |
| TTS w/ word timings + duration gate | HIGH | MEDIUM | P1 |
| Animated captions (safe zones) | HIGH | MEDIUM | P1 |
| YouTube upload | HIGH | MEDIUM | P1 |
| Diagram scene DSL (initial 3-4 types) | HIGH (monetization survival) | HIGH | P1 |
| Dedupe (exact + semantic) + safety filter | HIGH | MEDIUM | P1 |
| Notifications + dead-man's switch + kill switch | HIGH | LOW | P1 |
| Pre-publish QA gate | MEDIUM | MEDIUM | P1 |
| AI-disclosure flags (config) | MEDIUM | LOW | P1 |
| Feature-metadata logging | MEDIUM | LOW | P1 |
| Variation engine (full) | HIGH | MEDIUM | P2 (basic rotation in P1) |
| TikTok posting | HIGH | MEDIUM-HIGH | P2 (external audit gate) |
| IG/FB Reels posting | MEDIUM | MEDIUM-HIGH | P2 (external review gate) |
| Link hub + series numbering | MEDIUM | LOW-MEDIUM | P2 |
| Verified sources | MEDIUM | MEDIUM | P2 |
| Analytics digest | MEDIUM | MEDIUM | P2 |
| Hook candidate scoring | MEDIUM | LOW | P2 |
| Topic demand scoring | MEDIUM | MEDIUM | P3 |
| Analytics-driven optimization | HIGH (later) | HIGH | P3 |

**Priority key:**
- P1: Must have for launch
- P2: Should have, add when possible
- P3: Nice to have, future consideration

---

## Competitor Feature Analysis

| Feature | AutoShorts.ai | Revid.ai | Faceless.video | Open source (MoneyPrinterTurbo / ShortGPT) | Our Approach |
|---------|---------------|----------|----------------|--------------------------------------------|--------------|
| Topic source | Prompts/series, native Reddit import | Prompts, trend hooks | Prompts/series | User keyword | Reddit ELI5 *questions only*, swappable, plus dedupe/safety/scoring |
| Script | LLM, no verification | LLM + hook library | LLM | LLM | LLM + **adversarial fact-check gate** + hook scoring |
| Visuals | Static AI-image slideshows | AI video model scenes | AI images/stock | Stock (Pexels) | Stock + **hand-built parametrized diagram motion graphics** |
| Voice | TTS, no cloning | 70+ languages, voice cloning | TTS | Edge-TTS etc. | Pluggable, Edge-TTS → premium |
| Captions | Animated | Animated | Animated | Basic SRT burn-in | Word-level animated, safe-zone aware, style variants |
| Platforms | YouTube + TikTok | + Instagram | YT, TikTok, IG | None/YouTube (varies) | YT → TikTok → IG + FB |
| Scheduling | Strong scheduling UI | Auto-mode | Autopilot | Manual | Cron + jitter, unattended |
| Reliability/idempotency | Opaque (SaaS) | Opaque | Opaque | None | Explicit state machine, retries, dead-man alert |
| AI disclosure | Reportedly rarely set by third-party uploaders | Unknown | Unknown | No | Config-driven per platform, logged |
| Monetization durability | Template output = high inauthentic-content risk | Medium | High risk | High risk | Core design goal: variation + diagrams + accuracy |
| Cost | $19+/mo | $24+/mo | $20+/mo | Free | ~$0 + $0.02-0.05/video |

(Competitor details MEDIUM confidence, from comparison sites dated 2026.)

---

## Gaps / Open Questions

- **TikTok Creator Rewards stance on AI voiceover + AI script**: "fully AI-generated excluded" comes from one non-official source. Must be checked against TikTok's official CRP terms and Community Guidelines AIGC section before counting on TikTok payouts. This could change the TTS default (premium/own voice) for TikTok.
- **Facebook Reels API AI-label field**: not verified.
- **Instagram hashtag cap (5)**: unverified, LOW.
- **YouTube's exact inauthentic-content signals**: not public. The "last 30 uploads" figure comes from press, not YouTube docs.
- **Whether a self-applied AI label reduces distribution**: no reliable data found.
- **YPP 2027 thresholds (20M Shorts views / 90 days)** make YouTube ad-share a long road for a new channel. Affiliate/link-hub and TikTok/Meta payouts may matter more early, which should inform roadmap priority after YouTube ships.

## Sources

- YouTube inauthentic content update: https://www.socialmediatoday.com/news/youtube-clarifies-monetization-update-inauthentic-repeated-content/752892/ , https://searchenginejournal.com/youtube-targets-mass-produced-content-in-monetization-update/550337/ , https://www.plagiarismtoday.com/2025/07/08/youtube-targets-inauthentic-content/
- YouTube 2026 enforcement / faceless collateral: https://thenextweb.com/news/youtube-ai-slop-crackdown-faceless-creators-collateral-damage , https://www.tubefilter.com/?p=190555
- YPP 2027 thresholds: https://hypebeast.com/2026/8/youtube-partner-program-doubles-watch-hours-for-2027 , https://www.shacknews.com/article/150324/youtube-partner-program-minimum-qualified-public-watch-hours-shorts-views
- YouTube `containsSyntheticMedia`: https://developers.google.com/youtube/v3/revision_history
- YouTube Shorts non-clickable links: https://techcrunch.com/2023/08/10/youtube-is-disabling-links-on-shorts-to-cut-down-on-spam
- YouTube unaudited uploads forced private: https://www.ayrshare.com/solutions/google-api-error-403-unverified-app-how-to-fix-the-audit-pipeline/
- TikTok Direct Post API (post_info, is_aigc, unaudited SELF_ONLY, 6 req/min): https://developers.tiktok.com/doc/content-posting-api-reference-direct-post
- TikTok Creator Rewards eligibility: https://metricool.com/tiktok-creator-fund/ , https://manychat.com/blog/tiktok-creator-rewards-program/
- TikTok AI monetization restriction (LOW): https://storrito.com/resources/what-tiktoks-ai-monetization-restrictions-signal-for-creator-income/
- Instagram changelog (is_ai_generated Jun 22 2026; Trial Reels Dec 3 2025): https://developers.facebook.com/docs/instagram-platform/changelog
- Meta unoriginal content: https://www.medianama.com/2025/07/223-meta-cracks-down-on-unoriginal-facebook-content/ , https://routenote.com/blog/meta-cracks-down-on-unoriginal-content/
- Retention/hooks: https://www.vidiq.com/blog/post/viral-video-hooks-youtube-shorts , https://www.opus.pro/blog/youtube-shorts-hook-formulas
- Competitors: https://www.revid.ai/vs/autoshorts-ai , https://faceless.so/compare/autoshorts-vs-revid

---
*Feature research for: automated faceless ELI5 short-form video pipeline*
*Researched: 2026-10-29*
