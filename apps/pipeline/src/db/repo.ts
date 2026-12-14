import { and, count, desc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import type { Topic, Variation } from '@eli5/core';
import type { Db } from './client.js';
import {
  jobStages,
  jobVariations,
  jobs,
  oauthTokens,
  stockClips,
  stockSearchCache,
  topicPairs,
  topics,
  uploads,
  type JobRow,
  type JobRunMode,
  type JobStageRow,
  type JobStatus,
  type JobVariationRow,
  type OauthTokenRow,
  type PairVerdict,
  type StockClipRow,
  type ThumbnailStatus,
  type TopicStatus,
  type UploadRow,
} from './schema.js';

/** JSON.parse that returns null instead of throwing (a corrupt style row must not crash a run). */
function parseJsonOrNull(text: string | null | undefined): unknown {
  if (text == null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

const now = (): string => new Date().toISOString();

export interface StageMeta {
  provider?: string | null | undefined;
  model?: string | null | undefined;
  promptVersion?: string | null | undefined;
  /** WR-04: sha256 of the stage's upstream input (set by runStage, not by stage functions). */
  inputSha?: string | null | undefined;
  /** Stage facts stored as JSON (word counts, lint warnings, costs). */
  meta?: Record<string, unknown> | null | undefined;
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
       * Make sure a candidate has a row (status 'new' when inserted) so safety/duplicate verdicts can be
       * stored before it is in progress. Returns the canonical topic (CR-02: an existing row with the same
       * question wins over the seed id).
       */
      async ensure(topic: Topic): Promise<Topic> {
        const byId = await db.select({ id: topics.id }).from(topics).where(eq(topics.id, topic.id)).get();
        if (byId) return topic;
        const byQuestion = await db.select({ id: topics.id }).from(topics).where(eq(topics.question, topic.question)).get();
        if (byQuestion) return { ...topic, id: byQuestion.id };
        await db
          .insert(topics)
          .values({ ...topic, status: 'new', updatedAt: now() })
          .onConflictDoNothing();
        return topic;
      },
      /** CONT-02: cache the classifier/prefilter verdict on the topic row (does not touch updatedAt). */
      async setSafety(id: string, verdict: string, reason: string): Promise<void> {
        await db.update(topics).set({ safety: verdict, safetyReason: reason }).where(eq(topics.id, id));
      },
      async getSafety(id: string): Promise<{ verdict: string; reason: string } | null> {
        const row = await db.select({ safety: topics.safety, reason: topics.safetyReason }).from(topics).where(eq(topics.id, id)).get();
        return row?.safety ? { verdict: row.safety, reason: row.reason ?? '' } : null;
      },
      /** D-12: skip a near-duplicate and remember which topic it duplicates. */
      async markDuplicate(id: string, otherId: string): Promise<void> {
        await db
          .update(topics)
          .set({ status: 'duplicate', duplicateOf: otherId, rejectReason: `duplicate of ${otherId}`, updatedAt: now() })
          .where(eq(topics.id, id));
      },
      /** D-11: category of the most recent seed topic that was tried (any outcome), or null. */
      async lastRotationCategory(): Promise<string | null> {
        const row = await db
          .select({ category: topics.category })
          .from(topics)
          .where(and(eq(topics.source, 'seed'), inArray(topics.status, ['in_progress', 'used', 'rejected', 'duplicate'])))
          .orderBy(desc(topics.updatedAt))
          .get();
        return row?.category ?? null;
      },
      /** D-12: topics a candidate is compared with (used, queued or rejected). */
      async comparisonSet(): Promise<Array<{ id: string; question: string }>> {
        return db
          .select({ id: topics.id, question: topics.question })
          .from(topics)
          .where(inArray(topics.status, ['used', 'in_progress', 'rejected']))
          .all();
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

    pairs: {
      /** D-12: cached tie-break verdict for an unordered pair of topic ids. */
      async get(x: string, y: string): Promise<{ verdict: PairVerdict; reason: string | null } | null> {
        const [a, b] = x < y ? [x, y] : [y, x];
        const row = await db.select().from(topicPairs).where(and(eq(topicPairs.a, a), eq(topicPairs.b, b))).get();
        return row ? { verdict: row.verdict, reason: row.reason } : null;
      },
      async set(x: string, y: string, verdict: PairVerdict, reason: string | null): Promise<void> {
        const [a, b] = x < y ? [x, y] : [y, x];
        const ts = now();
        await db
          .insert(topicPairs)
          .values({ a, b, verdict, reason, updatedAt: ts })
          .onConflictDoUpdate({ target: [topicPairs.a, topicPairs.b], set: { verdict, reason, updatedAt: ts } });
      },
    },

    jobs: {
      async create({
        id,
        topicId = null,
        dir,
        runMode = null,
      }: {
        id: string;
        topicId?: string | null;
        dir: string;
        /** CR-02/CR-03 (03-14): the run mode creating this job; null when unknown. */
        runMode?: JobRunMode | null;
      }): Promise<JobRow> {
        const ts = now();
        const row: JobRow = {
          id,
          topicId,
          dir,
          status: 'running',
          error: null,
          resumeAttempts: 0,
          runMode,
          // D-16 (04-08 fills these after the artifact upload).
          artifactRunId: null,
          artifactName: null,
          createdAt: ts,
          updatedAt: ts,
        };
        await db.insert(jobs).values(row);
        return row;
      },
      /**
       * The most recent non-terminal job (running or rendered): a crashed, killed or thrown run (WR-01).
       * needs_attention (CR-02) is terminal and never returned here.
       */
      async findRunning(): Promise<JobRow | null> {
        return (
          (await db
            .select()
            .from(jobs)
            .where(inArray(jobs.status, ['running', 'rendered']))
            .orderBy(desc(jobs.createdAt))
            .get()) ?? null
        );
      },
      async get(id: string): Promise<JobRow | null> {
        return (await db.select().from(jobs).where(eq(jobs.id, id)).get()) ?? null;
      },
      /** CR-03: count one automatic resume; returns the new count. */
      async bumpResumeAttempts(id: string): Promise<number> {
        await db
          .update(jobs)
          .set({ resumeAttempts: sql`${jobs.resumeAttempts} + 1`, updatedAt: now() })
          .where(eq(jobs.id, id));
        const row = await db.select({ n: jobs.resumeAttempts }).from(jobs).where(eq(jobs.id, id)).get();
        if (!row) throw new Error(`job ${id} missing`);
        return row.n;
      },
      async setTopic(id: string, topicId: string): Promise<void> {
        await db.update(jobs).set({ topicId, updatedAt: now() }).where(eq(jobs.id, id));
      },
      async setStatus(id: string, status: JobStatus, error: string | null = null): Promise<void> {
        await db.update(jobs).set({ status, error, updatedAt: now() }).where(eq(jobs.id, id));
      },
      /** D-17: how many jobs for this topic ended in `status` (the QA park cap counts qa_failed). */
      async countByTopicAndStatus(topicId: string, status: JobStatus): Promise<number> {
        const row = await db
          .select({ n: count() })
          .from(jobs)
          .where(and(eq(jobs.topicId, topicId), eq(jobs.status, status)))
          .get();
        return row?.n ?? 0;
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
          inputSha: null,
          meta: null,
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
          inputSha: done.inputSha ?? null,
          meta: done.meta == null ? null : JSON.stringify(done.meta),
          finishedAt: now(),
        };
        await db
          .insert(jobStages)
          .values({ jobId, stage, ...set })
          .onConflictDoUpdate({ target: [jobStages.jobId, jobStages.stage], set });
      },
    },

    variations: {
      /** Record the job's pick (upsert on jobId: a later topic attempt in the same job replaces it). */
      async record(v: Variation & { jobId: string; topicId: string }): Promise<void> {
        const set = {
          topicId: v.topicId,
          structure: v.structure,
          hookStyle: v.hookStyle,
          analogyWorld: v.analogyWorld,
          createdAt: now(),
        };
        await db
          .insert(jobVariations)
          .values({ jobId: v.jobId, ...set })
          .onConflictDoUpdate({ target: jobVariations.jobId, set });
      },
      async get(jobId: string): Promise<JobVariationRow | null> {
        return (await db.select().from(jobVariations).where(eq(jobVariations.jobId, jobId)).get()) ?? null;
      },
      /** The n most recent picks, newest first (CONT-06 history). */
      async recent(n: number): Promise<JobVariationRow[]> {
        return db.select().from(jobVariations).orderBy(desc(jobVariations.createdAt)).limit(n).all();
      },
      /** D-16: the most recent job's music track, ignoring `excludeJobId` (the job being mixed, so a resume is stable). */
      async lastMusicTrackId(excludeJobId?: string): Promise<string | null> {
        const row = await db
          .select({ id: jobVariations.musicTrackId })
          .from(jobVariations)
          .where(
            excludeJobId === undefined
              ? isNotNull(jobVariations.musicTrackId)
              : and(isNotNull(jobVariations.musicTrackId), ne(jobVariations.jobId, excludeJobId)),
          )
          .orderBy(desc(jobVariations.createdAt))
          .get();
        return row?.id ?? null;
      },
      async setMusicTrack(jobId: string, trackId: string | null): Promise<void> {
        await db.update(jobVariations).set({ musicTrackId: trackId }).where(eq(jobVariations.jobId, jobId));
      },
      /** VID-04 / D-14: store the job's resolved style (JSON). The variation row must exist (record first). */
      async setStyle(jobId: string, style: unknown): Promise<void> {
        await db.update(jobVariations).set({ style: JSON.stringify(style) }).where(eq(jobVariations.jobId, jobId));
      },
      /** The job's style, or null when absent or unparsable (typed parsing is the caller's job). */
      async getStyle(jobId: string): Promise<unknown> {
        const row = await db.select({ style: jobVariations.style }).from(jobVariations).where(eq(jobVariations.jobId, jobId)).get();
        return parseJsonOrNull(row?.style);
      },
      /** The n most recent jobs that have a style, newest first (D-14 no-repeat history). */
      async recentStyles(n: number): Promise<Array<{ jobId: string; style: unknown }>> {
        const rows = await db
          .select({ jobId: jobVariations.jobId, style: jobVariations.style })
          .from(jobVariations)
          .where(isNotNull(jobVariations.style))
          .orderBy(desc(jobVariations.createdAt))
          .limit(n)
          .all();
        return rows.map((r) => ({ jobId: r.jobId, style: parseJsonOrNull(r.style) })).filter((r) => r.style !== null);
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
      /** VID-05 / D-19: record the custom thumbnail outcome on an existing upload row. */
      async setThumbnail(jobId: string, platform: string, status: ThumbnailStatus): Promise<void> {
        await db
          .update(uploads)
          .set({ thumbnail: status, updatedAt: now() })
          .where(and(eq(uploads.jobId, jobId), eq(uploads.platform, platform)));
      },
    },

    stockClips: {
      /** VID-03 / D-11: attribution for the clip used on a beat (upsert on jobId + beatId). */
      async record(row: StockClipRow): Promise<void> {
        const { jobId, beatId, ...set } = row;
        await db
          .insert(stockClips)
          .values(row)
          .onConflictDoUpdate({ target: [stockClips.jobId, stockClips.beatId], set });
      },
      async listForJob(jobId: string): Promise<StockClipRow[]> {
        return db.select().from(stockClips).where(eq(stockClips.jobId, jobId)).orderBy(stockClips.beatId).all();
      },
    },

    stockCache: {
      /** VID-03 / D-09: the cached response JSON when younger than maxAgeMs, else null. */
      async get(provider: string, queryNorm: string, maxAgeMs: number): Promise<string | null> {
        const row = await db
          .select()
          .from(stockSearchCache)
          .where(and(eq(stockSearchCache.provider, provider), eq(stockSearchCache.queryNorm, queryNorm)))
          .get();
        if (!row) return null;
        const age = Date.now() - Date.parse(row.fetchedAt);
        return Number.isFinite(age) && age >= 0 && age <= maxAgeMs ? row.responseJson : null;
      },
      async put(provider: string, queryNorm: string, responseJson: string): Promise<void> {
        const fetchedAt = now();
        await db
          .insert(stockSearchCache)
          .values({ provider, queryNorm, responseJson, fetchedAt })
          .onConflictDoUpdate({ target: [stockSearchCache.provider, stockSearchCache.queryNorm], set: { responseJson, fetchedAt } });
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
