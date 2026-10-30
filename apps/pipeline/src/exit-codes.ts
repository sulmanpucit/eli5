import type { RunOutcome } from '@eli5/core';

/** CLI exit code per run outcome. exhausted = 2 (D-11), failed = 1; usage errors exit 64 in cli.ts. */
export const EXIT_CODES: Record<RunOutcome, number> = {
  rendered: 0,
  published: 0,
  dry_run_complete: 0,
  blocked_kill_switch: 0,
  exhausted: 2,
  failed: 1,
};
