import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

// FND-04 state. Timestamps are ISO-8601 strings (UTC).

export const TOPIC_STATUSES = ['new', 'in_progress', 'used', 'rejected'] as const;
export const TOPIC_SOURCES = ['seed', 'cli', 'fake'] as const;
export const JOB_STATUSES = [
  'running',
  'rendered',
  'published',
  'dry_run_complete',
  'blocked_kill_switch',
  'failed',
  'exhausted',
] as const;
export const UPLOAD_STATUSES = [
  'pending',
  'uploading',
  'posted',
  'failed',
  'skipped_dry_run',
  'blocked_kill_switch',
] as const;

export const topics = sqliteTable('topics', {
  id: text().primaryKey(), // seed id, e.g. 'sci-001', or 'cli-<sha1 8>'
  question: text().notNull().unique(),
  category: text().notNull(),
  source: text({ enum: TOPIC_SOURCES }).notNull(),
  status: text({ enum: TOPIC_STATUSES }).notNull(),
  rejectReason: text(),
  jobId: text(),
  updatedAt: text().notNull(),
});

export const jobs = sqliteTable('jobs', {
  id: text().primaryKey(),
  topicId: text(),
  dir: text().notNull(),
  status: text({ enum: JOB_STATUSES }).notNull(),
  error: text(),
  createdAt: text().notNull(),
  updatedAt: text().notNull(),
});

export const jobStages = sqliteTable(
  'job_stages',
  {
    jobId: text().notNull(),
    stage: text().notNull(),
    status: text({ enum: ['running', 'done'] }).notNull(),
    artifactPath: text(),
    sha256: text(),
    provider: text(),
    model: text(),
    promptVersion: text(),
    /** WR-04: sha256 of the stage's upstream input; a cached row is reused only when it matches. */
    inputSha: text(),
    /** Optional JSON with stage facts (word counts, lint warnings, costs). */
    meta: text(),
    startedAt: text(),
    finishedAt: text(),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.stage] })],
);

/** CONT-06 / D-07: the variation picked for each job (one row per job; the latest topic attempt wins). */
export const jobVariations = sqliteTable('job_variations', {
  jobId: text().primaryKey(),
  topicId: text().notNull(),
  structure: text().notNull(),
  hookStyle: text().notNull(),
  analogyWorld: text().notNull(),
  /** AUD-04 (plan 02-04): the music bed used, so the same track never repeats back to back. */
  musicTrackId: text(),
  createdAt: text().notNull(),
});

export const uploads = sqliteTable(
  'uploads',
  {
    jobId: text().notNull(),
    platform: text().notNull(),
    status: text({ enum: UPLOAD_STATUSES }).notNull(),
    remoteId: text(),
    url: text(),
    privacyRequested: text(),
    privacyReported: text(),
    madeForKidsReported: integer({ mode: 'boolean' }),
    attempts: integer().notNull().default(0),
    lastError: text(),
    updatedAt: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.platform] })],
);

export const oauthTokens = sqliteTable(
  'oauth_tokens',
  {
    platform: text().notNull(),
    accountId: text().notNull(),
    ciphertext: text().notNull(),
    keyVersion: text().notNull(),
    scopes: text(),
    updatedAt: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.platform, t.accountId] })],
);

export type TopicStatus = (typeof TOPIC_STATUSES)[number];
export type JobStatus = (typeof JOB_STATUSES)[number];
export type UploadStatus = (typeof UPLOAD_STATUSES)[number];
export type TopicRow = typeof topics.$inferSelect;
export type JobRow = typeof jobs.$inferSelect;
export type JobStageRow = typeof jobStages.$inferSelect;
export type UploadRow = typeof uploads.$inferSelect;
export type JobVariationRow = typeof jobVariations.$inferSelect;
export type OauthTokenRow = typeof oauthTokens.$inferSelect;
