import type { AppConfig, TtsProvider } from '@eli5/core';
import { ConfigError } from '../../config.js';
import type { AdapterDeps } from '../deps.js';
import { createEdgeTtsProvider } from './edge.js';
import { createFakeTtsProvider } from './fake.js';
import { createFalTtsProvider } from './fal.js';

export function createTtsProvider(cfg: AppConfig['tts'], deps: AdapterDeps): TtsProvider {
  switch (cfg.provider) {
    case 'fake':
      return createFakeTtsProvider(cfg);
    case 'edge':
      return createEdgeTtsProvider(cfg);
    case 'fal': {
      // T-02-12: the key comes from env only; the error names the variable, never a value.
      const apiKey = deps.env.FAL_KEY;
      if (!apiKey) throw new ConfigError('FAL_KEY is required when tts.provider=fal');
      return createFalTtsProvider(cfg, { apiKey, logger: deps.logger });
    }
    default: {
      const unreachable: never = cfg;
      throw new ConfigError(`unknown tts.provider: ${String((unreachable as { provider: unknown }).provider)}`);
    }
  }
}
