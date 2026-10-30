import type { AppConfig, Publisher } from '@eli5/core';
import { ConfigError } from '../../config.js';
import type { AdapterDeps } from '../deps.js';
import { createFakePublisher } from './fake.js';

export interface Publishers {
  youtube: Publisher;
}

function createYoutubePublisher(cfg: AppConfig['publisher']['youtube'], _deps: AdapterDeps): Publisher {
  switch (cfg.provider) {
    case 'fake':
      return createFakePublisher();
    default: {
      const unreachable: never = cfg.provider;
      throw new ConfigError(`unknown publisher.youtube.provider: ${String(unreachable)}`);
    }
  }
}

export function createPublishers(cfg: AppConfig['publisher'], deps: AdapterDeps): Publishers {
  return { youtube: createYoutubePublisher(cfg.youtube, deps) };
}
