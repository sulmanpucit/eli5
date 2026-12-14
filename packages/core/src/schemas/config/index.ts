import { z } from 'zod';
import { AudioConfigSchema } from './audio.js';
import { LlmConfigSchema } from './llm.js';
import { HeartbeatConfigSchema, ReconcileConfigSchema, ScheduleConfigSchema } from './ops.js';
import { PublisherConfigSchema } from './publisher.js';
import { StockConfigSchema } from './stock.js';
import { TopicsConfigSchema } from './topics.js';
import { TtsConfigSchema } from './tts.js';

export * from './audio.js';
export * from './llm.js';
export * from './ops.js';
export * from './publisher.js';
export * from './stock.js';
export * from './topics.js';
export * from './tts.js';

/** D-01: the channel name is a placeholder config value; nothing hard-codes it. */
export const ChannelConfigSchema = z.object({
  name: z.string().min(1).default('ELI5 Channel (placeholder)'),
});

/** Repo-relative paths; the pipeline's loadConfig resolves them to absolute paths against the repo root. */
export const PathsConfigSchema = z.object({
  runsDir: z.string().default('runs'),
  seedsFile: z.string().default('seeds/seeds.json'),
  promptsDir: z.string().default('config/prompts'),
  /** CONT-06: structure / hook style / analogy world catalogs. */
  variationFile: z.string().default('config/variation.yaml'),
  /** VID-04 / D-15: palette, caption style, setting, prop and camera pools. */
  styleFile: z.string().default('config/style.yaml'),
  /** D-15: the owner's YouTube Audio Library tracks (manifest files must live here). */
  musicDir: z.string().default('music'),
});

/** AUD-04 / D-15: music bed source. 'fake' (default) needs no committed tracks (FND-01). */
export const MusicConfigSchema = z.object({
  provider: z.enum(['library', 'fake']).default('fake'),
  manifest: z.string().default('music/manifest.json'),
});
export type MusicConfig = z.infer<typeof MusicConfigSchema>;

/**
 * WR-10 / D-22: the caption paging the composition draws with. 'sentence' (D-22, the renderer's paging
 * since Phase 2) breaks at sentence/clause ends, maxWords or windowMs; 'window' is the D-14 3-5 word window.
 */
export const CaptionPagingConfigSchema = z.object({
  mode: z.enum(['window', 'sentence']).default('sentence'),
  windowMs: z.number().positive().default(1400),
  minWords: z.number().int().positive().default(3),
  maxWords: z.number().int().positive().default(5),
});

/** x264 presets accepted by Remotion's renderMedia. */
export const X264_PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow', 'placebo'] as const;

/**
 * D-03 / RESEARCH Pattern 9: render settings. gl 'auto' = angle on macOS, swangle elsewhere (three.js
 * renders blank with the default gl, Pitfall 4). jpeg frames and concurrency 2 follow the spike-A perf rules.
 */
export const RenderConfigSchema = z.object({
  fps: z.number().int().positive().default(30),
  tailMs: z.number().nonnegative().default(1200),
  captions: CaptionPagingConfigSchema.prefault({}),
  gl: z.enum(['auto', 'swangle', 'angle']).default('auto'),
  /** ELI5_RENDER_CONCURRENCY arrives as a string; it is coerced. */
  concurrency: z.coerce.number().int().positive().default(2),
  x264Preset: z.enum(X264_PRESETS).default('medium'),
  jpegQuality: z.number().int().min(1).max(100).default(80),
  /** Device pixel ratio of the full-frame 3D canvas (03-04). */
  threeDpr: z.number().positive().max(2).default(0.75),
});
export type RenderConfig = z.infer<typeof RenderConfigSchema>;

/**
 * FND-04: libSQL state. A relative `file:` URL is resolved against the repo root by loadConfig.
 * TURSO_DATABASE_URL + TURSO_AUTH_TOKEN select Turso (env only, never committed).
 */
export const DbConfigSchema = z.object({
  url: z.string().min(1).default('file:./.data/state.db'),
  authToken: z.string().min(1).optional(),
});

/**
 * D-08 / AUD-03: final video length window, the voiceover target and the measured Chris pace
 * (2.80 words/s at factor 1.00, fal v4). Word targets are derived in code (targetWordRange).
 */
export const DurationConfigSchema = z.object({
  windowMs: z.tuple([z.number().positive(), z.number().positive()]).default([62000, 88000]),
  targetSec: z.tuple([z.number().positive(), z.number().positive()]).default([70, 78]),
  wordsPerSec: z.number().positive().default(2.8),
  lengthRevisions: z.number().int().nonnegative().default(1),
});
export type DurationConfig = z.infer<typeof DurationConfigSchema>;

