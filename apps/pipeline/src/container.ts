import type { AppConfig, LlmClient, Notifier, TopicSource, TtsProvider } from '@eli5/core';
import type { AdapterDeps } from './adapters/deps.js';
import { createLlmClient } from './adapters/llm/index.js';
import { createConsoleNotifier } from './adapters/notify/console.js';
import { createTopicSource } from './adapters/topics/index.js';
import { createTtsProvider } from './adapters/tts/index.js';
import type { Logger } from './logger.js';

/** Everything stages and the orchestrator may use: config, logger, env and the ports. */
export interface Deps extends AdapterDeps {
  topics: TopicSource;
  llm: LlmClient;
  tts: TtsProvider;
  notifier: Notifier;
}

export interface BuildContainerInput {
  config: AppConfig;
  logger: Logger;
  env: Readonly<Record<string, string | undefined>>;
}

/** Composition root: the only module that knows about adapters, and only via their factories. */
export function buildContainer({ config, logger, env }: BuildContainerInput): Deps {
  const deps: AdapterDeps = { config, logger, env };
  return {
    ...deps,
    topics: createTopicSource(config.topics, deps),
    llm: createLlmClient(config.llm, deps),
    tts: createTtsProvider(config.tts, deps),
    notifier: createConsoleNotifier(logger),
  };
}
