import { integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

// FND-04 state. Timestamps are ISO-8601 strings (UTC).

export const TOPIC_STATUSES = ['new', 'in_progress', 'used', 'rejected', 'duplicate'] as const;
export const PAIR_VERDICTS = ['same', 'different'] as const;
export const TOPIC_SOURCES = ['seed', 'cli', 'fake'] as const;
export const JOB_STATUSES = [
  'running',
  'rendered',
  'published',
  'dry_run_complete',
  'blocked_kill_switch',
  'failed',
  'exhausted',
  /** VID-06 / D-17: the QA gate blocked the upload after its one free retry. */
  'qa_failed',
  /**
   * CR-02: the publish outcome is unknown (a crash between 'uploading' and 'posted'); terminal, never resumed
   * or re-published automatically; the owner checks the channel and clears it with `pnpm eli5 job abandon <id>`.
   */
  'needs_attention',
  /**
   * D-01/D-16: rendered, publish outcome unknown or failed; reconciled by the next run or `upload retry`;
   * never picked up by findRunning.
   */
  'upload_pending',
] as const;
/**
 * CR-02/CR-03 (03-14): the publish mode a job was created under. Only 'publish' (and 'publish_fake_content'
 * under pipeline.allowFakeContent) jobs may be resumed by a real publishing run (WR-12). Null on rows created
 * before 0004 (treated as not resumable by a publishing run).
 */
export const JOB_RUN_MODES = ['publish', 'publish_fake_content', 'dry_run', 'fake_publisher'] as const;
/** VID-05 / D-19: custom thumbnail outcome per upload. */
export const THUMBNAIL_STATUSES = ['set', 'unsupported', 'pending', 'failed'] as const;
export const UPLOAD_STATUSES = [
  'pending',
  'uploading',
  'posted',
  'failed',
  'skipped_dry_run',
  'blocked_kill_switch',
  /**
   * CR-02 / D-01: a previous publish attempt never recorded its result (process killed mid-publish, ambiguous
   * error). Reconciled per D-01: looked up on the platform first; re-uploaded at most once (D-05) only when
   * clearly missing (D-04) and reconcile.autoReupload is on.
   */
  'interrupted',
] as const;

export const topics = sqliteTable('topics', {
  id: text().primaryKey(), // seed id, e.g. 'sci-001', or 'cli-<sha1 8>'
  question: text().notNull().unique(),
  category: text().notNull(),
  source: text({ enum: TOPIC_SOURCES }).notNull(),
  status: text({ enum: TOPIC_STATUSES }).notNull(),
  rejectReason: text(),
  jobId: text(),
  /** CONT-02 / D-13: cached safety verdict ('ok' or a SafetyCategory), so each topic is classified once. */
  safety: text(),
  safetyReason: text(),
  /** D-12: the used/queued topic this one duplicates (status 'duplicate'). */
  duplicateOf: text(),
  updatedAt: text().notNull(),
});

/** D-12: cached grey-band tie-break verdicts, keyed by topic id pair with a < b. */
export const topicPairs = sqliteTable(
  'topic_pairs',
  {
    a: text().notNull(),
    b: text().notNull(),
    verdict: text({ enum: PAIR_VERDICTS }).notNull(),
    reason: text(),
    updatedAt: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.a, t.b] })],
);

export const jobs = sqliteTable('jobs', {
  id: text().primaryKey(),
  topicId: text(),
  dir: text().notNull(),
  status: text({ enum: JOB_STATUSES }).notNull(),
  error: text(),
  /** CR-03: automatic resumes by findRunning (not --job); capped in openJob. */
  resumeAttempts: integer().notNull().default(0),
  /** CR-02/CR-03: the run mode that created the job (see JOB_RUN_MODES); null for rows created before 0004. */
  runMode: text({ enum: JOB_RUN_MODES }),
  /** D-16 / OPS-05: GitHub Actions run id that uploaded the video-<jobId> artifact. */
  artifactRunId: text(),
  /** D-16 / OPS-05: the artifact name (video-<jobId>). */
  artifactName: text(),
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
  /** VID-04 / D-14: the resolved visual style of the job as JSON (parsed by the caller). */
  style: text(),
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
    /** VID-05 / D-19: custom thumbnail status; null when no thumbnail was attempted. */
    thumbnail: text({ enum: THUMBNAIL_STATUSES }),
    /** D-04 / D-06: ISO time the latest publish attempt started (persisted with 'uploading'). */
    attemptStartedAt: text(),
    /** D-04: ISO time the platform lookup first found the video missing (null until then; reset per attempt). */
    reconcileFirstMissingAt: text(),
    /** D-04: ISO time of the latest platform lookup. */
    reconcileCheckedAt: text(),
    /** D-08: the scheduled go-live time sent to the platform (null when none). */
    publishAt: text(),
    /** D-21 / PUB-06: JSON of the non-secret request fields actually sent (AI disclosure etc.). */
    sentJson: text(),
    updatedAt: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.platform] })],
);

