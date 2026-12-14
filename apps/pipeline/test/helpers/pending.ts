import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@libsql/client';
import type { UploadPatch } from '../../src/db/repo.js';
import type { JobStatus } from '../../src/db/schema.js';
import { sha256File } from '../../src/orchestrator/checkpoint.js';
import { newJobId } from '../../src/orchestrator/run.js';
import type { TestDeps } from './deps.js';

/** 04-08: a rendered job whose dir lives on another machine (the state a retry or the pending pass starts from). */
export interface SeededPending {
  jobId: string;
  topicId: string;
  /** A local stand-in for the kept video; its sha256 is the video_log row's videoSha256. */
  videoPath: string;
}

export interface SeedPendingOptions {
  status?: JobStatus;
  upload?: UploadPatch | null;
  withLog?: boolean;
  /** Record artifactRunId / artifactName (default true). */
  artifact?: boolean;
  createdAt?: string;
}

export const ARTIFACT_RUN_ID = '987654321';

/** Job row, claimed topic, video_log row (title, description, tags, sha256) and optionally an upload row. */
export async function seedPending(t: TestDeps, o: SeedPendingOptions = {}): Promise<SeededPending> {
  const { repo } = t.deps;
  const jobId = newJobId();
  const topic = await repo.topics.upsertCliTopic({ id: `t_${jobId}`, question: `Why ${jobId}?`, category: 'science-nature', source: 'cli' });
  await repo.topics.markInProgress(topic, jobId);
  await repo.jobs.create({ id: jobId, topicId: topic.id, dir: path.join(t.tmp, 'elsewhere', jobId) });
  await repo.jobs.setStatus(jobId, o.status ?? 'upload_pending');
  if (o.artifact ?? true) await repo.jobs.setArtifact(jobId, ARTIFACT_RUN_ID, `video-${jobId}`);
  const videoPath = path.join(t.tmp, `${jobId}.mp4`);
  await writeFile(videoPath, randomBytes(64));
  if (o.withLog ?? true) {
    const ts = new Date().toISOString();
    await repo.videoLog.upsert({
      jobId,
      topicId: topic.id,
      question: topic.question,
      category: 'science-nature',
      hookStyle: null,
      structure: null,
      analogyWorld: null,
      voice: null,
      ttsProvider: null,
      styleJson: null,
      durationMs: 70_000,
      factcheckClaims: 4,
      factcheckPassing: 4,
      factcheckAttempt: 0,
      costUsd: 0.01,
      costBreakdownJson: null,
      title: `Logged title ${jobId}`,
      description: 'Logged description',
      tagsJson: JSON.stringify(['eli5', 'science']),
      videoSha256: await sha256File(videoPath),
      artifactRunId: ARTIFACT_RUN_ID,
      createdAt: ts,
      updatedAt: ts,
    });
  }
  if (o.upload) await repo.uploads.set(jobId, 'youtube', o.upload);
  if (o.createdAt) {
    const c = createClient({ url: t.dbUrl });
    await c.execute({ sql: 'UPDATE jobs SET createdAt = ? WHERE id = ?', args: [o.createdAt, jobId] });
    c.close();
  }
  return { jobId, topicId: topic.id, videoPath };
}
