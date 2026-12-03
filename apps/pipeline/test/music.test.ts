import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MusicManifestSchema } from '@eli5/core';
import { createFakeMusicSource } from '../src/adapters/music/fake.js';
import { createLibraryMusicSource, resolveTrackFile } from '../src/adapters/music/library.js';
import { scanMusic } from '../src/music-scan.js';
import { probe } from './helpers/ffprobe.js';

const execFileAsync = promisify(execFile);

const entry = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  file: `music/${id}.mp3`,
  title: id,
  artist: 'A',
  source: 'YouTube Audio Library',
  license: 'youtube-audio-library',
  attributionRequired: false,
  creditLine: null,
  durationSec: 150,
  loudnessLufs: -15,
  startSec: 0,
  allowedPlatforms: ['youtube'],
  ...over,
});

describe('library music source (AUD-04, D-15, D-16)', () => {
  let tmp: string;
  let manifestFile: string;
  let musicDir: string;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-music-'));
    musicDir = path.join(tmp, 'music');
    manifestFile = path.join(musicDir, 'manifest.json');
    await mkdir(musicDir, { recursive: true });
  });
  afterAll(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  // Every valid entry gets a stand-in file (CR-01: picks skip entries whose file is missing).
  const write = async (m: Array<{ file: string }>, opts: { skipFiles?: string[] } = {}) => {
    await rm(musicDir, { recursive: true, force: true });
    await mkdir(musicDir, { recursive: true });
    for (const e of m) {
      if (opts.skipFiles?.includes(e.file)) continue;
      let abs: string;
      try {
        abs = resolveTrackFile(musicDir, e.file);
      } catch {
        continue;
      }
      await writeFile(abs, 'x');
    }
    await writeFile(manifestFile, JSON.stringify(m));
  };
  const pickWith = (over: Partial<{ minDurationSec: number; excludeTrackId: string | null; seed: string }> = {}) =>
    createLibraryMusicSource({ manifestFile, musicDir }).pick({
      minDurationSec: 75,
      excludeTrackId: null,
      platform: 'youtube',
      seed: 'j_1',
      ...over,
    });

  it('returns null for an empty manifest', async () => {
    await write([]);
    expect(await pickWith()).toBeNull();
  });

  it('never picks the previous job track', async () => {
    await write([entry('yt-al-001'), entry('yt-al-002')]);
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
      expect((await pickWith({ seed, excludeTrackId: 'yt-al-001' }))!.id).toBe('yt-al-002');
      expect((await pickWith({ seed, excludeTrackId: 'yt-al-002' }))!.id).toBe('yt-al-001');
    }
    expect(await createLibraryMusicSource({ manifestFile, musicDir }).pick({ minDurationSec: 75, excludeTrackId: 'yt-al-001', platform: 'youtube', seed: 'x' })).toMatchObject({
      filePath: path.join(musicDir, 'yt-al-002.mp3'),
    });
  });

  it('skips tracks too short for the video (durationSec < video + startSec + 1) and unmeasured ones', async () => {
    await write([
      entry('yt-al-001', { durationSec: 75.5 }),
      entry('yt-al-002', { durationSec: 90, startSec: 15 }),
      entry('yt-al-003', { durationSec: null }),
      entry('yt-al-004', { durationSec: 76 }),
    ]);
    expect((await pickWith())!.id).toBe('yt-al-004');
    expect(await pickWith({ minDurationSec: 80 })).toBeNull();
  });

  it('never picks an entry whose file is missing (CR-01)', async () => {
    await write([entry('yt-al-001'), entry('yt-al-002'), entry('yt-al-003')], { skipFiles: ['music/yt-al-001.mp3', 'music/yt-al-003.mp3'] });
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) expect((await pickWith({ seed }))!.id).toBe('yt-al-002');
    await write([entry('yt-al-001')], { skipFiles: ['music/yt-al-001.mp3'] });
    expect(await pickWith()).toBeNull();
  });

  it('skips tracks not allowed on youtube (T-02-21)', async () => {
    await write([entry('yt-al-001', { allowedPlatforms: ['tiktok'] }), entry('yt-al-002')]);
    for (const seed of ['a', 'b', 'c']) expect((await pickWith({ seed }))!.id).toBe('yt-al-002');
  });

  it('is deterministic for the same seed and spreads across seeds', async () => {
    await write([entry('yt-al-001'), entry('yt-al-002'), entry('yt-al-003'), entry('yt-al-004')]);
    const a = await pickWith({ seed: 'j_same' });
    const b = await pickWith({ seed: 'j_same' });
    expect(a!.id).toBe(b!.id);
    const ids = new Set<string>();
    for (let i = 0; i < 40; i++) ids.add((await pickWith({ seed: `j_${i}` }))!.id);
    expect(ids.size).toBeGreaterThan(1);
  });

  it('rejects an invalid manifest (path escape) on read', async () => {
    await write([entry('yt-al-001', { file: 'music/../../etc/passwd' })]);
    await expect(pickWith()).rejects.toThrow();
    await write([entry('yt-al-001', { file: '/etc/passwd' })]);
    await expect(pickWith()).rejects.toThrow();
  });

  it('resolveTrackFile keeps resolved paths inside the music dir', () => {
    expect(resolveTrackFile(musicDir, 'music/a.mp3')).toBe(path.join(musicDir, 'a.mp3'));
    expect(() => resolveTrackFile(musicDir, 'music/../a.mp3')).toThrow(/escapes/);
    expect(() => resolveTrackFile(musicDir, 'other/a.mp3')).toThrow(/music/);
  });
});

