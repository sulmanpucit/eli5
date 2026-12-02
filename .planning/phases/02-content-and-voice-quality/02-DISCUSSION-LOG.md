# Phase 2: Content and Voice Quality - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-02
**Phase:** 02-content-and-voice-quality
**Areas discussed:** Voice backup & rotation, Script style & variety, Topics & safety filter, Music library & titles

---

## Voice backup & rotation

| Option | Description | Selected |
|--------|-------------|----------|
| Chris only | One consistent voice as channel identity | ✓ |
| Chris mostly, others sometimes | Occasional second voice | |
| Rotate a small pool | 2-3 voices evenly | |

| Option | Description | Selected |
|--------|-------------|----------|
| Retry later, then skip | Retry, then skip slot and alert | ✓ |
| ElevenLabs direct, then skip | Second route via own ElevenLabs plan | |
| Fall back to free Edge voice | Never miss a day, different voice | |

| Option | Description | Selected |
|--------|-------------|----------|
| Cap at $10/month | Stop and alert above $10 | |
| Cap at $25/month | More headroom | |
| No cap, just log cost | Record cost only | ✓ |

| Option | Description | Selected |
|--------|-------------|----------|
| Keep Chris as is | Default v4 settings | |
| Slightly slower | Calmer, shorter scripts | |
| Slightly faster | More energetic | ✓ |

**Notes:** fal v4 has no speed parameter; owner to approve a sped-up sample.

---

## Script style & variety

| Option | Description | Selected |
|--------|-------------|----------|
| Use the research recipe | Prototype narration style, code-linted | ✓ |
| Recipe + short CTA | Adds "follow for more" | |
| Change it | Owner edits | |

| Option | Description | Selected |
|--------|-------------|----------|
| Code picks, no repeats | Hook/structure/analogy picked in code, no repeat in last 5 | ✓ |
| AI chooses freely | Writer picks | |
| Fixed format | Same format every time | |

| Option | Description | Selected |
|--------|-------------|----------|
| ~70-78s | Margin over 60s, tight | ✓ |
| ~63-70s | Shortest | |
| ~78-86s | Most detail | |

| Option | Description | Selected |
|--------|-------------|----------|
| Labels only | Diagram labels, no big summary text | ✓ |
| Labels + big summary text | Both | |
| Captions only | No labels | |

---

## Topics & safety filter

| Option | Description | Selected |
|--------|-------------|----------|
| AI tops up the bank | Auto-generated batches | |
| AI suggests, I approve | Review list | |
| Seeds only, I add more | Owner edits seed file | ✓ |

| Option | Description | Selected |
|--------|-------------|----------|
| Rotate categories | science -> tech -> everyday -> history | ✓ |
| File order | Current behaviour | |
| Random unused | Random | |

| Option | Description | Selected |
|--------|-------------|----------|
| Auto-skip + tell me | Mark duplicate, list in log/alert | ✓ |
| Block at add time | Check command refuses file | |
| Exact matches only | Similar allowed | |

| Option | Description | Selected |
|--------|-------------|----------|
| Allow curiosity, block advice | Body curiosity OK, health advice rejected | ✓ |
| Strict: no body/health | Reject all body topics | |
| Loose | Only clearly unsafe | |

| Option | Description | Selected |
|--------|-------------|----------|
| Warn at 20 left | ~3 weeks notice | ✓ |
| Warn at 10 left | ~10 days | |

---

## Music library & titles

**Music count question (8 / 4 / 15 generated tracks):** owner answered in free text: "see if we can use music from either youtube library and something which is free to use."
Follow-up options presented with licensing trade-offs:

| Option | Description | Selected |
|--------|-------------|----------|
| YouTube Audio Library now | Free, no YouTube claims, manual download, YouTube-only license | ✓ |
| Pixabay Music | Free all platforms, some Content ID claims | |
| Generated via fal.ai | ~$10 once, all platforms | |
| Mix: YouTube library + Pixabay | Both free sources | |

| Option | Description | Selected |
|--------|-------------|----------|
| The question itself | Matches hook, search-friendly | ✓ |
| Curiosity hook | More clickable | |
| Code alternates both | Mixed | |

| Option | Description | Selected |
|--------|-------------|----------|
| Short + 3-5 hashtags | Summary, credit, AI-voice line, hashtags | ✓ |
| Longer with fun facts | Extra facts | |
| Minimal | Hashtags + credit only | |

---

## Claude's Discretion

- Hook/analogy catalogs and structure variants; near-duplicate method and threshold; retry counts; where the music mix happens; no emoji in titles by default.

## Deferred Ideas

- LLM topic bank; generated music (fallback / Phase 6 candidate); voice pool; spend cap.
