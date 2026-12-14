import { z } from 'zod';

export const RunOutcomeSchema = z.enum([
  'rendered',
  'published',
  'dry_run_complete',
  'blocked_kill_switch',
  'exhausted',
  'failed',
  /** VID-06 / D-17: the QA gate blocked the upload. */
  'qa_failed',
  /** CR-02 (03-14): the publish outcome is unknown; nothing was re-posted; the owner must check the channel. */
  'needs_attention',
  /** D-01 (04-01): rendered, publish outcome unknown; the next run (or `upload retry`) reconciles with the platform first. */
  'upload_pending',
]);
export type RunOutcome = z.infer<typeof RunOutcomeSchema>;

export const UploadSummarySchema = z.object({
  platform: z.string(),
  status: z.string(),
  remoteId: z.string().nullable(),
  url: z.string().nullable(),
  privacyReported: z.string().nullable(),
});
export type UploadSummary = z.infer<typeof UploadSummarySchema>;

/** Single-line JSON printed as the last stdout line of `pnpm eli5 run`. */
export const RunSummarySchema = z.object({
  outcome: RunOutcomeSchema,
  jobId: z.string(),
  videoPath: z.string().nullable(),
  timings: z.object({ bundleMs: z.number(), renderMs: z.number() }).nullable(),
  uploads: z.array(UploadSummarySchema).default([]),
});
export type RunSummary = z.infer<typeof RunSummarySchema>;
