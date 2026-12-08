import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import type { StockCandidate, StockSource } from '@eli5/core';

const execFileAsync = promisify(execFile);

/** Fixed fake clip: 720x1280 portrait, 30 fps, 8 s of ffmpeg testsrc2 (generated, no licence question). */
export const FAKE_CLIP = { width: 720, height: 1280, fps: 30, durationSec: 8 } as const;
/** Folder under runsDir holding the generated clip (download.ts copies file:// URLs only from here). */
export const FAKE_STOCK_DIR = '_stock-fake';

export interface FakeStockSourceInput {
  /** Absolute runs dir; the clip is written once into <runsDir>/_stock-fake/. */
  runsDir: string;
}

/** One generation per dir at a time (concurrent searches share it). */
const pending = new Map<string, Promise<string>>();

/** Generate the fake clip once (atomic: .tmp.mp4 then rename). execFile with an argument array only. */
async function ensureFakeClip(dir: string): Promise<string> {
  const file = path.join(dir, 'fake-clip.mp4');
  if (existsSync(file)) return file;
  await mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `fake-clip.${process.pid}.tmp.mp4`);
  try {
    await execFileAsync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `testsrc2=size=${FAKE_CLIP.width}x${FAKE_CLIP.height}:rate=${FAKE_CLIP.fps}`,
      '-t', String(FAKE_CLIP.durationSec),
      '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-an', tmp,
    ]);
    await rename(tmp, file);
  } catch (e) {
    await rm(tmp, { force: true });
    throw new Error(`fake stock clip could not be generated with ffmpeg: ${(e as Error).message.slice(0, 200)}`);
  }
  return file;
}

/**
 * FND-01: stock with no keys. Every query returns the same generated candidate. Its rendition is a
 * file:// URL that downloadClip copies (only when the caller passes the fake dir as localFileRoot).
 */
export function createFakeStockSource({ runsDir }: FakeStockSourceInput): StockSource {
  const dir = path.join(runsDir, FAKE_STOCK_DIR);
  return {
    provider: 'fake',
    async search(): Promise<StockCandidate[]> {
      let job = pending.get(dir);
      if (!job) {
        job = ensureFakeClip(dir).finally(() => pending.delete(dir));
        pending.set(dir, job);
      }
      const file = await job;
      return [
        {
          provider: 'fake',
          providerId: 'fake-testsrc2',
          pageUrl: 'https://example.invalid/fake-stock',
          author: 'ELI5 test pattern',
          authorUrl: null,
          license: 'generated',
          durationSec: FAKE_CLIP.durationSec,
          renditions: [
            {
              url: pathToFileURL(file).href,
              width: FAKE_CLIP.width,
              height: FAKE_CLIP.height,
              fps: FAKE_CLIP.fps,
              fileType: 'video/mp4',
              sizeBytes: null,
            },
          ],
        },
      ];
    },
  };
}
