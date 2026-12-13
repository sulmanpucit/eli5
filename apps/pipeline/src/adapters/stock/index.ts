import type { AppConfig, StockSource } from '@eli5/core';
import { ConfigError } from '../../config.js';
import type { AdapterDeps } from '../deps.js';
import { createFakeStockSource } from './fake.js';
import { createPexelsSource } from './pexels.js';
import { createPixabaySource } from './pixabay.js';

/**
 * VID-03: the stock sources in search order. real = [Pexels, Pixabay] (keys from env, checked by name
 * only, T-03-28); fake = one generated clip, no keys (FND-01); off = no sources (WR-05).
 */
export function createStockSources(cfg: AppConfig['stock'], deps: AdapterDeps): StockSource[] {
  const provider = cfg.provider;
  switch (provider) {
    case 'fake':
      return [createFakeStockSource({ runsDir: deps.config.paths.runsDir })];
    case 'real': {
      const pexelsKey = deps.env.PEXELS_API_KEY;
      if (!pexelsKey) throw new ConfigError('PEXELS_API_KEY is required when stock.provider=real');
      const pixabayKey = deps.env.PIXABAY_API_KEY;
      if (!pixabayKey) throw new ConfigError('PIXABAY_API_KEY is required when stock.provider=real');
      const common = { logger: deps.logger, repo: deps.repo };
      return [createPexelsSource(cfg, { ...common, apiKey: pexelsKey }), createPixabaySource(cfg, { ...common, apiKey: pixabayKey })];
    }
    case 'off':
      return [];
    default: {
      const unreachable: never = provider;
      throw new ConfigError(`unknown stock.provider: ${String(unreachable)}`);
    }
  }
}
