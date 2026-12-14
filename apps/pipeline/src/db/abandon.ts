import { isNoSuchTable, withClient, type PreflightTarget } from './preflight.js';

/**
 * WR-13 (03-17): the owner's way out for a stranded job (running/rendered), a needs_attention job or an
 * upload_pending job (04-01) whose video the owner confirmed is not on the channel.
 *
 * Uses a raw libSQL connection and only columns that exist since before migration 0004, so it works on a
 * DB whose migrations are still pending (it never opens the drizzle migrator). That is what unblocks the
 * migration guard: with the stranded job gone, `pnpm eli5 db migrate` (no --force) can apply the rest.
 *
 * Safety (T-03-17-02): refuses an upload that is 'uploading' (publish outcome unknown) or 'posted'
 * (already public), and hands the topic back only while it is still in_progress for this job.
 * All SQL is parameterised (T-03-17-01); the job update is compare-and-set in one write batch (T-03-17-03).
 */

export class AbandonRefusedError extends Error {
  override name = 'AbandonRefusedError';
}

export interface AbandonResult {
  jobId: string;
  previousStatus: string;
  topicId: string | null;
  topicHandedBack: boolean;
}

const ABANDONABLE = ['running', 'rendered', 'needs_attention', 'upload_pending'] as const;
export const ABANDONED_ERROR = 'abandoned (by owner)';

export async function abandonJob(target: PreflightTarget, jobId: string): Promise<AbandonResult> {
  return withClient(target, async (c) => {
    let job: { status: string; topicId: string | null } | undefined;
    try {
      const rs = await c.execute({ sql: 'SELECT id, status, topicId FROM jobs WHERE id = ?', args: [jobId] });
      const r = rs.rows[0];
      if (r) job = { status: String(r.status), topicId: r.topicId === null || r.topicId === undefined ? null : String(r.topicId) };
    } catch (e) {
      if (!isNoSuchTable(e)) throw e;
    }
    if (!job) throw new AbandonRefusedError(`no job with id ${jobId}`);
    if (!(ABANDONABLE as readonly string[]).includes(job.status)) {
      throw new AbandonRefusedError(`job ${jobId} is already ${job.status}; nothing to abandon`);
    }

    let uploadStatus: string | null = null;
    try {
      const rs = await c.execute({ sql: "SELECT status FROM uploads WHERE jobId = ? AND platform = 'youtube'", args: [jobId] });
      const r = rs.rows[0];
      if (r) uploadStatus = String(r.status);
    } catch (e) {
      if (!isNoSuchTable(e)) throw e;
    }
    if (uploadStatus === 'uploading') {
      throw new AbandonRefusedError(
        `job ${jobId} has a YouTube upload in state 'uploading' (publish outcome unknown). Check the channel first. ` +
          'The next run reconciles it with YouTube first (job upload_pending, never re-posted blind); abandon it after that. ' +
          'If a migration is pending and blocks that run, `pnpm eli5 db migrate --force` is safe here: ' +
          'the next publishing run retires this job without re-posting.',
      );
    }
    if (uploadStatus === 'posted') {
      throw new AbandonRefusedError(`job ${jobId} is already published on YouTube; the next run settles it as published`);
    }

    const now = new Date().toISOString();
    const statements = [
      {
        // Compare-and-set on the job status AND on no in-flight/published YouTube upload having appeared
        // since the checks above (a pipeline run racing this command).
        sql:
          "UPDATE jobs SET status = 'failed', error = ?, updatedAt = ? WHERE id = ? AND status IN ('running', 'rendered', 'needs_attention', 'upload_pending') " +
          "AND NOT EXISTS (SELECT 1 FROM uploads WHERE jobId = ? AND platform = 'youtube' AND status IN ('uploading', 'posted'))",
        args: [ABANDONED_ERROR, now, jobId, jobId],
      },
    ];
    if (job.topicId !== null) {
      statements.push({
        // Only when the job update above applied in this same transaction (compare-and-set, T-03-17-03).
        sql:
          "UPDATE topics SET status = 'new', updatedAt = ? WHERE id = ? AND status = 'in_progress' AND jobId = ? " +
          "AND EXISTS (SELECT 1 FROM jobs WHERE id = ? AND status = 'failed' AND error = ? AND updatedAt = ?)",
        args: [now, job.topicId, jobId, jobId, ABANDONED_ERROR, now],
      });
    }
    const results = await c.batch(statements, 'write');
    if ((results[0]?.rowsAffected ?? 0) === 0) {
      // Compare-and-set lost a race: the job was not changed, so the guarded topic update did nothing either.
      throw new AbandonRefusedError(`job ${jobId} changed while abandoning; re-run`);
    }
    return {
      jobId,
      previousStatus: job.status,
      topicId: job.topicId,
      topicHandedBack: job.topicId !== null && (results[1]?.rowsAffected ?? 0) === 1,
    };
  });
}
