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
    // (and loudness, never mastered) can fail.
    await ff([
      '-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=30:d=4',
      '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*220*t)*between(mod(t,1.2),0.3,0.9)|0.5*sin(2*PI*220*t)*between(mod(t,1.2),0.3,0.9)':s=48000:d=4",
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
    expect(byId.drift).toMatchObject({ passed: true, value: 'insufficient onsets (3)' });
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
