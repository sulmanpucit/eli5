import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { z } from 'zod';
import type { Repo, StageMeta } from '../db/repo.js';
import type { Logger } from '../logger.js';

/** What a checkpointed stage needs: the job, its artifact dir (jobs.dir), state and a logger. */
export interface JobCtx {
  jobId: string;
  dir: string;
  repo: Repo;
  logger: Logger;
}

export interface StageOutput<T> {
  value: T;
  meta?: StageMeta;
}

export interface RunStageOptions<T> {
  /** Extra check on a cached value (e.g. a referenced media file still exists). False re-runs the stage. */
  isValid?: (value: T) => Promise<boolean>;
}

/** sha256 hex of a file's bytes. */
export async function sha256File(file: string): Promise<string> {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

/** Write JSON to <file>.tmp then rename over <file>, so a crash never leaves a half-written artifact. */
export async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  await rename(tmp, file);
}

async function loadCached<T>(file: string, expectedSha: string, schema: z.ZodType<T>): Promise<T | null> {
  try {
    if ((await sha256File(file)) !== expectedSha) return null;
    const parsed = schema.safeParse(JSON.parse(await readFile(file, 'utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * RESEARCH Pattern 2 / T-01-07: the artifact <dir>/<stage>.json is reused only when the job_stages
 * row is 'done', the file's sha256 matches the row, it re-parses with `schema` and `isValid` agrees.
 * Otherwise `fn` runs, its value is validated, written atomically and the row is marked done.
 */
export async function runStage<T>(
  ctx: JobCtx,
  stage: string,
  schema: z.ZodType<T>,
  fn: () => Promise<StageOutput<T>>,
  opts: RunStageOptions<T> = {},
): Promise<T> {
  const file = path.join(ctx.dir, `${stage}.json`);
  const row = await ctx.repo.stages.get(ctx.jobId, stage);
  if (row?.status === 'done' && row.sha256) {
    const cached = await loadCached(file, row.sha256, schema);
    if (cached !== null && (!opts.isValid || (await opts.isValid(cached)))) {
      ctx.logger.info({ stage, checkpoint: 'hit' }, 'stage already done, reusing artifact');
      return cached;
    }
    ctx.logger.warn({ stage, checkpoint: 'stale' }, 'stage artifact missing or changed, re-running');
  }

  await ctx.repo.stages.markRunning(ctx.jobId, stage);
  const { value, meta } = await fn();
  const out = schema.parse(value);
  await writeJsonAtomic(file, out);
  await ctx.repo.stages.markDone(ctx.jobId, stage, { artifactPath: file, sha256: await sha256File(file), ...meta });
  return out;
}
