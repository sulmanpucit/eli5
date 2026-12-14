# Phase 4: Unattended YouTube Publishing - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md. This log keeps the alternatives that were considered.

**Date:** 2026-12-14
**Phase:** 04-unattended-youtube-publishing
**Areas discussed:** Duplicate safety; Schedule, ramp & public; Alerts & heartbeat; Retry, tokens & backups

---

## Duplicate safety

| Option | Description | Selected |
|--------|-------------|----------|
| Check, then act | Look up the job on YouTube: if found, mark it posted; if clearly missing, re-upload; if the check fails, stop | ✓ |
| Check, never re-upload | If found, mark it posted; otherwise needs_attention | |
| Keep Phase 3 behavior | No check; needs_attention | |

| Option | Description | Selected |
|--------|-------------|----------|
| Hidden job tag | Job id in the video tags or description | ✓ |
| Title + upload time | Fuzzy match | |

| Option | Description | Selected |
|--------|-------------|----------|
| Treat ambiguous errors as unknown (WR-14) | Ambiguous errors become interrupted and go through the check path | ✓ |
| Accept the risk | Leave it as is | |

| Option | Description | Selected |
|--------|-------------|----------|
| Wait, then check twice | Two misses at least 10 min apart, and at least 30 min after the attempt | ✓ |
| Single check | | |

| Option | Description | Selected |
|--------|-------------|----------|
| 1 re-upload | Then needs_attention | ✓ |
| 2 re-uploads | | |

**User's choice:** All recommended options.

---

## Schedule, ramp & public

| Question | Options | Selected |
|---|---|---|
| Post times | US slots (~14:00/22:00 UTC) / UK-EU slots / Local evening | US slots |
| Go-live | Upload private + publishAt / Publish immediately | Upload private + publishAt |
| Ramp | After 7 clean days / After 14 / Manual only | 7 clean days |
| Public | Gated on the unlisted test, owner flips / Public from the first run | Gated on the unlisted test |
| Missed slot | One catch-up run / Skip / 1-video buffer | One catch-up run |
| Step down | After 2 bad days in 7 / Never | 2 bad days in 7 |

---

## Alerts & heartbeat

| Question | Options | Selected |
|---|---|---|
| Channel | Telegram / Discord / Both | Telegram |
| Volume | Every event / Failures + digest / Failures only | Every event |
| Heartbeat | Separate cron + DB check / Plus an external dead-man switch | Separate cron + DB check |

---

## Retry, tokens & backups

| Question | Options | Selected |
|---|---|---|
| Retry | Manual button + auto on the next run / Manual only | Manual + auto (48 h, once) |
| Tokens | Daily health check / Only at upload time | Daily health check |
| Backups | Artifact 30 days / Artifact 90 days | 30 days |
| Metadata | DB row + CLI / Also a CSV artifact | DB row + CLI |

---

## Claude's Discretion

- Per-platform enable flags: YouTube on, others off. AI disclosure defaults to containsSyntheticMedia: true and is logged. The owner agreed.
- Workflow layout, cron minutes, ramp-state storage, Telegram message format, video_log schema, and plan split.

## Deferred Ideas

- Discord notifier, an external dead-man switch, a CSV metadata export, a render-ahead buffer, and an automatic switch to public.
