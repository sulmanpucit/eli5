# Phase 1: Walking Skeleton and Long-Lead Setup - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-10-29
**Phase:** 1-Walking Skeleton and Long-Lead Setup
**Areas discussed:** Channel identity & voice, Topic niche & first seeds, Fact-check strictness, Skeleton video look

---

## Channel identity & voice

| Question | Options | Selected |
|---|---|---|
| Channel name | I have one / Suggest options / Placeholder for now | Placeholder for now |
| Narrator persona | Smart friend / Playful & silly / Calm narrator / You decide | Smart friend |
| Opening hook | Question hook / Surprising fact / Rotate both | Question hook |
| Ending | Short CTA / Loop-back ending / No CTA | Loop-back ending |

---

## Topic niche & first seeds

| Question | Options | Selected |
|---|---|---|
| Subject areas (multi) | Science & nature / Tech & how things work / Everyday life & body / History & society | All four |
| Seed creation | Claude generates ~100 / I'll provide a list / Both | Claude generates ~100 |
| Phrasing | ELI5-style question / Short subject | ELI5-style question |
| Phase 1 selection | Next unused seed / Random unused seed / CLI arg override | Next unused seed |

---

## Fact-check strictness

| Question | Options | Selected |
|---|---|---|
| Reject rule | Any false claim / Score threshold / Both | Any false claim |
| On failure | Revise once, then new topic / New topic immediately / Revise up to 2× | Revise once, then new topic |
| Repeated failures | Stop after 3, alert / Keep trying up to 5 | Stop after 3, alert |
| Failed topics | Mark rejected, keep reason / Retry later | Mark rejected, keep reason |

---

## Skeleton video look

| Question | Options | Selected |
|---|---|---|
| Background | Animated gradient + title card / Solid color / Simple shapes/emoji | Animated gradient + title card |
| Captions | Bold word-highlight / One word at a time / Full sentence karaoke | Bold word-highlight |
| Brand look | You decide / Dark & neon / Bright & friendly | You decide |
| Upload visibility | Private / Unlisted / Configurable, default private | Private |

---

## Claude's Discretion

- Color palette and font
- Edge-TTS voice selection
- Script schema details, checkpoint storage, repo layout, CLI flags

## Deferred Ideas

- Final channel name: operator decision before account creation
- Hook-type rotation: Phase 2 (CONT-06)
