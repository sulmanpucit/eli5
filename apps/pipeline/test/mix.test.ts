import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AudioMixConfigSchema } from '@eli5/core';
import { measureLoudness, mixMusic, musicGainDb } from '../src/audio/ffmpeg.js';
import { runStage } from '../src/orchestrator/checkpoint.js';
import { chooseTrack, mixInputSha, mixVideo } from '../src/stages/mix.js';
import { makeTestDeps, silent, type TestDeps } from './helpers/deps.js';
import { probe } from './helpers/ffprobe.js';

const execFileAsync = promisify(execFile);
const ff = (args: string[]) => execFileAsync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args]);
const mix = AudioMixConfigSchema.parse({});

async function videoStream(file: string): Promise<{ codec: string; frames: number }> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=codec_name,nb_read_packets', '-of', 'json', file,
  ]);
  const s = (JSON.parse(stdout) as { streams: Array<{ codec_name: string; nb_read_packets: string }> }).streams[0]!;
  return { codec: s.codec_name, frames: Number(s.nb_read_packets) };
}

describe('musicGainDb (D-16)', () => {
  it('puts the bed 17 dB under the voice', () => {
    expect(musicGainDb(-23.9, -14.6, 17)).toBeCloseTo(-26.3, 5);
  });
});

describe('mixMusic (AUD-04, D-16, D-19)', () => {
  let tmp: string;
  let video: string;
  let narration: string;
  let bed: string;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-mix-'));
    video = path.join(tmp, 'video.voice.mp4');
    narration = path.join(tmp, 'narration.wav');
    bed = path.join(tmp, 'bed.wav');
    // 20 s voice-only render stand-in: H.264 video + silent AAC.
    await ff([
      '-f', 'lavfi', '-i', 'color=c=navy:s=320x568:r=30:d=20',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
      '-t', '20', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', video,
    ]);
    // Speech-like pulsed tones (syllables at ~4/s with gaps), 18 s, mono 24 kHz, roughly -24 LUFS.
    await ff([
      '-f', 'lavfi', '-i', "aevalsrc='0.14*(sin(2*PI*170*t)+0.5*sin(2*PI*340*t))*gt(sin(2*PI*4*t),0.2)*lt(mod(t,3),2.6)':s=24000:d=18",
      '-c:a', 'pcm_s16le', narration,
    ]);
    // 60 s stereo two-tone bed, loud (around -14 LUFS).
    await ff(['-f', 'lavfi', '-i', "aevalsrc='0.35*sin(2*PI*220*t)+0.25*sin(2*PI*330*t)|0.35*sin(2*PI*220*t)+0.25*sin(2*PI*277*t)':s=44100:d=60", '-c:a', 'pcm_s16le', bed]);
  }, 120_000);

  afterAll(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  async function expectMaster(out: string, result: { integratedLufs: number; truePeakDb: number }): Promise<void> {
    const info = await probe(out);
    expect(info.durationSec!).toBeGreaterThan(19.9);
    expect(info.durationSec!).toBeLessThan(20.1);
    expect(info.audioCodec).toBe('aac');
    expect(info.sampleRate).toBe(48000);
    // WR-02: the shipped audio is stereo even though the narration is mono.
    expect(info.channels).toBe(2);
    const v = await videoStream(out);
    expect(v).toEqual(await videoStream(video));
    expect(v.codec).toBe('h264');
    const m = await measureLoudness(out);
    expect(Math.abs(m.integratedLufs - mix.targetLufs)).toBeLessThanOrEqual(mix.lufsTolerance);
    expect(m.truePeakDb).toBeLessThanOrEqual(mix.truePeakDb);
    expect(result.integratedLufs).toBeCloseTo(m.integratedLufs, 1);
    expect(result.truePeakDb).toBeCloseTo(m.truePeakDb, 1);
  }

  it(
    'mixes a ducked bed under the voice and masters to -14 LUFS with true peak <= -1.0 dBTP',
    async () => {
      const voice = await measureLoudness(narration);
      const music = await measureLoudness(bed);
      expect(voice.integratedLufs).toBeGreaterThan(-30);
      expect(voice.integratedLufs).toBeLessThan(-18);
      const out = path.join(tmp, 'video.mp4');
      const res = await mixMusic({
        video,
        narration,
        track: { file: bed, startSec: 5, gainDb: musicGainDb(voice.integratedLufs, music.integratedLufs, mix.musicUnderVoiceDb) },
        durationSec: (await probe(video)).durationSec!,
        mix,
        out,
      });
      await expectMaster(out, res);
      expect(res.passes).toBeLessThanOrEqual(5);
      expect(res.withinTarget).toBe(true);
      for (const f of ['video.mp4.premaster.wav', 'video.mp4.master.wav', 'video.mp4.tmp.mp4']) expect(existsSync(path.join(tmp, f))).toBe(false);
    },
    120_000,
  );

  it(
    'a limiter set above the true-peak ceiling is lowered until the shipped file is under it (WR-07)',
    async () => {
      const hot = { ...mix, limiterDb: -0.1, truePeakDb: -1.5 };
      const out = path.join(tmp, 'peak.mp4');
      const res = await mixMusic({ video, narration, track: null, durationSec: (await probe(video)).durationSec!, mix: hot, out });
      const m = await measureLoudness(out);
      expect(m.truePeakDb).toBeLessThanOrEqual(-1.5);
      expect(Math.abs(m.integratedLufs - hot.targetLufs)).toBeLessThanOrEqual(hot.lufsTolerance);
      expect(res.withinTarget).toBe(true);
    },
    180_000,
  );

  it(
    'voice-only (no track) hits the same loudness and peak targets',
    async () => {
      const out = path.join(tmp, 'voice-only.mp4');
      const res = await mixMusic({ video, narration, track: null, durationSec: (await probe(video)).durationSec!, mix, out });
      await expectMaster(out, res);
    },
    120_000,
  );
});

