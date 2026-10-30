import type { AppConfig, LlmClient, Notifier, TopicSource, TtsProvider } from '@eli5/core';
import type { AdapterDeps } from './adapters/deps.js';
import { createLlmClient } from './adapters/llm/index.js';
import { createConsoleNotifier } from './adapters/notify/console.js';
import { createPublishers, type Publishers } from './adapters/publish/index.js';
import { createTopicSource } from './adapters/topics/index.js';
import { createTtsProvider } from './adapters/tts/index.js';
import { openDb } from './db/client.js';
import { createRepo } from './db/repo.js';
import type { Logger } from './logger.js';

/** Everything stages and the orchestrator may use: config, logger, env, repo and the ports. */
export interface Deps extends AdapterDeps {
  topics: TopicSource;
  llm: LlmClient;
  tts: TtsProvider;
  notifier: Notifier;
  publishers: Publishers;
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
  return {
    ...deps,
    topics: createTopicSource(config.topics, deps),
    llm: createLlmClient(config.llm, deps),
    tts: createTtsProvider(config.tts, deps),
    notifier: createConsoleNotifier(logger),
    publishers: createPublishers(config.publisher, deps),
    closeDb: close,
  };
}
