import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RunSummarySchema } from '@eli5/core';
import { openDb } from '../src/db/client.js';
import { createRepo } from '../src/db/repo.js';
import { measureLoudness } from '../src/audio/ffmpeg.js';
import { probe } from './helpers/ffprobe.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], env: NodeJS.ProcessEnv): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('pnpm', ['eli5', ...args], { cwd: repoRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

/** Process plumbing the child (pnpm → tsx → node, Remotion's headless Chrome) may need. Nothing app-specific. */
const PASSTHROUGH = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TMPDIR',
  'TMP',
  'TEMP',
  'LANG',
  'LC_ALL',
  'TERM',
  'CI',
  'NODE_OPTIONS',
  'PNPM_HOME',
  'COREPACK_HOME',
  'XDG_CACHE_HOME',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
];

/**
 * WR-09: an allowlisted env, never `...process.env`, so no developer secret or provider override
 * reaches the "fake" run. ELI5_NO_DOTENV stops the CLI from refilling values from .env, and the
 * overlay is pinned to default.yaml so config/local.yaml is never merged in.
 */
function hermeticEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const k of PASSTHROUGH) if (process.env[k] !== undefined) env[k] = process.env[k];
  return { ...env, ELI5_NO_DOTENV: '1', ELI5_CONFIG_FILE: 'config/default.yaml', ...extra };
}

// FND-01: a fresh clone with zero API keys renders a 1080x1920 H.264/AAC MP4.
// RED at the end of Plan 01 (apps/pipeline/src/cli.ts does not exist yet); Plan 02 turns it GREEN.
describe('e2e: pnpm eli5 run with fakes', () => {
  let tmp: string;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-e2e-'));
  });

  afterAll(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  it(
    'renders a vertical MP4 and prints a RunSummary as the last stdout line',
    async () => {
      const env = hermeticEnv({
        ELI5_RUNS_DIR: path.join(tmp, 'runs'),
        DATABASE_URL: `file:${path.join(tmp, 'state.db')}`,
      });
      expect(Object.keys(env).filter((k) => /KEY|TOKEN|SECRET|PROVIDER/.test(k))).toEqual([]);

      const res = await runCli(['run'], env);
      expect(res.code, `stderr:\n${res.stderr.slice(-4000)}`).toBe(0);

      const lines = res.stdout.trim().split('\n').filter(Boolean);
      const summary = RunSummarySchema.parse(JSON.parse(lines.at(-1) ?? 'null'));
      // The default config ends at the fake publisher (Plan 03); 'rendered' stays acceptable.
      expect(['published', 'rendered']).toContain(summary.outcome);
      expect(summary.videoPath).toBeTruthy();
      expect(existsSync(summary.videoPath!)).toBe(true);

      const info = await probe(summary.videoPath!);
      expect(info.width).toBe(1080);
      expect(info.height).toBe(1920);
      expect(info.videoCodec).toBe('h264');
      expect(info.audioCodec).toBe('aac');
      // AUD-03 / D-08: the final video is 62-88 s (fake 220-word script, sped up by audio.speed.factor).
      expect(info.durationSec ?? 0).toBeGreaterThanOrEqual(62);
      expect(info.durationSec ?? 0).toBeLessThanOrEqual(88);

      // CONT-06: the job records its variation pick; the new lint stage ran before the fact-check.
      const jobDir = path.dirname(summary.videoPath!);
      expect(existsSync(path.join(jobDir, 'variation.t1.json'))).toBe(true);
      expect(existsSync(path.join(jobDir, 'lint.t1.json'))).toBe(true);
      expect(existsSync(path.join(jobDir, 'tts.t1.v1.json'))).toBe(true);
      expect(existsSync(path.join(jobDir, 'speed.t1.v1.json'))).toBe(true);
      // AUD-04: the voice-only master is kept next to the mixed, mastered video.mp4 that is published.
      expect(path.basename(summary.videoPath!)).toBe('video.mp4');
      expect(existsSync(path.join(jobDir, 'video.voice.mp4'))).toBe(true);
      expect(existsSync(path.join(jobDir, 'mix.json'))).toBe(true);
      const voiceInfo = await probe(path.join(jobDir, 'video.voice.mp4'));
      expect(Math.abs((voiceInfo.durationSec ?? 0) - (info.durationSec ?? 0))).toBeLessThan(0.2);
      expect(info.sampleRate).toBe(48000);
      const loud = await measureLoudness(summary.videoPath!);
      expect(Math.abs(loud.integratedLufs + 14)).toBeLessThanOrEqual(0.5);
      expect(loud.truePeakDb).toBeLessThanOrEqual(-1.0);
      const { db, close } = await openDb({ url: `file:${path.join(tmp, 'state.db')}` });
      try {
        const row = await createRepo(db).variations.get(summary.jobId);
        expect(row).not.toBeNull();
        expect(row!.structure).toMatch(/^[A-D]-/);
        expect(row!.musicTrackId).toBe('fake-bed');
      } finally {
        close();
      }
    },
    300_000,
  );
});