describe('fake music source', () => {
  it('writes a generated bed into the job dir that covers the video', async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-fakemusic-'));
    try {
      const t = await createFakeMusicSource({ runsDir: tmp }).pick({ minDurationSec: 130, excludeTrackId: 'fake-bed', platform: 'youtube', seed: 'j_x' });
      expect(t).toMatchObject({ id: 'fake-bed', attributionRequired: false, creditLine: null });
      expect(t!.filePath).toBe(path.join(tmp, 'j_x', 'music-fake-bed.wav'));
      expect((await probe(t!.filePath)).durationSec!).toBeGreaterThanOrEqual(131);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe('pnpm eli5 music scan (scanMusic)', () => {
  let tmp: string;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-scan-'));
  });
  afterAll(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  async function tone(file: string, seconds: number, tags: string[] = []): Promise<void> {
    await execFileAsync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `sine=frequency=330:duration=${seconds}`,
      ...tags.flatMap((t) => ['-metadata', t]),
      '-c:a', 'libmp3lame', '-b:a', '128k', file,
    ]);
  }

  it('adds new files with Audio Library defaults and refreshes measured fields of existing entries', async () => {
    const musicDir = path.join(tmp, 'music');
    await mkdir(musicDir, { recursive: true });
    await tone(path.join(musicDir, 'Calm_Circuit.mp3'), 6);
    await tone(path.join(musicDir, 'tagged.mp3'), 4, ['title=Bright Steps', 'artist=Some Artist']);
    await writeFile(path.join(musicDir, 'notes.txt'), 'ignored');
    const manifestFile = path.join(musicDir, 'manifest.json');
    await writeFile(
      manifestFile,
      JSON.stringify([
        entry('yt-al-001', { file: 'music/Calm_Circuit.mp3', title: 'Owner Title', attributionRequired: true, creditLine: 'Music: Owner', durationSec: 1, loudnessLufs: 0 }),
      ]),
    );

    const report = await scanMusic({ musicDir, manifestFile });
    expect(report).toMatchObject({ added: ['yt-al-002'], updated: ['yt-al-001'], missing: [], tracks: 2 });

    const m = MusicManifestSchema.parse(JSON.parse(await readFile(manifestFile, 'utf8')));
    const owner = m.find((t) => t.id === 'yt-al-001')!;
    expect(owner).toMatchObject({ title: 'Owner Title', attributionRequired: true, creditLine: 'Music: Owner' });
    expect(owner.durationSec).toBeCloseTo(6, 0);
    expect(owner.loudnessLufs).toBeLessThan(-1);

    const added = m.find((t) => t.id === 'yt-al-002')!;
    expect(added).toMatchObject({
      file: 'music/tagged.mp3',
      title: 'Bright Steps',
      artist: 'Some Artist',
      source: 'YouTube Audio Library',
      license: 'youtube-audio-library',
      attributionRequired: false,
      creditLine: null,
      startSec: 0,
      allowedPlatforms: ['youtube'],
    });
    expect(added.durationSec).toBeCloseTo(4, 0);
    expect(typeof added.loudnessLufs).toBe('number');
  });

  it('uses the file name when the file has no tags', async () => {
    const musicDir = path.join(tmp, 'music2');
    await mkdir(musicDir, { recursive: true });
    await tone(path.join(musicDir, 'Soft_Bed.mp3'), 3);
    const manifestFile = path.join(musicDir, 'manifest.json');
    await scanMusic({ musicDir, manifestFile });
    const m = MusicManifestSchema.parse(JSON.parse(await readFile(manifestFile, 'utf8')));
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ id: 'yt-al-001', title: 'Soft Bed', artist: 'Unknown' });
  });
});