describe('mix stage (mixVideo, chooseTrack, mixInputSha)', () => {
  let t: TestDeps;
  let jobDir: string;
  const jobId = 'j_20261202000000_abcdef';

  beforeAll(async () => {
    t = await makeTestDeps();
    jobDir = path.join(t.deps.config.paths.runsDir, jobId);
    await mkdir(path.join(jobDir, 'public'), { recursive: true });
    await ff([
      '-f', 'lavfi', '-i', 'color=c=navy:s=320x568:r=30:d=8',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
      '-t', '8', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(jobDir, 'video.voice.mp4'),
    ]);
    await ff(['-f', 'lavfi', '-i', "aevalsrc='0.14*sin(2*PI*170*t)*gt(sin(2*PI*4*t),0.2)':s=24000:d=7", '-c:a', 'pcm_s16le', path.join(jobDir, 'public', 'narration.wav')]);
    const topic = await t.deps.repo.topics.upsertCliTopic({ id: 'cli-mixtest', question: 'Why mix?', category: 'cli', source: 'cli' });
    await t.deps.repo.jobs.create({ id: jobId, topicId: topic.id, dir: jobDir });
    await t.deps.repo.variations.record({ jobId, topicId: topic.id, structure: 'A-classic', hookStyle: 'contrast', analogyWorld: 'weather' });
  }, 120_000);

  afterAll(async () => {
    await t?.cleanup();
  });

  it(
    'mixes the fake bed into video.mp4, keeps video.voice.mp4 and records the track',
    async () => {
      const voiceVideoPath = path.join(jobDir, 'video.voice.mp4');
      const track = await chooseTrack(t.deps, jobId, voiceVideoPath);
      expect(track!.id).toBe('fake-bed');
      const m = await mixVideo(t.deps, { jobDir, jobId, voiceVideoPath, narrationPath: path.join(jobDir, 'public', 'narration.wav'), track, logger: silent });
      expect(m.videoPath).toBe(path.join(jobDir, 'video.mp4'));
      expect(existsSync(voiceVideoPath)).toBe(true);
      expect(m).toMatchObject({ trackId: 'fake-bed', attributionRequired: false, creditLine: null });
      expect(m.gainDb).not.toBeNull();
      expect(Math.abs(m.integratedLufs + 14)).toBeLessThanOrEqual(0.5);
      expect(m.truePeakDb).toBeLessThanOrEqual(-1.0);
      expect((await t.deps.repo.variations.get(jobId))!.musicTrackId).toBe('fake-bed');
      // A resume of the same job is not blocked by its own earlier pick.
      expect(await t.deps.repo.variations.lastMusicTrackId(jobId)).toBeNull();
      expect(await t.deps.repo.variations.lastMusicTrackId()).toBe('fake-bed');
    },
    120_000,
  );

  it(
    'with no track it masters the voice alone and sends a warn alert (T-02-22)',
    async () => {
      const alert = vi.spyOn(t.deps.notifier, 'alert');
      const m = await mixVideo(t.deps, {
        jobDir,
        jobId,
        voiceVideoPath: path.join(jobDir, 'video.voice.mp4'),
        narrationPath: path.join(jobDir, 'public', 'narration.wav'),
        track: null,
        logger: silent,
      });
      expect(m.trackId).toBeNull();
      expect(Math.abs(m.integratedLufs + 14)).toBeLessThanOrEqual(0.5);
      expect(alert).toHaveBeenCalledWith(expect.objectContaining({ level: 'warn', stage: 'mix', message: 'no music track fits; published voice-only' }));
    },
    120_000,
  );

  it(
    'a broken track falls back to a voice-only master with a warn alert instead of failing (CR-01)',
    async () => {
      const alert = vi.spyOn(t.deps.notifier, 'alert');
      const good = (await chooseTrack(t.deps, jobId, path.join(jobDir, 'video.voice.mp4')))!;
      const broken = { ...good, id: 'yt-al-broken', loudnessLufs: null, filePath: path.join(jobDir, 'does-not-exist.mp3') };
      const m = await mixVideo(t.deps, {
        jobDir,
        jobId,
        voiceVideoPath: path.join(jobDir, 'video.voice.mp4'),
        narrationPath: path.join(jobDir, 'public', 'narration.wav'),
        track: broken,
        logger: silent,
      });
      expect(m).toMatchObject({ trackId: null, gainDb: null, attributionRequired: false, creditLine: null });
      expect(Math.abs(m.integratedLufs + 14)).toBeLessThanOrEqual(0.5);
      expect(existsSync(m.videoPath)).toBe(true);
      expect(alert).toHaveBeenCalledWith(expect.objectContaining({ level: 'warn', stage: 'mix', message: expect.stringContaining('yt-al-broken') }));
      expect((await t.deps.repo.variations.get(jobId))!.musicTrackId).toBeNull();
    },
    120_000,
  );

  it('mixInputSha changes with the track or the mix settings only', async () => {
    const track = (await chooseTrack(t.deps, jobId, path.join(jobDir, 'video.voice.mp4')))!;
    const base = { videoSha: 'abc', mix, musicProvider: 'fake', track };
    expect(mixInputSha(base)).toBe(mixInputSha({ ...base, track: { ...track } }));
    expect(mixInputSha({ ...base, track: { ...track, id: 'other-track' } })).not.toBe(mixInputSha(base));
    expect(mixInputSha({ ...base, mix: { ...mix, musicUnderVoiceDb: 15 } })).not.toBe(mixInputSha(base));
    expect(mixInputSha({ ...base, track: null })).not.toBe(mixInputSha(base));
    expect(mixInputSha({ ...base, videoSha: 'def' })).not.toBe(mixInputSha(base));
  });

  it('runStage reuses the mix for the same input and re-mixes when it changes', async () => {
    const ctx = { jobId, dir: jobDir, repo: t.deps.repo, logger: silent };
    const fn = vi.fn(async () => ({ value: { n: fn.mock.calls.length } }));
    const schema = z.object({ n: z.number() });
    const track = (await chooseTrack(t.deps, jobId, path.join(jobDir, 'video.voice.mp4')))!;
    const sha = (id: string) => mixInputSha({ videoSha: 'abc', mix, musicProvider: 'fake', track: { ...track, id } });
    await runStage(ctx, 'mixcache', schema, fn, { inputSha: sha('fake-bed') });
    await runStage(ctx, 'mixcache', schema, fn, { inputSha: sha('fake-bed') });
    expect(fn).toHaveBeenCalledTimes(1);
    await runStage(ctx, 'mixcache', schema, fn, { inputSha: sha('yt-al-002') });
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
