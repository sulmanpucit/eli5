import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppConfigSchema } from '@eli5/core';
import { contactSheet, detectVideo, grabFrame, probe, speechOnsets } from '../src/audio/ffmpeg.js';
import { findRepoRoot } from '../src/repo-root.js';

const execFileAsync = promisify(execFile);
const ff = (args: string[]) => execFileAsync('ffmpeg', ['-nostdin', '-y', '-hide_banner', '-loglevel', 'error', ...args]);
const qa = AppConfigSchema.parse({}).qa;
const detectCfg = { black: qa.black, freeze: qa.freeze };

/** Phase 2 live job used for calibration (gitignored runs/; ELI5_QA_CALIBRATION_JOB_DIR overrides). */
const PHASE2_JOB = process.env.ELI5_QA_CALIBRATION_JOB_DIR ?? path.join(findRepoRoot(), 'runs', 'j_20261203095426_0ee289');

const isJpeg = async (file: string): Promise<boolean> => {
  const b = await readFile(file);
  return b[0] === 0xff && b[1] === 0xd8;
};

describe('QA detectors (VID-06, D-18)', () => {
  let tmp: string;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-qa-detect-'));
  });
  afterAll(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  it('does not flag the dark palette #0B1026 as black, but flags real black (Pitfall 1)', async () => {
    const dark = path.join(tmp, 'dark.mp4');
    const black = path.join(tmp, 'black.mp4');
    await ff(['-f', 'lavfi', '-i', 'color=c=0x0B1026:s=320x568:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', dark]);
    await ff(['-f', 'lavfi', '-i', 'color=c=black:s=320x568:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', black]);
    expect((await detectVideo(dark, detectCfg)).black).toEqual([]);
    const r = await detectVideo(black, detectCfg);
    expect(r.black).toHaveLength(1);
    expect(r.black[0]!.start).toBe(0);
  });

  it('reports a freeze that starts inside a 3 s still section', async () => {
    const clip = path.join(tmp, 'freeze.mp4');
    // Moving test pattern; frame 60 (2.0 s) is repeated 90 times (3 s), then motion resumes.
    await ff([
      '-f', 'lavfi', '-i', 'testsrc2=s=320x568:r=30:d=4',
      '-vf', 'loop=loop=90:size=1:start=60,setpts=N/30/TB', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip,
    ]);
    const r = await detectVideo(clip, detectCfg);
    expect(r.black).toEqual([]);
    expect(r.freezes).toHaveLength(1);
    expect(r.freezes[0]!.start).toBeGreaterThanOrEqual(1.9);
    expect(r.freezes[0]!.start).toBeLessThan(2.2);
  });

  it('finds one onset per tone burst and drops the EOF row', async () => {
    const bursts = path.join(tmp, 'bursts.wav');
    // 220 Hz bursts at 0.3-0.9, 1.5-2.1 and 2.7-3.3 s; trailing silence to 3.6 s.
    await ff(['-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*220*t)*between(mod(t,1.2),0.3,0.9)':s=48000:d=3.6", '-c:a', 'pcm_s16le', bursts]);
    const r = await speechOnsets(bursts, { noiseDb: qa.drift.noiseDb, minSilenceSec: qa.drift.minSilenceSec });
    expect(r.onsets).toHaveLength(3);
    [0.3, 1.5, 2.7].forEach((t, i) => expect(r.onsets[i]!).toBeCloseTo(t, 1));
    expect(r.silences.at(-1)!.end).toBeCloseTo(r.durationSec, 2);
    expect(r.silences[0]!.start).toBe(0);
  });

  it('writes JPEG frame grabs and a contact sheet; probe reports frame rate and pixel format', async () => {
    const clip = path.join(tmp, 'clip.mp4');
    await ff(['-f', 'lavfi', '-i', 'testsrc2=s=320x568:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip]);
    const p = await probe(clip);
    expect(p.frameRate).toBe('30/1');
    expect(p.pixFmt).toBe('yuv420p');
    const grab = path.join(tmp, 'grab-freeze-1.5.jpg');
    const sheet = path.join(tmp, 'contact.jpg');
    await grabFrame(clip, 1.5, grab);
    await contactSheet(clip, sheet, 6, 2);
    expect(await isJpeg(grab)).toBe(true);
    expect(await isJpeg(sheet)).toBe(true);
    const s = await probe(sheet);
    expect(s.width).toBe(270 * 6);
    expect(existsSync(`${sheet}.tmp.jpg`)).toBe(false);
  });

  it('rejects non-finite numbers before they reach a filter string (T-03-09)', async () => {
    await expect(grabFrame('x.mp4', Number.NaN, path.join(tmp, 'x.jpg'))).rejects.toThrow(/invalid sec/);
    await expect(detectVideo('x.mp4', { ...detectCfg, black: { ...detectCfg.black, pixTh: Infinity } })).rejects.toThrow(/invalid pixTh/);
    await expect(contactSheet('x.mp4', path.join(tmp, 'x.jpg'), 0, 2)).rejects.toThrow(/grid/);
  });

  it.skipIf(!existsSync(path.join(PHASE2_JOB, 'video.mp4')))(
    'reports only the end-tail freeze on the Phase 2 live video (calibration)',
    async () => {
      const video = path.join(PHASE2_JOB, 'video.mp4');
      const props = JSON.parse(await readFile(path.join(PHASE2_JOB, 'props.json'), 'utf8')) as { captions: Array<{ endMs: number }> };
      const lastCaptionEndSec = props.captions.at(-1)!.endMs / 1000;
      const r = await detectVideo(video, detectCfg);
      expect(r.black).toEqual([]);
      // Pitfall 2: at most the end tail freezes. Measured 2026-12-07 on this file: no freeze at all
      // (the animated gradient keeps the tail above n=0.001); any freeze must start after the last caption.
      expect(r.freezes.filter((f) => f.start < lastCaptionEndSec)).toEqual([]);
    },
    60_000,
  );
});
