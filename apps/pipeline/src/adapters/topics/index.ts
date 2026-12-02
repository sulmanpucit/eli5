import type { AppConfig, TopicSource } from '@eli5/core';
import { ConfigError } from '../../config.js';
import type { AdapterDeps } from '../deps.js';
import { createFakeTopicSource } from './fake.js';
import { createSeedFileTopicSource } from './seed-file.js';

export function createTopicSource(cfg: AppConfig['topics'], deps: AdapterDeps): TopicSource {
  switch (cfg.provider) {
    case 'fake':
      return createFakeTopicSource();
    case 'seed-file':
      return createSeedFileTopicSource({ seedsFile: deps.config.paths.seedsFile, repo: deps.repo, rotation: cfg.rotation });
    default: {
      const unreachable: never = cfg;
      throw new ConfigError(`unknown topics.provider: ${String((unreachable as { provider: unknown }).provider)}`);
    }
  }
}
