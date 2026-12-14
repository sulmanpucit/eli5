import type { Notifier, PublishMetadata, Topic } from '@eli5/core';
import type { Repo, VideoLogEntry } from '../db/repo.js';
import type { JobStageRow, JobVariationRow, UploadRow, VideoLogRow } from '../db/schema.js';
import type { Logger } from '../logger.js';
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

/** The upload fields the short form needs. */
export type ShortUpload = Pick<UploadRow, 'status' | 'url' | 'publishAt'>;

export interface FormatShortOptions {
  /** Include the URL as the last line (default true). The Telegram alert passes it as event.url instead. */
  includeUrl?: boolean;
  /** Used when there is no video_log row (the title-only form). */
  title?: string | null;
}

/** '$0.42' at 10 cents and above, '$0.0123' below (haiku runs cost fractions of a cent). */
export function formatUsd(usd: number): string {
  return `$${usd >= 0.1 ? usd.toFixed(2) : usd.toFixed(4)}`;
}

/** HH:MM UTC of an ISO time, or the raw text when it does not parse. */
function hhmmUtc(iso: string): string {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? iso : `${t.toISOString().slice(11, 16)} UTC`;
}

function headline(upload: ShortUpload | null): string {
  if (!upload) return 'Not uploaded';
  if (upload.status !== 'posted') return `Upload ${upload.status}`;
  return upload.publishAt ? `Scheduled ${hhmmUtc(upload.publishAt)}` : 'Published';
}

/**
 * D-14 / D-19: the short form shared by the success alert and `pnpm eli5 log`. Plain text (the Telegram
 * adapter escapes every value, T-04-07-01):
 *   Scheduled 14:00 UTC — <question>      (or 'Published — <question>')
 *   74s · $0.0123 · fact-check 5/5
 *   <url>
 * Without a video_log row it degrades to the headline with the title, then the URL.
 */
export function formatShort(row: VideoLogRow | null, upload: ShortUpload | null, opts: FormatShortOptions = {}): string {
  const includeUrl = opts.includeUrl ?? true;
  const lines: string[] = [];
  if (row) {
    lines.push(`${headline(upload)} — ${row.question ?? row.title ?? row.jobId}`);
    const dur = row.durationMs === null ? '?s' : `${Math.round(row.durationMs / 1000)}s`;
    const cost = row.costUsd === null ? '$?' : formatUsd(row.costUsd);
    const fc = row.factcheckClaims === null ? 'fact-check ?' : `fact-check ${row.factcheckPassing ?? '?'}/${row.factcheckClaims}`;
    lines.push(`${dur} · ${cost} · ${fc}`);
  } else {
    lines.push(`${headline(upload)} — ${opts.title ? `"${opts.title}"` : '(no video log row)'}`);
  }
  if (includeUrl && upload?.url) lines.push(upload.url);
  return lines.join('\n');
}

export interface NotifyPostedDeps {
  repo: Pick<Repo, 'videoLog'>;
  notifier: Notifier;
  logger?: Logger;
}

/**
 * D-14: the one success message per posted upload (fresh publish or reconcile found). Never throws: a
 * video_log read failure falls back to the title-only form, and the notifier itself never throws.
 * The URL travels as event.url (its own line in Telegram), so the message omits it.
 */
export async function notifyPosted(deps: NotifyPostedDeps, jobId: string, upload: UploadRow, title: string | null = null): Promise<void> {
  try {
    let row: VideoLogRow | null = null;
    try {
      row = await deps.repo.videoLog.get(jobId);
    } catch (e) {
      deps.logger?.warn({ stage: 'upload', error: e instanceof Error ? e.message : String(e) }, 'video log read failed; short alert');
    }
    await deps.notifier.alert({
      level: 'info',
      stage: 'upload',
      kind: upload.publishAt ? 'scheduled' : 'published',
      jobId,
      ...(upload.url ? { url: upload.url } : {}),
      ...(upload.publishAt ? { publishAt: upload.publishAt } : {}),
      message: formatShort(row, upload, { includeUrl: false, title }),
    });
  } catch (e) {
    deps.logger?.warn({ stage: 'upload', error: e instanceof Error ? e.message : String(e) }, 'success alert failed');
  }
}

export const LOG_LAST_DEFAULT = 10;
export const LOG_LAST_MAX = 200;

/** `--last` for `pnpm eli5 log`: default 10, an integer from 1 to 200, else null (exit 64). */
export function parseLogLast(raw: string | undefined): number | null {
  if (raw === undefined) return LOG_LAST_DEFAULT;
  if (!/^\d+$/.test(raw)) return null;
  const n = Number.parseInt(raw, 10);
  return n >= 1 && n <= LOG_LAST_MAX ? n : null;
}

/** The upload the short form shows for a log entry: YouTube first, else the first platform. */
function primaryUpload(entry: VideoLogEntry): ShortUpload | null {
  return entry.uploads.find((u) => u.platform === 'youtube') ?? entry.uploads[0] ?? null;
}

/**
 * D-19: `pnpm eli5 log [--last N] [--json]`. JSON: the newest N entries (newest first) with their uploads;
 * text: one formatShort block per entry (plus the job id), separated by blank lines.
 */
export async function runLogCommand(repo: Pick<Repo, 'videoLog'>, opts: { last: number; json: boolean }): Promise<string> {
  const entries = await repo.videoLog.listRecent(opts.last);
  if (opts.json) return JSON.stringify(entries, null, 2);
  if (entries.length === 0) return '(no videos logged yet)';
  return entries.map((e) => `${formatShort(e, primaryUpload(e))}\njob ${e.jobId}`).join('\n\n');
}
