import type { AppConfig, Publisher, TokenStore } from '@eli5/core';
import { ConfigError } from '../../config.js';
import type { AdapterDeps } from '../deps.js';
import { requireGoogleOAuthClient } from '../../oauth/youtube-helper.js';
import { loadEncryptionKey } from '../../security/crypto.js';
import { createTokenStore } from '../../security/token-store.js';
import { createFakePublisher } from './fake.js';
import { createYoutubePublisher as createRealYoutubePublisher } from './youtube.js';

export interface PublisherDeps extends AdapterDeps {
  /** Shared encrypted token store from the container (null when TOKEN_ENC_KEY is unset). */
  tokenStore?: TokenStore | null;
}

export interface Publishers {
  youtube: Publisher;
}

function createYoutubePublisher(cfg: AppConfig['publisher']['youtube'], deps: PublisherDeps): Publisher {
  switch (cfg.provider) {
    case 'fake':
      return createFakePublisher();
    case 'youtube': {
      // Fail fast at container build time, before any LLM spend: names the variable, never its value.
      requireGoogleOAuthClient(deps.env);
      const tokenStore =
        deps.tokenStore ?? createTokenStore({ repo: deps.repo, key: loadEncryptionKey(deps.env), logger: deps.logger });
      return createRealYoutubePublisher({ config: cfg, tokenStore, logger: deps.logger, env: deps.env });
    }
    default: {
      const unreachable: never = cfg;
      throw new ConfigError(`unknown publisher.youtube.provider: ${String((unreachable as { provider: unknown }).provider)}`);
    }
  }
}

export function createPublishers(cfg: AppConfig['publisher'], deps: PublisherDeps): Publishers {
  return { youtube: createYoutubePublisher(cfg.youtube, deps) };
}
