import type { PublishMetadata, Topic } from '@eli5/core';
import type { JobStageRow, JobVariationRow, VideoLogRow } from '../db/schema.js';
import type { FactCheckStats } from '../orchestrator/topic-loop.js';

/** USD per million tokens for one model (llm.pricing in config, D-19). */
export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
}
export type Pricing = Readonly<Record<string, ModelPrice>>;

/** D-19: per-video cost ESTIMATE (pricing from config, never a bill). */
export interface CostEstimate {
  totalUsd: number;
  llmUsd: number;
  ttsUsd: number;
  /** LLM spend per model id. */
  byModel: Record<string, number>;
  /** Model ids that reported usage but have no price in config (counted as 0). */
  unpriced: string[];
}

/** 6 decimal places: haiku calls cost fractions of a cent, so 2 dp would hide them. */
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

function parseMeta(text: string | null | undefined): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const v = JSON.parse(text) as unknown;
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function readUsage(meta: Record<string, unknown> | null): { inputTokens: number; outputTokens: number } | null {
  const u = meta?.usage as { inputTokens?: unknown; outputTokens?: unknown } | undefined;
  if (!u || typeof u !== 'object') return null;
  const inputTokens = typeof u.inputTokens === 'number' && Number.isFinite(u.inputTokens) ? u.inputTokens : 0;
  const outputTokens = typeof u.outputTokens === 'number' && Number.isFinite(u.outputTokens) ? u.outputTokens : 0;
  return { inputTokens, outputTokens };
}

/**
 * D-19 / OPS-06: estimate a job's spend from its stage rows. LLM cost = usage (meta.usage on script.*,
 * factcheck.* and lint-revision script stages, any stage that recorded it) x the model's configured price;
 * TTS cost = meta.estimatedCostUsd of every tts.* stage. Every attempt counts: it was paid for.
 */
export function estimateCost(stageRows: ReadonlyArray<Pick<JobStageRow, 'stage' | 'model' | 'meta'>>, pricing: Pricing): CostEstimate {
  const byModel: Record<string, number> = {};
  const unpriced = new Set<string>();
  let llmUsd = 0;
  let ttsUsd = 0;
  for (const row of stageRows) {
    const meta = parseMeta(row.meta);
    if (row.stage.startsWith('tts.')) {
      const c = meta?.estimatedCostUsd;
      if (typeof c === 'number' && Number.isFinite(c) && c > 0) ttsUsd += c;
      continue;
    }
    const usage = readUsage(meta);
    if (!usage) continue;
    const model = row.model ?? 'unknown';
    const price = Object.hasOwn(pricing, model) ? pricing[model] : undefined;
    if (!price) {
      unpriced.add(model);
      byModel[model] = byModel[model] ?? 0;
      continue;
    }
    const usd = (usage.inputTokens / 1e6) * price.inputPerMTok + (usage.outputTokens / 1e6) * price.outputPerMTok;
    byModel[model] = (byModel[model] ?? 0) + usd;
    llmUsd += usd;
  }
  for (const k of Object.keys(byModel)) byModel[k] = round6(byModel[k]!);
  return { totalUsd: round6(llmUsd + ttsUsd), llmUsd: round6(llmUsd), ttsUsd: round6(ttsUsd), byModel, unpriced: [...unpriced].sort() };
}

export interface BuildVideoLogInput {
  jobId: string;
  topic: Pick<Topic, 'id' | 'question' | 'category'>;
  variation: Pick<JobVariationRow, 'structure' | 'hookStyle' | 'analogyWorld' | 'style'> | null;
  /** The winning take's provider and voice (falls back to the config when absent). */
  tts: { provider: string; voice: string | null } | null;
  stageRows: ReadonlyArray<Pick<JobStageRow, 'stage' | 'model' | 'meta'>>;
  pricing: Pricing;
  factCheck: FactCheckStats | null;
  /** Final narration length (the winning speed stage). */
  durationMs: number | null;
  metadata: PublishMetadata;
  videoSha256: string | null;
  artifactRunId: string | null;
  now: Date;
}

/**
 * D-19: the video_log row for a job (content metadata, counts, cost, hashes and run id only; no request
 * objects, keys or tokens, T-04-07-03). createdAt is kept by the repo upsert on an existing row.
 */
export function buildVideoLogRow(x: BuildVideoLogInput): VideoLogRow {
  const cost = estimateCost(x.stageRows, x.pricing);
  const ts = x.now.toISOString();
  return {
    jobId: x.jobId,
    topicId: x.topic.id,
    question: x.topic.question,
    category: x.topic.category,
    hookStyle: x.variation?.hookStyle ?? null,
    structure: x.variation?.structure ?? null,
    analogyWorld: x.variation?.analogyWorld ?? null,
    voice: x.tts?.voice ?? null,
    ttsProvider: x.tts?.provider ?? null,
    styleJson: x.variation?.style ?? null,
    durationMs: x.durationMs === null ? null : Math.round(x.durationMs),
    factcheckClaims: x.factCheck?.claims ?? null,
    factcheckPassing: x.factCheck?.passing ?? null,
    factcheckAttempt: x.factCheck?.attempt ?? null,
    costUsd: cost.totalUsd,
    costBreakdownJson: JSON.stringify(cost),
    title: x.metadata.title,
    description: x.metadata.description,
    tagsJson: JSON.stringify(x.metadata.tags),
    videoSha256: x.videoSha256,
    artifactRunId: x.artifactRunId,
    createdAt: ts,
    updatedAt: ts,
  };
}
