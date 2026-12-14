import { z } from 'zod';

/**
 * PUB-05 / D-01 / D-04 / D-05: how an interrupted upload is reconciled with the platform.
 * - firstCheckAfterMin: a missing video is not counted as a miss until this long after attemptStartedAt (D-04).
 * - recheckAfterMin: a second miss at least this long after the first makes it "clearly missing" (D-04).
 * - maxAutoReuploads: automatic re-uploads per job (D-05: 1, so uploads.attempts <= 2).
 * - autoReupload: whether a clearly-missing upload is re-uploaded automatically (D-01) or ends needs_attention.
 *   Defaults to false (recorded deviation from D-01/D-05, RESEARCH Open Question 1): the docs do not say whether
 *   a private/unlisted upload is visible to the uploads-playlist lookup. If it is not, every interrupted upload
 *   would look clearly missing and an automatic re-upload would double-post. The owner enables it (Actions
 *   variable ELI5_RECONCILE_AUTO_REUPLOAD) only after plan 04-11 confirms with a live lookup that a private
 *   upload is found.
 * - lookbackHours: how far back the platform lookup searches the channel's uploads.
 */
export const ReconcileConfigSchema = z.object({
  firstCheckAfterMin: z.number().int().positive().default(30),
  recheckAfterMin: z.number().int().positive().default(10),
  maxAutoReuploads: z.number().int().nonnegative().default(1),
  autoReupload: z.boolean().default(false),
  lookbackHours: z.number().int().positive().default(48),
});
export type ReconcileConfig = z.infer<typeof ReconcileConfigSchema>;
