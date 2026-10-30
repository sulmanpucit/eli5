import type { AppConfig, TopicSource } from '@eli5/core';
import { ConfigError } from '../../config.js';
import type { AdapterDeps } from '../deps.js';
import { createFakeTopicSource } from './fake.js';

export function createTopicSource(cfg: AppConfig['topics'], _deps: AdapterDeps): TopicSource {
  switch (cfg.provider) {
    case 'fake':
      return createFakeTopicSource();
    default: {
      const unreachable: never = cfg.provider;
      throw new ConfigError(`unknown topics.provider: ${String(unreachable)}`);
    }
  }
}
