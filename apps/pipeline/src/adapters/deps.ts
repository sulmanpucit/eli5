import type { AppConfig } from '@eli5/core';
import type { Repo } from '../db/repo.js';
import type { Logger } from '../logger.js';

/**
 * FND-02 factory contract: every adapter factory is createX(cfg, deps: AdapterDeps).
 * Adapters read secrets only from deps.env and paths only from deps.config.paths (already absolute).
 */
export interface AdapterDeps {
  config: AppConfig;
  logger: Logger;
  env: Readonly<Record<string, string | undefined>>;
  /** libSQL state (topics, jobs, stages, uploads, tokens). */
  repo: Repo;
}
