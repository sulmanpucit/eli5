import type { AppConfig, Publisher, TokenStore } from '@eli5/core';
import { ConfigError } from '../../config.js';
import type { AdapterDeps } from '../deps.js';
import { createFakePublisher } from './fake.js';

export interface PublisherDeps extends AdapterDeps {
  /** Shared encrypted token store from the container (null when TOKEN_ENC_KEY is unset). */
  tokenStore?: TokenStore | null;
}

export interface Publishers {
  youtube: Publisher;
}

function createYoutubePublisher(cfg: AppConfig['publisher']['youtube'], _deps: PublisherDeps): Publisher {
  switch (cfg.provider) {
    case 'fake':
      return createFakePublisher();
    default: {
      const unreachable: never = cfg.provider;
      throw new ConfigError(`unknown publisher.youtube.provider: ${String(unreachable)}`);
    }
  }
}

export function createPublishers(cfg: AppConfig['publisher'], deps: PublisherDeps): Publishers {
  return { youtube: createYoutubePublisher(cfg.youtube, deps) };
}
