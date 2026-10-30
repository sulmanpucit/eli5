import type { AppConfig, LlmClient } from '@eli5/core';
import { ConfigError } from '../../config.js';
import type { AdapterDeps } from '../deps.js';
import { createFakeLlmClient } from './fake.js';

export function createLlmClient(cfg: AppConfig['llm'], _deps: AdapterDeps): LlmClient {
  switch (cfg.provider) {
    case 'fake':
      return createFakeLlmClient(cfg);
    default: {
      const unreachable: never = cfg.provider;
      throw new ConfigError(`unknown llm.provider: ${String(unreachable)}`);
    }
  }
}
