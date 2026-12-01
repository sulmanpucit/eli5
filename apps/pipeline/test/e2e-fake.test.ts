import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RunSummarySchema } from '@eli5/core';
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
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        ELI5_RUNS_DIR: path.join(tmp, 'runs'),
        DATABASE_URL: `file:${path.join(tmp, 'state.db')}`,
      };
      // No real keys or real-mode overlay. Blank (not delete) the secrets: the CLI loads .env into any
      // variable that is still undefined, and an empty value is ignored by the env overrides. The
      // overlay points at default.yaml so a developer's config/local.yaml is never merged in.
      for (const k of ['ANTHROPIC_API_KEY', 'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'])
        env[k] = '';
      for (const k of ['ELI5_DRY_RUN', 'ELI5_KILL_SWITCH']) delete env[k];
      env.ELI5_CONFIG_FILE = 'config/default.yaml';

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
      expect(info.durationSec ?? 0).toBeGreaterThan(3);
    },
    300_000,
  );
});
