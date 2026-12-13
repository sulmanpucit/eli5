---
status: partial
phase: 03-visual-differentiation-and-qa-gate
source: [03-VERIFICATION.md]
started: 2026-12-13T22:06:00Z
updated: 2026-12-13T22:06:00Z
---

## Current Test

[awaiting human testing]

## Tests

### 1. Live stock run with Pexels/Pixabay keys (VID-03)
expected: A real run with stock API keys set fetches, ranks and downloads at least one portrait cutaway clip, renders it as a cutaway card, and credits the author in the description.
result: [pending]

### 2. First real YouTube upload with a cover (VID-05)
expected: The upload succeeds, then thumbnails.set applies the cover JPEG and the Short shows the custom thumbnail on the channel.
result: [pending]

### 3. Owner decision on WR-14 (ambiguous publish error)
expected: Owner chooses either to fix before the first live upload (treat ambiguous publish errors as 'interrupted' so a --job re-run never re-posts), or to accept the residual risk (cron never resumes 'failed' jobs; only a manual --job re-run could duplicate).
result: [pending]

## Summary

total: 3
passed: 0
issues: 0
pending: 3
skipped: 0
blocked: 0

## Gaps
