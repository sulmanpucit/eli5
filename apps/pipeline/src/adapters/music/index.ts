import type { AppConfig, MusicSource } from '@eli5/core';
import { ConfigError } from '../../config.js';
import type { AdapterDeps } from '../deps.js';
import { createFakeMusicSource } from './fake.js';
import { createLibraryMusicSource } from './library.js';

export function createMusicSource(cfg: AppConfig['music'], deps: AdapterDeps): MusicSource {
  const provider = cfg.provider;
  switch (provider) {
    case 'fake':
      return createFakeMusicSource({ runsDir: deps.config.paths.runsDir });
    case 'library':
      return createLibraryMusicSource({ manifestFile: cfg.manifest, musicDir: deps.config.paths.musicDir });
    default: {
      const unreachable: never = provider;
      throw new ConfigError(`unknown music.provider: ${String(unreachable)}`);
    }
  }
}
