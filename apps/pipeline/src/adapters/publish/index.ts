import type { AppConfig, PlatformId, Publisher, TokenStore } from '@eli5/core';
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

/**
 * PUB-07 / D-20: one publisher per enabled platform. `youtube` is typed as always present because
 * createPublishers can only succeed with YouTube enabled today (every other platform fails closed until its
 * Phase 6 adapter exists, and zero enabled platforms is a ConfigError). Phase 6 relaxes this.
 */
export type Publishers = { youtube: Publisher } & Partial<Record<Exclude<PlatformId, 'youtube'>, Publisher>>;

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

/**
 * PUB-07 / D-20 (T-04-04-01): fail closed at container build time, before any paid call. An enabled
 * platform without an adapter, or no enabled platform at all, is a ConfigError.
 */
export function createPublishers(
  cfg: Pick<AppConfig, 'publisher' | 'publishing'>,
  deps: PublisherDeps,
): Publishers {
  const platforms = cfg.publishing.platforms;
  for (const platform of ['tiktok', 'instagram', 'facebook'] as const) {
    if (platforms[platform]) {
      throw new ConfigError(`${platform} is enabled in publishing.platforms but has no publisher until Phase 6; set it to false`);
    }
  }
  if (!platforms.youtube) {
    throw new ConfigError(
      'no platform enabled in publishing.platforms; to pause publishing use the kill switch (ELI5_KILL_SWITCH=1) instead',
    );
  }
  return { youtube: createYoutubePublisher(cfg.publisher.youtube, deps) };
}
