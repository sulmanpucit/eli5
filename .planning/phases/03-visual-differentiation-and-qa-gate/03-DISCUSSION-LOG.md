# Phase 3: Visual Differentiation and QA Gate - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-05
**Phase:** 3-Visual Differentiation and QA Gate
**Areas discussed:** 3D cost & render host, Stock footage role, Per-video variety, QA gate & thumbnail

---

## 3D cost & render host

| Option | Description | Selected |
|--------|-------------|----------|
| Full 3D, optimized | Keep the look, cut render cost | |
| Hybrid: 3D Pip + 2D diagrams | 3–5x cheaper | |
| Full 3D, no compromise | Buy hardware | |

**User's choice (free text):** "Can we get sample video if we want to fully rely on Github actions? I want to see how that video will look".
- Render host: "Decide after benchmark".
- Budget: ≤ 30 min.
- Spike run now, with two variants.

**Spike result:** branch worktree-agent-ac6eea5d8988a2487, commit 3c32f5a.

| Variant | Measured s/frame | Projected on runner |
|---|---|---|
| A, lite 3D | 0.167 | about 13–17 min |
| B, hybrid | 0.070 | about 5.5–7 min |
| Original prototype | – | about 42–52 min |

Owner: "I like both actually".

| Option | Description | Selected |
|--------|-------------|----------|
| Mix per scene | 3D for hook, close and story; 2D for the 4 diagram types | ✓ |
| Alternate per video | Whole video A or B | |
| Both per scene and per video | Most variety | |

- Pip style: "Keep 3D Pip everywhere" ✓ (alternative was flat-shaded Pip in 2D scenes).
- Render host: "GitHub Actions (free)" ✓, with a real runner benchmark and a VPS fallback (alternatives: cheap VPS, my Mac).

---

## Stock footage role

| Option | Description | Selected |
|--------|-------------|----------|
| Framed "real world" cutaways | 1–2 per video in a card frame | ✓ |
| No stock footage | Drop the requirement | |
| Background behind every scene | Literal roadmap reading | |

- **No clip found:** "Skip the cutaway" ✓ (alternative: block the video).
- **Clip choice:** "Script names a search, code picks" ✓ (alternative: AI judges the candidates).
- **Placement:** "Script writer decides" ✓ (alternative: always one, near the end).
- **Credit:** "Description + DB log" ✓ (alternatives: DB log only, or on-screen plus description plus log).

---

## Per-video variety

- **What varies (multi-select):** color palette ✓, caption style ✓, Pip's world and props ✓, camera and layout ✓.
- **Strength:** "Same channel, clearly different" ✓ (alternative: maximum variety).
- **Pick rule:** "Code rotation + topic match" ✓ (alternative: the script writer picks).
- **Pool size:** "Small, then grow" ✓ (alternative: large from day one).
- **Readability:** "Yes, build-time contrast rule" ✓ (alternative: handle by eye).

---

## QA gate & thumbnail

| Option | Description | Selected |
|--------|-------------|----------|
| One free retry, then block + alert | No paid retries | ✓ |
| Block + alert immediately | | |
| Retry including paid steps | | |

- **Extra checks (multi-select):** every-word caption coverage ✓, stereo + true peak ✓, silence/dead air ✓. The safe-zone check was not selected.
- **Thumbnail:** "Designed cover card" ✓ (alternative: best frame from the video).

---

## Claude's Discretion
- The scene-type → renderer mapping within the mix-per-scene rule.
- 2D/3D transitions.
- The schema shape for cutaways and the style seed.
- The QA detection thresholds.
- How the work is split into plans.

## Deferred Ideas
- Safe-zone QA check.
- AI judging of stock clips.
- Larger style pools.
- On-screen footage credit.
