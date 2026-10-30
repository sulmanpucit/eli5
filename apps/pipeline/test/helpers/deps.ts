import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import type { AppConfig } from '@eli5/core';
import { loadConfig } from '../../src/config.js';
import { buildContainer, type Deps } from '../../src/container.js';

export const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url)).replace(/\/$/, '');
export const silent = pino({ level: 'silent' });

export interface TestDepsOptions {
  /** libSQL URL. Defaults to a fresh file: DB inside `tmp` (shareable between two builds). */
  dbUrl?: string;
  /** Scratch dir for runs/ and the DB. Created when omitted. */
  tmp?: string;
  /** Mutate the loaded config before the container is built. */
  config?: (cfg: AppConfig) => void;
  env?: Record<string, string | undefined>;
}

export interface TestDeps {
  deps: Deps;
  tmp: string;
  dbUrl: string;
  /** Close the DB and remove tmp (only when this helper created it). */
  cleanup(): Promise<void>;
}

/** Container with fake adapters, an isolated DB and a tmp runsDir. Never touches the repo's .data/ or runs/. */
export async function makeTestDeps(opts: TestDepsOptions = {}): Promise<TestDeps> {
  const ownTmp = opts.tmp === undefined;
  const tmp = opts.tmp ?? (await mkdtemp(path.join(os.tmpdir(), 'eli5-test-')));
  const dbUrl = opts.dbUrl ?? `file:${path.join(tmp, 'state.db')}`;
  const env = { ELI5_RUNS_DIR: path.join(tmp, 'runs'), DATABASE_URL: dbUrl, ...opts.env };
  const config = loadConfig({ root: repoRoot, env });
  opts.config?.(config);
  const deps = await buildContainer({ config, logger: silent, env });
  return {
    deps,
    tmp,
    dbUrl,
    async cleanup() {
      deps.closeDb();
      if (ownTmp) await rm(tmp, { recursive: true, force: true });
    },
  };
}
