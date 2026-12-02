import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { MusicManifestSchema, type MusicManifest, type MusicTrackEntry } from '@eli5/core';
import { measureLoudness, probe, probeTags } from './audio/ffmpeg.js';

const AUDIO_EXT = new Set(['.mp3', '.m4a', '.wav']);

export interface MusicScanReport {
  manifest: string;
  added: string[];
  updated: string[];
  /** Manifest entries whose file is not in the music folder (kept, not removed). */
  missing: string[];
  tracks: number;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Next free yt-al-NNN id. */
function nextId(used: Set<string>): string {
  for (let i = 1; ; i++) {
    const id = `yt-al-${String(i).padStart(3, '0')}`;
    if (!used.has(id)) return id;
  }
}

/** "Calm_Circuit - Some Artist.mp3" → "Calm Circuit - Some Artist". */
const titleFromName = (file: string): string => path.basename(file, path.extname(file)).replace(/[_]+/g, ' ').trim() || file;

async function readManifest(file: string): Promise<MusicManifest> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return [];
  }
  return MusicManifestSchema.parse(JSON.parse(text));
}

/**
 * D-15: list music/*.mp3|*.m4a|*.wav, measure duration (ffprobe) and integrated loudness (ebur128),
 * add new files with YouTube Audio Library defaults and refresh duration/loudness of existing entries
 * (owner-edited fields are kept). The manifest is validated and written atomically.
 */
export async function scanMusic({ musicDir, manifestFile }: { musicDir: string; manifestFile: string }): Promise<MusicScanReport> {
  const manifest = await readManifest(manifestFile);
  const files = (await readdir(musicDir, { withFileTypes: true }))
    .filter((d) => d.isFile() && AUDIO_EXT.has(path.extname(d.name).toLowerCase()))
    .map((d) => d.name)
    .sort();
  const byFile = new Map(manifest.map((t) => [t.file, t]));
  const used = new Set(manifest.map((t) => t.id));
  const report: MusicScanReport = { manifest: manifestFile, added: [], updated: [], missing: [], tracks: 0 };
  const out: MusicTrackEntry[] = [...manifest];

  for (const name of files) {
    const abs = path.join(musicDir, name);
    const rel = `music/${name}`;
    const info = await probe(abs);
    const loud = await measureLoudness(abs);
    const durationSec = info.durationSec === null ? null : round1(info.durationSec);
    const loudnessLufs = Number.isFinite(loud.integratedLufs) ? round1(loud.integratedLufs) : null;
    const existing = byFile.get(rel);
    if (existing) {
      out[out.indexOf(existing)] = { ...existing, durationSec, loudnessLufs };
      report.updated.push(existing.id);
      continue;
    }
    const tags = await probeTags(abs);
    const id = nextId(used);
    used.add(id);
    out.push({
      id,
      file: rel,
      title: tags.title?.trim() || titleFromName(name),
      artist: tags.artist?.trim() || 'Unknown',
      source: 'YouTube Audio Library',
      license: 'youtube-audio-library',
      attributionRequired: false,
      creditLine: null,
      durationSec,
      loudnessLufs,
      startSec: 0,
      allowedPlatforms: ['youtube'],
    });
    report.added.push(id);
  }
  const present = new Set(files.map((f) => `music/${f}`));
  report.missing = out.filter((t) => !present.has(t.file)).map((t) => t.id);

  const valid = MusicManifestSchema.parse(out);
  const tmp = `${manifestFile}.tmp`;
  await writeFile(tmp, JSON.stringify(valid, null, 2) + '\n', 'utf8');
  await rename(tmp, manifestFile);
  report.tracks = valid.length;
  return report;
}
