import { access, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  StaticFileNameSchema,
  cutawayShowMs,
  type AppConfig,
  type Clip,
  type Cutaway,
  type StockCandidate,
  type StockFrame,
  type StockSource,
} from '@eli5/core';
import { z } from 'zod';
import { StockError } from '../adapters/stock/common.js';
import { downloadClip, type DownloadDeps } from '../adapters/stock/download.js';
import { FAKE_STOCK_DIR } from '../adapters/stock/fake.js';
import { probeVideoCodec, transcodeClip } from '../audio/ffmpeg.js';
import type { Deps } from '../container.js';
import type { Logger } from '../logger.js';
import { sha256File, sha256Json } from '../orchestrator/checkpoint.js';
import { rankClips } from './stock-rank.js';

/**
 * VID-03 (reworded by D-07) / D-08..D-11: the stock stage. For each script-selected cutaway beat it
 * searches the sources in order (Pexels then Pixabay; fake in tests), takes the best ranked clip,
 * downloads it under the guards of download.ts, checks the codec with ffprobe, re-encodes it to a
 * card-sized H.264 file in <jobDir>/public/clips/<beatId>.mp4 and records attribution in stock_clips.
 * D-10: any failure for a beat skips that cutaway with a warning (the beat plays its animated scene);
 * missing footage never blocks a video. No remote URL ever reaches the composition (T-03-30, T-03-32).
 */

/** Card pixel sizes per frame (the composition draws the card at this size). */
export const CARD_SIZE: Record<StockFrame, { width: number; height: number }> = {
  phone: { width: 540, height: 960 },
  window: { width: 720, height: 540 },
  polaroid: { width: 720, height: 720 },
};

/** Beat ids become file names: only short plain ids are accepted (T-03-32). */
const SAFE_BEAT_ID = /^[A-Za-z0-9_-]{1,32}$/;

export const StockClipSchema = z.object({
  beatId: z.string(),
  /** Relative to the job's public dir, always clips/<beatId>.mp4. */
  file: StaticFileNameSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  frame: z.enum(['phone', 'window', 'polaroid']),
  label: z.string(),
  /** How long the card shows from the start of its beat (ms). */
  showMs: z.number().positive(),
  provider: z.string(),
  author: z.string(),
  pageUrl: z.string(),
});
export type StockClip = z.infer<typeof StockClipSchema>;

export const StockArtifactSchema = z.object({
  clips: z.array(StockClipSchema),
  skipped: z.array(z.object({ beatId: z.string(), reason: z.string() })),
});
export type StockArtifact = z.infer<typeof StockArtifactSchema>;

export interface FetchCutawaysInput {
  jobId: string;
  jobDir: string;
  script: { beats: ReadonlyArray<{ id: string; cutaway: Cutaway | null }> };
  /** Beat time ranges (beatRanges from @eli5/core); the card time comes from the beat length. */
  beatRanges: ReadonlyArray<{ beatId: string; startMs: number; endMs: number }>;
  /** Ranking tie-break seed (the job id), so a resume ranks the same way. */
  seed: string;
  logger: Logger;
  /** Test hook: injected fetch for the downloader. */
  download?: Pick<DownloadDeps, 'fetch' | 'retryMinTimeoutMs'>;
}

export type FetchCutawaysDeps = Pick<Deps, 'stock' | 'repo' | 'notifier'> & { config: Pick<AppConfig, 'stock' | 'paths'> };

const exists = (f: string): Promise<boolean> =>
  access(f).then(
    () => true,
    () => false,
  );

/** WR-04 input of the stock stage: different cutaways or stock settings re-fetch. */
export function stockInputSha(script: FetchCutawaysInput['script'], stock: AppConfig['stock']): string {
  return sha256Json({ cutaways: script.beats.map((b) => b.cutaway), stock });
}

/** A cached stock artifact is reused only while every clip file is still on disk. */
export async function stockArtifactValid(jobDir: string, artifact: StockArtifact): Promise<boolean> {
  for (const c of artifact.clips) if (!(await exists(path.join(jobDir, 'public', c.file)))) return false;
  return true;
}

/** props.clips: beat id -> the card the composition draws. */
export function clipsForProps(artifact: StockArtifact): Record<string, Clip> {
  return Object.fromEntries(
    artifact.clips.map((c) => [c.beatId, { file: c.file, width: c.width, height: c.height, frame: c.frame, label: c.label, showMs: c.showMs }]),
  );
}

/** Short, key-free reason for logs and alerts (StockError messages are already redacted). */
function reasonOf(e: unknown): string {
  if (e instanceof StockError) return e.message.slice(0, 300);
  return ((e as Error)?.message ?? String(e)).replace(/https?:\/\/\S+/g, '<url>').slice(0, 300);
}

