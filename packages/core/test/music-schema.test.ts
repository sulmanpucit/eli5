import { describe, expect, it } from 'vitest';
import { MusicManifestSchema, MusicTrackSchema } from '../src/index.js';

const track = (over: Record<string, unknown> = {}) => ({
  id: 'yt-al-001',
  file: 'music/calm-circuit.mp3',
  title: 'Calm Circuit',
  artist: 'Someone',
  source: 'YouTube Audio Library',
  license: 'youtube-audio-library',
  attributionRequired: false,
  creditLine: null,
  durationSec: 154.2,
  loudnessLufs: -14.6,
  ...over,
});

describe('MusicTrackSchema (D-15, T-02-18)', () => {
  it('accepts a valid track and defaults startSec 0 and allowedPlatforms [youtube]', () => {
    const t = MusicTrackSchema.parse(track());
    expect(t.startSec).toBe(0);
    expect(t.allowedPlatforms).toEqual(['youtube']);
  });

  it.each([
    ['a URL', 'https://example.com/x.mp3'],
    ['an absolute path', '/etc/passwd'],
    ['a ".." segment', 'music/../secrets.mp3'],
    ['a file outside music/', 'seeds/x.mp3'],
    ['the bare folder', 'music/'],
  ])('rejects %s', (_label, file) => {
    expect(MusicTrackSchema.safeParse(track({ file })).success).toBe(false);
  });

  it('rejects attributionRequired without a credit line', () => {
    expect(MusicTrackSchema.safeParse(track({ attributionRequired: true, creditLine: null })).success).toBe(false);
    expect(MusicTrackSchema.safeParse(track({ attributionRequired: true, creditLine: '  ' })).success).toBe(false);
    expect(MusicTrackSchema.safeParse(track({ attributionRequired: true, creditLine: 'Music: X by Y' })).success).toBe(true);
  });

  it('rejects a bad id and an unknown platform', () => {
    expect(MusicTrackSchema.safeParse(track({ id: 'Bad Id' })).success).toBe(false);
    expect(MusicTrackSchema.safeParse(track({ allowedPlatforms: ['myspace'] })).success).toBe(false);
  });
});

describe('MusicManifestSchema', () => {
  it('accepts an empty manifest', () => {
    expect(MusicManifestSchema.parse([])).toEqual([]);
  });

  it('rejects duplicate ids', () => {
    expect(MusicManifestSchema.safeParse([track(), track({ file: 'music/other.mp3' })]).success).toBe(false);
  });
});
