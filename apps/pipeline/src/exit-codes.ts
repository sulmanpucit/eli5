import type { RunOutcome } from '@eli5/core';

/**
 * CLI exit code per run outcome. exhausted = 2 (D-11), failed = 1, qa_failed = 3 (VID-06 / D-17: the QA
 * gate blocked the upload; the job dir and frame grabs are kept), needs_attention = 4 (CR-02: an interrupted
 * publish needs the owner: lookup failed, re-upload cap reached or auto re-upload off; nothing re-posted; check the
 * channel, then `pnpm eli5 job abandon <id>`), upload_pending = 5 (D-01, 04-01: rendered, publish outcome unknown;
 * the next run reconciles with the platform first and never re-posts blind); usage errors exit 64 in cli.ts.
 */
export const EXIT_CODES: Record<RunOutcome, number> = {
  rendered: 0,
  published: 0,
  dry_run_complete: 0,
  blocked_kill_switch: 0,
  exhausted: 2,
  failed: 1,
  qa_failed: 3,
  needs_attention: 4,
  upload_pending: 5,
};
