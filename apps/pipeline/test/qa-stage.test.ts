import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppConfigSchema, RENDER_CAPTION_PAGING, type Caption } from '@eli5/core';
import { runStage, type JobCtx } from '../src/orchestrator/checkpoint.js';
import { QA_CHECK_IDS, QaArtifactSchema, classifyQaFailures, describeQaFailures, runQa, type QaArtifact, type QaCheckId } from '../src/stages/qa.js';
import { makeTestDeps, silent, type TestDeps } from './helpers/deps.js';

const execFileAsync = promisify(execFile);
const ff = (args: string[]) => execFileAsync('ffmpeg', ['-nostdin', '-y', '-hide_banner', '-loglevel', 'error', ...args]);

const checks = (failed: QaCheckId[]) => QA_CHECK_IDS.map((id) => ({ id, passed: !failed.includes(id) }));

describe('classifyQaFailures (D-17)', () => {
  it('maps failures to the retry class', () => {
    expect(classifyQaFailures(checks([]))).toBe('pass');
    for (const id of ['loudness', 'true_peak', 'audio_format'] as const) expect(classifyQaFailures(checks([id]))).toBe('audio');
    for (const id of ['black', 'freeze', 'resolution', 'drift', 'coverage'] as const) expect(classifyQaFailures(checks([id]))).toBe('video');
    expect(classifyQaFailures(checks(['duration']))).toBe('block');
    expect(classifyQaFailures(checks(['dead_air']))).toBe('block');
    expect(classifyQaFailures(checks(['loudness', 'black']))).toBe('video');
    expect(classifyQaFailures(checks(['loudness', 'black', 'duration']))).toBe('block');
    expect(classifyQaFailures(checks(['true_peak', 'dead_air']))).toBe('block');
  });
});

describe('runQa on synthetic media (VID-06)', () => {
  let tmp: string;
  let video: string;
  const captions: Caption[] = [0.3, 1.5, 2.7].map((s, i) => ({
    text: (i === 0 ? '' : ' ') + ['One.', 'Two.', 'Three.'][i]!,
    startMs: s * 1000,
    endMs: s * 1000 + 600,
    timestampMs: null,
    confidence: null,
  }));

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-qa-stage-'));
    video = path.join(tmp, 'video.mp4');
    // 4 s 1080x1920 moving pattern with three 220 Hz bursts (stereo AAC 48 kHz): only the duration
    // (and loudness, never mastered) can fail. lt(t,3.5) drops the 3.9-4.0 s burst so no "speech"
    // follows the last caption (the drift end check always runs, CR-01).
    await ff([
      '-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=30:d=4',
      '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*220*t)*between(mod(t,1.2),0.3,0.9)*lt(t,3.5)|0.5*sin(2*PI*220*t)*between(mod(t,1.2),0.3,0.9)*lt(t,3.5)':s=48000:d=4",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-shortest', video,
    ]);
  }, 120_000);
  afterAll(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  it('records one entry per check id, blocks on duration and writes grabs plus a contact sheet', async () => {
    const config = AppConfigSchema.parse({});
    const q = await runQa(
      { config, logger: silent },
      { jobDir: tmp, videoPath: video, voiceVideoPath: video, captions, narration: 'One. Two. Three.', paging: RENDER_CAPTION_PAGING, hiddenUntilMs: 0 },
    );
    expect(q.checks.map((c) => c.id)).toEqual([...QA_CHECK_IDS]);
    const byId = Object.fromEntries(q.checks.map((c) => [c.id, c]));
    expect(byId.resolution!.passed).toBe(true);
    expect(byId.audio_format!.passed).toBe(true);
    expect(byId.black!.passed).toBe(true);
    expect(byId.freeze!.passed).toBe(true);
    expect(byId.coverage!.passed).toBe(true);
    expect(byId.dead_air!.passed).toBe(true);
    expect(byId.drift!.passed).toBe(true);
    expect(byId.drift!.value).toMatch(/^insufficient onsets \(3\), end \d+ ms$/);
    expect(byId.duration).toMatchObject({ passed: false, rule: '62-88 s' });
    expect(q.passed).toBe(false);
    expect(classifyQaFailures(q.checks)).toBe('block');
    expect(describeQaFailures(q)).toContain('duration (4.00 s; rule 62-88 s)');
    expect(q.grabsDir).toBe(path.join(tmp, 'qa'));
    expect(existsSync(path.join(tmp, 'qa', 'contact.jpg'))).toBe(true);
    QaArtifactSchema.parse(q);
  });

  it('flags a coverage gap and grabs the frame where the word is missing', async () => {
    const config = AppConfigSchema.parse({ qa: { durationSec: [1, 10], lufsTarget: -20, lufsTolerance: 20, maxTruePeakDb: 0 } });
    const q = await runQa(
      { config, logger: silent },
      { jobDir: tmp, videoPath: video, voiceVideoPath: video, captions, narration: 'One. Two. Four.', paging: RENDER_CAPTION_PAGING, hiddenUntilMs: 0 },
    );
    expect(q.checks.filter((c) => !c.passed).map((c) => c.id)).toEqual(['coverage']);
    expect(classifyQaFailures(q.checks)).toBe('video');
    expect((await readdir(path.join(tmp, 'qa'))).some((f) => f.startsWith('grab-coverage-2.70'))).toBe(true);
  });
});

