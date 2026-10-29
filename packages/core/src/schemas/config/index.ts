import { z } from 'zod';
import { ThemeSchema } from '../render-props.js';
import { LlmConfigSchema } from './llm.js';
import { TopicsConfigSchema } from './topics.js';
import { TtsConfigSchema } from './tts.js';

export * from './llm.js';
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
});

/** D-14: 1600 ms window plus a 3-5 word fix-up pass. */
export const CaptionPagingConfigSchema = z.object({
  windowMs: z.number().positive().default(1600),
  minWords: z.number().int().positive().default(3),
  maxWords: z.number().int().positive().default(5),
});

export const RenderConfigSchema = z.object({
  fps: z.number().int().positive().default(30),
  tailMs: z.number().nonnegative().default(1200),
  theme: ThemeSchema.prefault({}),
  captions: CaptionPagingConfigSchema.prefault({}),
});

export const AppConfigSchema = z.object({
  channel: ChannelConfigSchema.prefault({}),
  paths: PathsConfigSchema.prefault({}),
  topics: TopicsConfigSchema.prefault({ provider: 'fake' }),
  llm: LlmConfigSchema.prefault({ provider: 'fake' }),
  tts: TtsConfigSchema.prefault({ provider: 'fake' }),
  render: RenderConfigSchema.prefault({}),
});
export type AppConfig = z.infer<typeof AppConfigSchema>;