/** Run-level controls. D-10: one revision per topic. D-11: at most 3 topics per run. */
export const PipelineConfigSchema = z.object({
  /** FND-06: render everything, never call a publisher. ELI5_DRY_RUN / --dry-run also enable it. */
  dryRun: z.boolean().default(false),
  /** WR-05: allow fake topics/llm/tts/music/stock with a real publisher (testing only; never set for the daily run). */
  allowFakeContent: z.boolean().default(false),
  maxTopicsPerRun: z.number().int().positive().default(3),
  maxRevisions: z.number().int().nonnegative().default(1),
  /** D-06: writer revisions driven by lint feedback before the fact-check (no verifier cost). */
  maxLintRevisions: z.number().int().nonnegative().default(2),
  /** D-12/D-13 (T-02-10): candidates the dedupe/safety gate may look at per run (passing ones included). */
  maxCandidatesPerRun: z.number().int().positive().default(10),
  duration: DurationConfigSchema.prefault({}),
});

/**
 * VID-06 / D-18 (RESEARCH Pattern 7): QA gate thresholds, calibrated on the Phase 2 live job
 * (j_20261203095426_0ee289: no black, only the 2.03 s end-tail freeze, drift median 37 ms).
 */
export const QaConfigSchema = z.object({
  durationSec: z.tuple([z.number().positive(), z.number().positive()]).default([62, 88]),
  lufsTarget: z.number().default(-14),
  lufsTolerance: z.number().positive().default(0.5),
  maxTruePeakDb: z.number().default(-1.5),
  /** blackdetect: pix_th 0.05 so dark palettes (#0B1026) are not black (Pitfall 1). */
  black: z
    .object({
      minSec: z.number().positive().default(0.5),
      pixTh: z.number().min(0).max(1).default(0.05),
      picTh: z.number().min(0).max(1).default(0.98),
    })
    .prefault({}),
  /** freezedetect; freezes starting after the last caption ends are the end tail (Pitfall 2). */
  freeze: z
    .object({
      noise: z.number().positive().default(0.001),
      minSec: z.number().positive().default(2),
    })
    .prefault({}),
  /** silencedetect on the voice-only render. */
  deadAir: z
    .object({
      noiseDb: z.number().negative().default(-40),
      maxSec: z.number().positive().default(1.5),
      maxLeadSec: z.number().nonnegative().default(0.5),
    })
    .prefault({}),
  drift: z
    .object({
      noiseDb: z.number().negative().default(-35),
      minSilenceSec: z.number().positive().default(0.25),
      maxMedianMs: z.number().positive().default(120),
      maxP90Ms: z.number().positive().default(250),
      maxTrendMs: z.number().positive().default(150),
      maxEndMs: z.number().positive().default(400),
      minOnsets: z.number().int().positive().default(10),
    })
    .prefault({}),
  /** D-17: after this many qa_failed jobs a topic is parked (rejected 'qa_parked') instead of handed back. */
  maxQaFailuresPerTopic: z.number().int().positive().default(2),
});
export type QaConfig = z.infer<typeof QaConfigSchema>;

/** FND-06: publishing.enabled false is the config form of the kill switch (ELI5_KILL_SWITCH=1 is the env form). */
export const PublishingConfigSchema = z.object({
  enabled: z.boolean().default(true),
  /**
   * PUB-07 / D-20: per-platform switch; the global kill switch is still `enabled` / ELI5_KILL_SWITCH.
   * TikTok, Instagram and Facebook stay false until their Phase 6 adapters exist (enabling one fails closed).
   */
  platforms: z
    .object({
      youtube: z.boolean().default(true),
      tiktok: z.boolean().default(false),
      instagram: z.boolean().default(false),
      facebook: z.boolean().default(false),
    })
    .prefault({}),
});

export const AppConfigSchema = z.object({
  db: DbConfigSchema.prefault({}),
  channel: ChannelConfigSchema.prefault({}),
  paths: PathsConfigSchema.prefault({}),
  topics: TopicsConfigSchema.prefault({ provider: 'fake' }),
  llm: LlmConfigSchema.prefault({ provider: 'fake' }),
  tts: TtsConfigSchema.prefault({ provider: 'fake' }),
  render: RenderConfigSchema.prefault({}),
  audio: AudioConfigSchema.prefault({}),
  music: MusicConfigSchema.prefault({}),
  stock: StockConfigSchema.prefault({}),
  publisher: PublisherConfigSchema.prefault({}),
  pipeline: PipelineConfigSchema.prefault({}),
  publishing: PublishingConfigSchema.prefault({}),
  qa: QaConfigSchema.prefault({}),
  /** PUB-05 / D-01 / D-04 / D-05: interrupted-upload reconcile (autoReupload off until plan 04-11). */
  reconcile: ReconcileConfigSchema.prefault({}),
  /** OPS-01 / OPS-02 (D-07..D-11, WR-02): publish slots, catch-up windows, ramp and the pipeline lease. */
  schedule: ScheduleConfigSchema.prefault({}),
  /** OPS-04 / D-15: the heartbeat cron's silence, throttle and stale-run thresholds. */
  heartbeat: HeartbeatConfigSchema.prefault({}),
});
export type AppConfig = z.infer<typeof AppConfigSchema>;
