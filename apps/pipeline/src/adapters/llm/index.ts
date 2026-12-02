import type { AppConfig, LlmClient } from '@eli5/core';
import { ConfigError } from '../../config.js';
import type { AdapterDeps } from '../deps.js';
import { createAnthropicLlmClient } from './anthropic.js';
import { createFakeLlmClient } from './fake.js';
import { loadJargon, loadPromptTemplate } from './prompts.js';

export function createLlmClient(cfg: AppConfig['llm'], deps: AdapterDeps): LlmClient {
  switch (cfg.provider) {
    case 'fake':
      return createFakeLlmClient(cfg);
    case 'anthropic': {
      // T-01-15: the key comes from env only; the error names the variable, never a value.
      const apiKey = deps.env.ANTHROPIC_API_KEY;
      if (!apiKey) throw new ConfigError('ANTHROPIC_API_KEY is required when llm.provider=anthropic');
      const promptsDir = deps.config.paths.promptsDir;
      return createAnthropicLlmClient(cfg, {
        apiKey,
        templates: {
          script: loadPromptTemplate(promptsDir, 'script'),
          factcheck: loadPromptTemplate(promptsDir, 'factcheck'),
          topicSafety: loadPromptTemplate(promptsDir, 'topic-safety'),
          topicDedupe: loadPromptTemplate(promptsDir, 'topic-dedupe'),
        },
        jargon: loadJargon(promptsDir),
        logger: deps.logger,
      });
    }
    default: {
      const unreachable: never = cfg;
      throw new ConfigError(`unknown llm.provider: ${String((unreachable as { provider: unknown }).provider)}`);
    }
  }
}