/** VID-03 / D-11: attribution record for every stock clip used in a job (one per cutaway beat). */
export const stockClips = sqliteTable(
  'stock_clips',
  {
    jobId: text().notNull(),
    beatId: text().notNull(),
    provider: text().notNull(),
    providerId: text().notNull(),
    pageUrl: text().notNull(),
    author: text(),
    authorUrl: text(),
    license: text().notNull(),
    query: text().notNull(),
    downloadedAt: text().notNull(),
    fileSha256: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.beatId] })],
);

/** VID-03 / D-09: stock search responses cached for 24 h (Pixabay terms), keyed by normalized query. */
export const stockSearchCache = sqliteTable(
  'stock_search_cache',
  {
    provider: text().notNull(),
    queryNorm: text().notNull(),
    responseJson: text().notNull(),
    fetchedAt: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.queryNorm] })],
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

/** OPS-01 / OPS-02: the lifecycle of one daily publish slot. */
export const SLOT_STATUSES = ['planned', 'running', 'scheduled', 'published', 'failed', 'skipped', 'inactive', 'blocked'] as const;

/** OPS-01 / OPS-02: one row per daily slot (date + index), the job serving it and its go-live time. */
export const slots = sqliteTable(
  'slots',
  {
    slotDate: text().notNull(),
    slotIndex: integer().notNull(),
    goLiveAt: text().notNull(),
    status: text({ enum: SLOT_STATUSES }).notNull(),
    jobId: text(),
    attempts: integer().notNull().default(0),
    lastError: text(),
    updatedAt: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.slotDate, t.slotIndex] })],
);

/** OPS-01 / OPS-04: one row per pipeline invocation (scheduled, catch-up, retry, heartbeat...). */
export const pipelineRuns = sqliteTable('pipeline_runs', {
  id: text().primaryKey(),
  kind: text().notNull(),
  trigger: text(),
  slotDate: text(),
  slotIndex: integer(),
  jobId: text(),
  outcome: text(),
  runUrl: text(),
  startedAt: text().notNull(),
  finishedAt: text(),
});

/** OPS-02 / OPS-04 / WR-02: small key/value operational state (ramp, heartbeat throttle, pipeline lock). */
export const opsState = sqliteTable('ops_state', {
  key: text().primaryKey(),
  /** JSON. */
  value: text().notNull(),
  updatedAt: text().notNull(),
});

/** OPS-06: per-video metadata log (written at the metadata step, updated after upload). */
export const videoLog = sqliteTable('video_log', {
  jobId: text().primaryKey(),
  topicId: text(),
  question: text(),
  category: text(),
  hookStyle: text(),
  structure: text(),
  analogyWorld: text(),
  voice: text(),
  ttsProvider: text(),
  styleJson: text(),
  durationMs: integer(),
  factcheckClaims: integer(),
  factcheckPassing: integer(),
  factcheckAttempt: integer(),
  costUsd: real(),
  costBreakdownJson: text(),
  title: text(),
  description: text(),
  tagsJson: text(),
  videoSha256: text(),
  artifactRunId: text(),
  createdAt: text().notNull(),
  updatedAt: text().notNull(),
});

export type TopicStatus = (typeof TOPIC_STATUSES)[number];
export type PairVerdict = (typeof PAIR_VERDICTS)[number];
export type JobStatus = (typeof JOB_STATUSES)[number];
export type JobRunMode = (typeof JOB_RUN_MODES)[number];
export type UploadStatus = (typeof UPLOAD_STATUSES)[number];
export type TopicRow = typeof topics.$inferSelect;
export type JobRow = typeof jobs.$inferSelect;
export type JobStageRow = typeof jobStages.$inferSelect;
export type UploadRow = typeof uploads.$inferSelect;
export type JobVariationRow = typeof jobVariations.$inferSelect;
export type OauthTokenRow = typeof oauthTokens.$inferSelect;
export type ThumbnailStatus = (typeof THUMBNAIL_STATUSES)[number];
export type StockClipRow = typeof stockClips.$inferSelect;
export type StockSearchCacheRow = typeof stockSearchCache.$inferSelect;
export type SlotStatus = (typeof SLOT_STATUSES)[number];
export type SlotRow = typeof slots.$inferSelect;
export type PipelineRunRow = typeof pipelineRuns.$inferSelect;
export type OpsStateRow = typeof opsState.$inferSelect;
export type VideoLogRow = typeof videoLog.$inferSelect;