describe('CR-01: voice dropout vs end tail (VID-06)', () => {
  let tmp: string;
  let dropout: string;
  let tail: string;
  // 58 captions, one every 1.2 s from 0.3 s, 600 ms each: the last ends at 69.3 s.
  const words = Array.from({ length: 58 }, (_, i) => `Word${i + 1}.`);
  const captions: Caption[] = words.map((w, i) => ({
    text: (i === 0 ? '' : ' ') + w,
    startMs: Math.round((0.3 + 1.2 * i) * 1000),
    endMs: Math.round((0.3 + 1.2 * i) * 1000) + 600,
    timestampMs: null,
    confidence: null,
  }));
  const narration = words.join(' ');
  const config = AppConfigSchema.parse({ qa: { durationSec: [1, 100], lufsTarget: -20, lufsTolerance: 20, maxTruePeakDb: 0 } });

  const voice = async (out: string, gate: string): Promise<void> => {
    const tone = `0.5*sin(2*PI*220*t)*${gate}`;
    await ff([
      '-f', 'lavfi', '-i', 'color=c=black:s=128x128:r=5:d=72',
      '-f', 'lavfi', '-i', `aevalsrc='${tone}|${tone}':s=48000:d=72`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-shortest', out,
    ]);
  };

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-qa-cr01-'));
    dropout = path.join(tmp, 'dropout.mp4');
    tail = path.join(tmp, 'tail.mp4');
    // Voice continuous to 20 s, then silent to EOF (72 s) while captions run to 69.3 s.
    await voice(dropout, 'lt(t,20)');
    // Voice stops 0.2 s before the last caption end; ~2.9 s trailing silence (> deadAir.maxSec).
    await voice(tail, 'lt(t,69.1)');
  }, 120_000);
  afterAll(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  const qaOn = (file: string, jobDir: string) =>
    runQa({ config, logger: silent }, { jobDir, videoPath: file, voiceVideoPath: file, captions, narration, paging: RENDER_CAPTION_PAGING, hiddenUntilMs: 0 });

  it('CR-01: narration that cuts out mid-video fails dead_air and drift', async () => {
    const q = await qaOn(dropout, path.join(tmp, 'job-dropout'));
    const byId = Object.fromEntries(q.checks.map((c) => [c.id, c]));
    expect(byId.dead_air!.passed).toBe(false);
    expect(byId.dead_air!.atSec.some((s) => Math.abs(s - 20) <= 0.5)).toBe(true);
    expect(byId.drift!.passed).toBe(false);
    expect(byId.drift!.value.startsWith('insufficient onsets (')).toBe(true);
    expect(byId.drift!.value).toContain('end ');
    expect(byId.drift!.atSec.some((s) => Math.abs(s - 20) <= 0.5)).toBe(true);
    expect(q.passed).toBe(false);
    expect(classifyQaFailures(q.checks)).toBe('block');
  }, 120_000);

  it('end tail after the last caption is not dead air', async () => {
    const q = await qaOn(tail, path.join(tmp, 'job-tail'));
    const byId = Object.fromEntries(q.checks.map((c) => [c.id, c]));
    expect(byId.dead_air!.passed).toBe(true);
    expect(byId.drift!.passed).toBe(true);
  }, 120_000);
});

describe('QA checkpoint (T-03-07)', () => {
  let t: TestDeps | undefined;
  afterAll(async () => {
    await t?.cleanup();
  });

  it('a cached failing qa artifact is never reused as a pass', async () => {
    t = await makeTestDeps();
    const dir = path.join(t.tmp, 'job');
    await t.deps.repo.jobs.create({ id: 'j_qa', dir });
    const ctx: JobCtx = { jobId: 'j_qa', dir, repo: t.deps.repo, logger: silent };
    const failing: QaArtifact = { passed: false, checks: [{ id: 'black', passed: false, value: '0-1 s', rule: 'none', atSec: [0] }], videoSha256: 'x', qaMs: 1, grabsDir: null };
    const fn = vi.fn(async () => ({ value: failing }));
    // Same options as run.ts.
    const opts = { inputSha: 'same', isValid: async (q: QaArtifact) => q.passed };
    await runStage(ctx, 'qa', QaArtifactSchema, fn, opts);
    await runStage(ctx, 'qa', QaArtifactSchema, fn, opts);
    expect(fn).toHaveBeenCalledTimes(2);
    const passing = vi.fn(async () => ({ value: { ...failing, passed: true, checks: [] } }));
    await runStage(ctx, 'qa', QaArtifactSchema, passing, opts);
    await runStage(ctx, 'qa', QaArtifactSchema, passing, opts);
    expect(passing).toHaveBeenCalledTimes(1);
  });
});
