import { createHash } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { MusicManifestSchema, type MusicManifest, type MusicPickInput, type MusicSource, type MusicTrack } from '@eli5/core';

export interface LibraryMusicSourceInput {
  /** Absolute path of music/manifest.json. */
  manifestFile: string;
  /** Absolute music directory; a manifest `file` "music/x.mp3" resolves to <musicDir>/x.mp3. */
  musicDir: string;
}

/** T-01-10 pattern: the owner-edited manifest is validated on every read. */
export async function readMusicManifest(manifestFile: string): Promise<MusicManifest> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(manifestFile, 'utf8'));
  } catch (e) {
    throw new Error(`could not read music manifest (${(e as Error).name}: ${(e as Error).message})`);
  }
  return MusicManifestSchema.parse(raw);
}

/**
 * T-02-18: resolve a manifest `file` inside musicDir and re-check that the resolved path stays there
 * (the schema already rejects URLs, absolute paths and "..").
 */
export function resolveTrackFile(musicDir: string, file: string): string {
  const root = path.resolve(musicDir);
  if (!file.startsWith('music/')) throw new Error(`music file ${JSON.stringify(file)} is not under music/`);
  const abs = path.resolve(root, file.slice('music/'.length));
  if (!abs.startsWith(root + path.sep)) throw new Error(`music file ${JSON.stringify(file)} escapes the music directory`);
  return abs;
}

/** Deterministic index in [0, n) from sha256(seed). */
export function seededIndex(seed: string, n: number): number {
  const h = createHash('sha256').update(seed).digest();
  return h.readUInt32BE(0) % n;
}

/**
 * AUD-04 / D-15 / D-16: pick a YouTube Audio Library track that covers the video (durationSec >=
 * minDurationSec + startSec + 1), is allowed on the platform (T-02-21) and is not the previous job's
 * track. The pick is seeded (job id) so a resumed job gets the same track. null when nothing fits.
 * CR-01: entries whose file is missing or unreadable (kept in the manifest by `music scan`) are never
 * offered, so a deleted track cannot make every resumed run fail the same way.
 */
export function createLibraryMusicSource({ manifestFile, musicDir }: LibraryMusicSourceInput): MusicSource {
  return {
    async pick(input: MusicPickInput): Promise<MusicTrack | null> {
      const manifest = await readMusicManifest(manifestFile);
      const candidates = manifest
        .filter((t) => t.id !== input.excludeTrackId)
        .filter((t) => t.allowedPlatforms.includes(input.platform))
        .filter((t) => t.durationSec !== null && t.durationSec >= input.minDurationSec + t.startSec + 1)
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const usable: MusicTrack[] = [];
      for (const t of candidates) {
        const filePath = resolveTrackFile(musicDir, t.file);
        if (await access(filePath).then(() => true, () => false)) usable.push({ ...t, filePath });
      }
      if (usable.length === 0) return null;
      return usable[seededIndex(input.seed, usable.length)]!;
    },
  };
}