async function searchAll(sources: readonly StockSource[], query: string, frame: StockFrame, needSec: number, log: Logger) {
  const all: StockCandidate[] = [];
  const errors: string[] = [];
  for (const src of sources) {
    try {
      all.push(...(await src.search(query, { frame, minSec: needSec })));
    } catch (e) {
      const reason = reasonOf(e);
      errors.push(`${src.provider}: ${reason}`);
      log.warn({ stage: 'stock', provider: src.provider, error: reason }, 'stock search failed for one source');
    }
  }
  return { all, errors };
}

export async function fetchCutaways(deps: FetchCutawaysDeps, input: FetchCutawaysInput): Promise<StockArtifact> {
  const { jobId, jobDir, script, seed, logger: log } = input;
  const cfg = deps.config.stock;
  const clips: StockClip[] = [];
  const skipped: StockArtifact['skipped'] = [];
  const clipsDir = path.join(jobDir, 'public', 'clips');
  const tmpDir = path.join(jobDir, 'stock-tmp');

  // WR-05 / D-10: stock.provider off gives no sources. Skip every cutaway quietly (one info log, no alert,
  // no dirs); the beats play their animated scenes.
  if (deps.stock.length === 0) {
    log.info({ stage: 'stock' }, 'stock disabled (stock.provider off); cutaways play their animated scenes');
    return {
      clips,
      skipped: script.beats.filter((b) => b.cutaway).map((b) => ({ beatId: b.id, reason: 'stock.provider off' })),
    };
  }

  for (const beat of script.beats) {
    const cutaway = beat.cutaway;
    if (!cutaway) continue;
    try {
      if (!SAFE_BEAT_ID.test(beat.id)) throw new Error('beat id is not a safe file name');
      const range = input.beatRanges.find((r) => r.beatId === beat.id);
      if (!range) throw new Error('beat has no time range');
      const showMs = Math.floor(cutawayShowMs(range.endMs - range.startMs, cfg.maxCutawaySec * 1000, cfg.maxCutawayShare));
      if (showMs < 500) throw new Error(`beat too short for a cutaway (${showMs} ms)`);
      const needSec = Math.ceil(showMs / 100) / 10;

      const { all, errors } = await searchAll(deps.stock, cutaway.stockQuery, cutaway.frame, needSec, log);
      const ranked = rankClips(all, { frame: cutaway.frame, needSec, maxBytes: cfg.maxDownloadBytes }, `${seed}:${beat.id}`);
      const best = ranked[0];
      if (!best) {
        throw new Error(`no acceptable clip for "${cutaway.stockQuery}" (${all.length} candidates${errors.length ? `; ${errors.join('; ')}` : ''})`);
      }

      const { candidate, rendition } = best;
      await mkdir(tmpDir, { recursive: true });
      const downloaded = path.join(tmpDir, `${beat.id}.download`);
      const localFileRoot = candidate.provider === 'fake' ? path.join(deps.config.paths.runsDir, FAKE_STOCK_DIR) : undefined;
      try {
        await downloadClip(rendition.url, downloaded, cfg, { ...input.download, ...(localFileRoot ? { localFileRoot } : {}) });
        await probeVideoCodec(downloaded);
        const size = CARD_SIZE[cutaway.frame];
        await mkdir(clipsDir, { recursive: true });
        const out = path.join(clipsDir, `${beat.id}.mp4`);
        await transcodeClip(downloaded, out, { ...size, seconds: needSec });
        const fileSha256 = await sha256File(out);
        await deps.repo.stockClips.record({
          jobId,
          beatId: beat.id,
          provider: candidate.provider,
          providerId: candidate.providerId,
          pageUrl: candidate.pageUrl,
          author: candidate.author,
          authorUrl: candidate.authorUrl,
          license: candidate.license,
          query: cutaway.stockQuery,
          downloadedAt: new Date().toISOString(),
          fileSha256,
        });
        clips.push({
          beatId: beat.id,
          file: `clips/${beat.id}.mp4`,
          ...size,
          frame: cutaway.frame,
          label: cutaway.label,
          showMs,
          provider: candidate.provider,
          author: candidate.author,
          pageUrl: candidate.pageUrl,
        });
        log.info({ stage: 'stock', beatId: beat.id, provider: candidate.provider, providerId: candidate.providerId, showMs }, 'cutaway clip ready');
      } finally {
        await rm(downloaded, { force: true });
        await rm(`${downloaded}.tmp`, { force: true });
      }
    } catch (e) {
      const reason = reasonOf(e);
      skipped.push({ beatId: beat.id, reason });
      log.warn({ stage: 'stock', beatId: beat.id, error: reason }, 'cutaway skipped; the beat plays its animated scene');
      await deps.notifier.alert({
        level: 'warn',
        stage: 'stock',
        jobId,
        message: `cutaway on ${beat.id} skipped (${reason}); the beat plays its animated scene`.slice(0, 1000),
      });
    }
  }
  await rm(tmpDir, { recursive: true, force: true });
  return { clips, skipped };
}
