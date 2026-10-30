import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import {
  FactCheckSchema,
  LlmOutputError,
  ScriptSchema,
  type AnthropicLlmConfigSchema,
  type FactCheck,
  type LlmClient,
  type LlmResult,
  type Script,
} from '@eli5/core';
import type { z } from 'zod';
import type { Logger } from '../../logger.js';
import type { LoadedPrompt } from './prompts.js';

export type AnthropicLlmConfig = z.infer<typeof AnthropicLlmConfigSchema>;

export interface AnthropicLlmDeps {
  apiKey: string;
  prompts: { script: LoadedPrompt; factcheck: LoadedPrompt };
  logger: Logger;
  /** Injectable fetch (tests mock HTTP with it). */
  fetch?: typeof fetch;
}

type Role = 'writer' | 'verifier';

interface CallSpec<T> {
  role: Role;
  model: string;
  effort: AnthropicLlmConfig['writerEffort'];
  prompt: LoadedPrompt;
  user: string;
  schema: z.ZodType<T>;
}

/**
 * CONT-03 / CONT-04: structured output through client.messages.parse + zodOutputFormat.
 * The request never carries sampling parameters (API version 2026-10-21 rejects them); variety comes
 * from the prompt. Anything other than a clean end_turn with parsed output is an LlmOutputError,
 * which the topic loop counts as a failure, never a pass (T-01-12, T-01-14).
 */
export function createAnthropicLlmClient(cfg: AnthropicLlmConfig, deps: AnthropicLlmDeps): LlmClient {
  const client = new Anthropic({
    apiKey: deps.apiKey,
    maxRetries: 2,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
  });
  const log = deps.logger.child({ adapter: 'llm.anthropic' });

  async function call<T>(spec: CallSpec<T>): Promise<LlmResult<T>> {
    let msg;
    try {
      msg = await client.messages.parse({
        model: spec.model,
        max_tokens: cfg.maxTokens,
        system: spec.prompt.text,
        messages: [{ role: 'user', content: spec.user }],
        output_config: { format: zodOutputFormat(spec.schema), effort: spec.effort },
      });
    } catch (e) {
      // HTTP, auth, rate-limit and connection errors propagate (the job stays resumable).
      if (e instanceof Anthropic.APIError) throw e;
      log.warn({ role: spec.role, error: (e as Error).name }, 'structured output did not parse');
      throw new LlmOutputError('parse_error', spec.role, `${spec.role} output did not parse: ${(e as Error).message}`);
    }

    log.debug(
      { role: spec.role, model: spec.model, stopReason: msg.stop_reason, usage: msg.usage },
      'anthropic call finished',
    );
    if (msg.stop_reason !== 'end_turn' || msg.parsed_output == null) {
      throw new LlmOutputError(msg.stop_reason ?? null, spec.role);
    }
    const checked = spec.schema.safeParse(msg.parsed_output);
    if (!checked.success) throw new LlmOutputError('parse_error', spec.role, `${spec.role} output failed schema validation`);
    return { output: checked.data, provider: 'anthropic', model: spec.model, promptVersion: spec.prompt.version };
  }

  return {
    writeScript({ question, category, feedback }): Promise<LlmResult<Script>> {
      const parts = [`Question: ${question}`, `Category: ${category}`];
      if (feedback) {
        parts.push(
          '',
          'This is a revision. The fact-checker flagged these problems in your previous script. Fix each listed claim:',
          feedback,
        );
      }
      return call({
        role: 'writer',
        model: cfg.writerModel,
        effort: cfg.writerEffort,
        prompt: deps.prompts.script,
        user: parts.join('\n'),
        schema: ScriptSchema,
      });
    },

    factCheck({ question, script }): Promise<LlmResult<FactCheck>> {
      const user = [`Question: ${question}`, '', 'Script (JSON):', JSON.stringify(script, null, 2)].join('\n');
      return call({
        role: 'verifier',
        model: cfg.verifierModel,
        effort: cfg.verifierEffort,
        prompt: deps.prompts.factcheck,
        user,
        schema: FactCheckSchema,
      });
    },
  };
}
