import type { AppConfig, TtsProvider } from '@eli5/core';
import { ConfigError } from '../../config.js';
import type { AdapterDeps } from '../deps.js';
import { createEdgeTtsProvider } from './edge.js';
import { createFakeTtsProvider } from './fake.js';

export function createTtsProvider(cfg: AppConfig['tts'], _deps: AdapterDeps): TtsProvider {
  switch (cfg.provider) {
    case 'fake':
      return createFakeTtsProvider(cfg);
    case 'edge':
      return createEdgeTtsProvider(cfg);
    default: {
      const unreachable: never = cfg;
      throw new ConfigError(`unknown tts.provider: ${String((unreachable as { provider: unknown }).provider)}`);
    }
  }
}
