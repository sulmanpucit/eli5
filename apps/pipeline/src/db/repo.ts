import { and, desc, eq } from 'drizzle-orm';
import type { Topic } from '@eli5/core';
import type { Db } from './client.js';
import {
  jobStages,
  jobs,
  oauthTokens,
  topics,
  uploads,
  type JobRow,
  type JobStageRow,
  type JobStatus,
  type OauthTokenRow,
  type TopicStatus,
  type UploadRow,
} from './schema.js';

const now = (): string => new Date().toISOString();

export interface StageMeta {
  provider?: string | null | undefined;
  model?: string | null | undefined;
  promptVersion?: string | null | undefined;
}

export interface StageDone extends StageMeta {
  artifactPath: string;
  sha256: string;
}

export type UploadPatch = Partial<Omit<UploadRow, 'jobId' | 'platform' | 'updatedAt'>>;
export type TokenUpsert = Omit<OauthTokenRow, 'updatedAt'>;

export function createRepo(db: Db) {
  return {
    topics: {
      async getStatusMap(): Promise<Map<string, TopicStatus>> {
        const rows = await db.select({ id: topics.id, status: topics.status }).from(topics);
        return new Map(rows.map((r) => [r.id, r.status]));
      },
      /** Status keyed by question text (CR-02: a seed may already be stored under a cli-<sha> id). */
      async getStatusByQuestion(): Promise<Map<string, TopicStatus>> {
        const rows = await db.select({ question: topics.question, status: topics.status }).from(topics);
        return new Map(rows.map((r) => [r.question, r.status]));
      },
      async get(id: string) {
        return (await db.select().from(topics).where(eq(topics.id, id)).get()) ?? null;
      },
      /**
       * Mark a topic in progress and return it with its canonical id. CR-02: when the question is
       * already stored under another id (e.g. an earlier `--topic` run), that row is reused instead of
       * inserting a duplicate that would violate the unique question constraint.
       */
      async markInProgress(topic: Topic, jobId: string): Promise<Topic> {
        const ts = now();
        const byQuestion = await db.select({ id: topics.id }).from(topics).where(eq(topics.question, topic.question)).get();
        if (byQuestion && byQuestion.id !== topic.id) {
          await db.update(topics).set({ status: 'in_progress', jobId, updatedAt: ts }).where(eq(topics.id, byQuestion.id));
          return { ...topic, id: byQuestion.id };
        }
        await db
          .insert(topics)
          .values({ ...topic, status: 'in_progress', jobId, updatedAt: ts })
          .onConflictDoUpdate({ target: topics.id, set: { status: 'in_progress', jobId, updatedAt: ts } });
        return topic;
      },
      async markUsed(id: string): Promise<void> {
        await db.update(topics).set({ status: 'used', updatedAt: now() }).where(eq(topics.id, id));
      },
      /** WR-03: hand an unpublished topic back to the source (dry run, kill switch). */
      async markNew(id: string): Promise<void> {
        await db.update(topics).set({ status: 'new', updatedAt: now() }).where(eq(topics.id, id));
      },
      async markRejected(id: string, reason: string): Promise<void> {
        await db.update(topics).set({ status: 'rejected', rejectReason: reason, updatedAt: now() }).where(eq(topics.id, id));
      },
      /**
       * Record a `--topic` question (D-08 dev override). A question that is already stored (seed or
       * earlier CLI run) keeps its existing id so the unique question constraint holds.
       */
      async upsertCliTopic(topic: Topic): Promise<Topic> {
        const existing = await db.select().from(topics).where(eq(topics.question, topic.question)).get();
        if (existing) return { id: existing.id, question: existing.question, category: existing.category, source: 'cli' };
        await db
          .insert(topics)
          .values({ ...topic, source: 'cli', status: 'new', updatedAt: now() })
          .onConflictDoNothing();
        return { ...topic, source: 'cli' };
      },
    },

    jobs: {
      async create({ id, topicId = null, dir }: { id: string; topicId?: string | null; dir: string }): Promise<JobRow> {
        const ts = now();
        const row: JobRow = { id, topicId, dir, status: 'running', error: null, createdAt: ts, updatedAt: ts };
        await db.insert(jobs).values(row);
        return row;
      },
      /** The most recent job still marked running (a crashed or killed run). */
      async findRunning(): Promise<JobRow | null> {
        return (await db.select().from(jobs).where(eq(jobs.status, 'running')).orderBy(desc(jobs.createdAt)).get()) ?? null;
      },
      async get(id: string): Promise<JobRow | null> {
        return (await db.select().from(jobs).where(eq(jobs.id, id)).get()) ?? null;
      },
      async setTopic(id: string, topicId: string): Promise<void> {
        await db.update(jobs).set({ topicId, updatedAt: now() }).where(eq(jobs.id, id));
      },
      async setStatus(id: string, status: JobStatus, error: string | null = null): Promise<void> {
        await db.update(jobs).set({ status, error, updatedAt: now() }).where(eq(jobs.id, id));
      },
    },

    stages: {
      async get(jobId: string, stage: string): Promise<JobStageRow | null> {
        return (
          (await db
            .select()
            .from(jobStages)
            .where(and(eq(jobStages.jobId, jobId), eq(jobStages.stage, stage)))
            .get()) ?? null
        );
      },
      async markRunning(jobId: string, stage: string, meta: StageMeta = {}): Promise<void> {
        const set = {
          status: 'running' as const,
          artifactPath: null,
          sha256: null,
          provider: meta.provider ?? null,
          model: meta.model ?? null,
          promptVersion: meta.promptVersion ?? null,
          startedAt: now(),
          finishedAt: null,
        };
        await db
          .insert(jobStages)
          .values({ jobId, stage, ...set })
          .onConflictDoUpdate({ target: [jobStages.jobId, jobStages.stage], set });
      },
      async markDone(jobId: string, stage: string, done: StageDone): Promise<void> {
        const set = {
          status: 'done' as const,
          artifactPath: done.artifactPath,
          sha256: done.sha256,
          provider: done.provider ?? null,
          model: done.model ?? null,
          promptVersion: done.promptVersion ?? null,
          finishedAt: now(),
        };
        await db
          .insert(jobStages)
          .values({ jobId, stage, ...set })
          .onConflictDoUpdate({ target: [jobStages.jobId, jobStages.stage], set });
      },
    },

    uploads: {
      async get(jobId: string, platform: string): Promise<UploadRow | null> {
        return (
          (await db
            .select()
            .from(uploads)
            .where(and(eq(uploads.jobId, jobId), eq(uploads.platform, platform)))
            .get()) ?? null
        );
      },
      /** Upsert by (jobId, platform). Durable as soon as it resolves (T-01-08). */
      async set(jobId: string, platform: string, patch: UploadPatch): Promise<UploadRow> {
        const ts = now();
        await db
          .insert(uploads)
          .values({ status: 'pending', ...patch, jobId, platform, updatedAt: ts })
          .onConflictDoUpdate({ target: [uploads.jobId, uploads.platform], set: { ...patch, updatedAt: ts } });
        const row = await this.get(jobId, platform);
        if (!row) throw new Error(`upload row ${jobId}/${platform} missing after write`);
        return row;
      },
    },

    tokens: {
      async get(platform: string, accountId?: string): Promise<OauthTokenRow | null> {
        const where = accountId
          ? and(eq(oauthTokens.platform, platform), eq(oauthTokens.accountId, accountId))
          : eq(oauthTokens.platform, platform);
        return (await db.select().from(oauthTokens).where(where).orderBy(desc(oauthTokens.updatedAt)).get()) ?? null;
      },
      async upsert(row: TokenUpsert): Promise<void> {
        const ts = now();
        await db
          .insert(oauthTokens)
          .values({ ...row, updatedAt: ts })
          .onConflictDoUpdate({
            target: [oauthTokens.platform, oauthTokens.accountId],
            set: { ciphertext: row.ciphertext, keyVersion: row.keyVersion, scopes: row.scopes, updatedAt: ts },
          });
      },
    },
  };
}

export type Repo = ReturnType<typeof createRepo>;
