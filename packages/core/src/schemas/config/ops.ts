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

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_MIN = 24 * 60;

/** Minutes after midnight UTC of an 'HH:MM' string (already regex-checked). */
export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':');
  return Number(h) * 60 + Number(m);
}

/**
 * OPS-01 / OPS-02 (D-07, D-09, D-10, D-11): when videos go live and how many per day.
 * - slotsUtc: go-live times (UTC 'HH:MM'); slot index = position. D-07 default 14:00 and 22:00.
 * - leadMinutes: a slot run's window opens this long before go-live (absorbs cron delay, Pitfall 6).
 * - catchUpAfterMinutes / catchUpWindowMinutes: the catch-up window opens this long after the slot-run window
 *   opens and stays open this long (D-11). Slot-run window = [goLive - lead, goLive - lead + catchUpAfter).
 * - minPublishAtLeadMinutes: publishAt is only sent when go-live is at least this far ahead (D-08).
 * - lockTtlMinutes: WR-02 lease length (longer than the publish workflow timeout).
 * - ramp: D-09 / D-10 1/day -> 2/day after stepUpAfterCleanDays consecutive clean days; back to 1/day after
 *   stepDownBadDays bad days within stepDownWindowDays. maxLevel may not exceed the number of slots (T-04-05-05).
 */
export const ScheduleConfigSchema = z
  .object({
    slotsUtc: z.array(z.string().regex(HHMM, 'expected HH:MM (UTC)')).min(1).max(4).default(['14:00', '22:00']),
    leadMinutes: z.number().int().positive().default(120),
    catchUpAfterMinutes: z.number().int().positive().default(180),
    catchUpWindowMinutes: z.number().int().positive().default(240),
    minPublishAtLeadMinutes: z.number().int().positive().default(15),
    lockTtlMinutes: z.number().int().positive().default(100),
    ramp: z
      .object({
        startLevel: z.number().int().min(1).default(1),
        maxLevel: z.number().int().min(1).default(2),
        stepUpAfterCleanDays: z.number().int().positive().default(7),
        stepDownBadDays: z.number().int().positive().default(2),
        stepDownWindowDays: z.number().int().positive().default(7),
      })
      .prefault({}),
  })
  .superRefine((s, ctx) => {
    if (s.ramp.maxLevel > s.slotsUtc.length) {
      ctx.addIssue({ code: 'custom', path: ['ramp', 'maxLevel'], message: 'ramp.maxLevel cannot exceed the number of slotsUtc' });
    }
    if (s.ramp.startLevel > s.ramp.maxLevel) {
      ctx.addIssue({ code: 'custom', path: ['ramp', 'startLevel'], message: 'ramp.startLevel cannot exceed ramp.maxLevel' });
    }
    const span = s.catchUpAfterMinutes + s.catchUpWindowMinutes;
    if (span * s.slotsUtc.length > DAY_MIN) {
      ctx.addIssue({ code: 'custom', path: ['catchUpWindowMinutes'], message: 'run + catch-up windows of all slots must fit in a day' });
      return;
    }
    // Each slot owns [goLive - lead, goLive - lead + span) on a 24 h circle; no two may overlap.
    const starts = s.slotsUtc.map((t) => (((hhmmToMinutes(t) - s.leadMinutes) % DAY_MIN) + DAY_MIN) % DAY_MIN).sort((a, b) => a - b);
    for (let i = 0; i < starts.length; i++) {
      const next = i + 1 < starts.length ? starts[i + 1]! : starts[0]! + DAY_MIN;
      if (next - starts[i]! < span) {
        ctx.addIssue({ code: 'custom', path: ['slotsUtc'], message: 'slot run/catch-up windows overlap; space the slots further apart' });
        return;
      }
    }
  });
export type ScheduleConfig = z.infer<typeof ScheduleConfigSchema>;

/**
 * OPS-04 / D-15: the heartbeat cron (heartbeat.yml, every 6 h off the hour).
 * - silenceHours: alert when nothing was published or scheduled for this long while publishing is on.
 * - throttleHours: at most one heartbeat alert per this many hours (ops_state 'heartbeat'.lastAlertAt).
 * - maxRunGapHours: alert when the newest plan/publish/catch-up run is older than this (the schedule stopped).
 *   Accepted limit (D-15): if GitHub Actions is wholly down, the heartbeat cannot run either.
 */
export const HeartbeatConfigSchema = z.object({
  silenceHours: z.number().int().positive().default(24),
  throttleHours: z.number().int().positive().default(6),
  maxRunGapHours: z.number().int().positive().default(14),
});
export type HeartbeatConfig = z.infer<typeof HeartbeatConfigSchema>;
