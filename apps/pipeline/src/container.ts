import type { AppConfig, LlmClient, MusicSource, Notifier, StockSource, TokenStore, TopicSource, TtsProvider } from '@eli5/core';
import type { AdapterDeps } from './adapters/deps.js';
import { createLlmClient } from './adapters/llm/index.js';
import { createMusicSource } from './adapters/music/index.js';
import { createCompositeNotifier } from './adapters/notify/composite.js';
import { createConsoleNotifier } from './adapters/notify/console.js';
import { telegramFromEnv } from './adapters/notify/telegram.js';
import { createPublishers, type Publishers } from './adapters/publish/index.js';
import { createStockSources } from './adapters/stock/index.js';
import { createTopicSource } from './adapters/topics/index.js';
import { createTtsProvider } from './adapters/tts/index.js';
import { openDb } from './db/client.js';
import { createRepo } from './db/repo.js';
import type { Logger } from './logger.js';
import { loadEncryptionKey } from './security/crypto.js';
import { createTokenStore } from './security/token-store.js';

/** Everything stages and the orchestrator may use: config, logger, env, repo and the ports. */
export interface Deps extends AdapterDeps {
  topics: TopicSource;
  llm: LlmClient;
  tts: TtsProvider;
  /** AUD-04: music bed source (library = YouTube Audio Library manifest, fake = generated bed). */
  music: MusicSource;
  /** VID-03 / D-09: stock footage sources in search order (real = Pexels then Pixabay, fake = generated clip). */
  stock: StockSource[];
  notifier: Notifier;
  publishers: Publishers;
  /**
   * Encrypted OAuth token store (FND-05). Built only when TOKEN_ENC_KEY is set, so fake runs need
   * no key. A real publisher without a key fails at build time (adapters/publish/index.ts).
   */
  tokenStore: TokenStore | null;
  /** Close the libSQL client. Call once, before the process exits. */
  closeDb(): void;
}

export interface BuildContainerInput {
  config: AppConfig;
  logger: Logger;
  env: Readonly<Record<string, string | undefined>>;
}

/**
 * Composition root: the only module that knows about adapters, and only via their factories.
 * Opens libSQL (migrations apply automatically) before wiring the ports.
 */
export async function buildContainer({ config, logger, env }: BuildContainerInput): Promise<Deps> {
  const { db, close } = await openDb(config.db);
  const deps: AdapterDeps = { config, logger, env, repo: createRepo(db) };
  try {
    const tokenStore = env.TOKEN_ENC_KEY ? createTokenStore({ repo: deps.repo, key: loadEncryptionKey(env), logger }) : null;
    // D-13: Telegram joins the console notifier only when both TELEGRAM_* vars are set (names only are logged).
    const telegram = telegramFromEnv(env, logger);
    logger.info({ notifier: telegram ? 'console+telegram' : 'console' }, 'notifier');
    return {
      ...deps,
      tokenStore,
      topics: createTopicSource(config.topics, deps),
      llm: createLlmClient(config.llm, deps),
      tts: createTtsProvider(config.tts, deps),
      music: createMusicSource(config.music, deps),
      stock: createStockSources(config.stock, deps),
      notifier: createCompositeNotifier(createConsoleNotifier(logger), telegram),
      publishers: createPublishers(config.publisher, { ...deps, tokenStore }),
      closeDb: close,
    };
  } catch (e) {
    // A missing secret (ConfigError) must not leak the open libSQL client.
    close();
    throw e;
  }
}
