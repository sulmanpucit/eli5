import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import {
  FactCheckSchema,
  LlmOutputError,
  SameQuestionSchema,
  ScriptSchema,
  TopicSafetySchema,
  type AnthropicLlmConfigSchema,
  type FactCheck,
  type JargonConfig,
  type LlmClient,
  type LlmResult,
  type SameQuestion,
  type Script,
  type TopicSafety,
  type WriteScriptInput,
} from '@eli5/core';
import type { z } from 'zod';
import type { Logger } from '../../logger.js';
import { factcheckPromptVars, renderPrompt, scriptPromptVars, type LoadedPrompt } from './prompts.js';

export type AnthropicLlmConfig = z.infer<typeof AnthropicLlmConfigSchema>;

export interface AnthropicLlmDeps {
  apiKey: string;
  /** Raw prompt templates (config/prompts/*.md); rendered per call with the jargon lists and targets. */
  templates: { script: string; factcheck: string; topicSafety: string; topicDedupe: string };
  /** D-06: the single word-list source (config/prompts/jargon.yaml). */
  jargon: JargonConfig;
  logger: Logger;
  /** Injectable fetch (tests mock HTTP with it). */
  fetch?: typeof fetch;
}

type Role = 'writer' | 'verifier' | 'classifier';

interface CallSpec<T> {
  role: Role;
  model: string;
  effort: AnthropicLlmConfig['writerEffort'];
  /** CR-02: the role's own output budget. */
  maxTokens: number;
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
        max_tokens: spec.maxTokens,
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
    // D-19: usage is returned (and stored in the stage meta by the topic loop), not only debug-logged.
    const usage = msg.usage
      ? { inputTokens: msg.usage.input_tokens ?? 0, outputTokens: msg.usage.output_tokens ?? 0 }
      : undefined;
    return {
      output: checked.data,
      provider: 'anthropic',
      model: spec.model,
      promptVersion: spec.prompt.version,
      ...(usage ? { usage } : {}),
    };
  }

  return {
    writeScript(input): Promise<LlmResult<Script>> {
      return call({
        role: 'writer',
        model: cfg.writerModel,
        effort: cfg.writerEffort,
        maxTokens: cfg.writerMaxTokens,
        prompt: renderPrompt(deps.templates.script, scriptPromptVars(deps.jargon, input.targetWords)),
        user: buildWriterMessage(input),
        schema: ScriptSchema,
      });
    },

    factCheck({ question, script }): Promise<LlmResult<FactCheck>> {
      const user = [`Question: ${question}`, '', 'Script (JSON):', JSON.stringify(script, null, 2)].join('\n');
      return call({
        role: 'verifier',
        model: cfg.verifierModel,
        effort: cfg.verifierEffort,
        maxTokens: cfg.verifierMaxTokens,
        prompt: renderPrompt(deps.templates.factcheck, factcheckPromptVars(deps.jargon)),
        user,
        schema: FactCheckSchema,
      });
    },

    classifyTopic({ question, category }): Promise<LlmResult<TopicSafety>> {
      // T-02-08: the question is data; the verdict is a closed enum validated by Zod.
      return call({
        role: 'classifier',
        model: cfg.classifierModel,
        effort: cfg.classifierEffort,
        maxTokens: cfg.classifierMaxTokens,
        prompt: renderPrompt(deps.templates.topicSafety, {}),
        user: [`Category: ${category}`, `Question: ${question}`].join('\n'),
        schema: TopicSafetySchema,
      });
    },

    sameQuestion({ a, b }): Promise<LlmResult<SameQuestion>> {
      return call({
        role: 'classifier',
        model: cfg.classifierModel,
        effort: cfg.classifierEffort,
        maxTokens: cfg.classifierMaxTokens,
        prompt: renderPrompt(deps.templates.topicDedupe, {}),
        user: [`Question A: ${a}`, `Question B: ${b}`].join('\n'),
        schema: SameQuestionSchema,
      });
    },
  };
}

/**
 * WR-05 / RESEARCH Pattern 2: the writer user message. A revision carries the previous script as JSON
 * plus only the feedback blocks that asked for changes, so the writer edits instead of starting over.
 */
export function buildWriterMessage(input: WriteScriptInput): string {
  const parts = [
    `Question: ${input.question}`,
    `Category: ${input.category}`,
    `Structure: ${input.variation.structure} (${input.structureRoles.join(' -> ')})`,
    `Hook style: ${input.variation.hookStyle}`,
    `Analogy world: ${input.variation.analogyWorld}`,
    `Cutaways: aim for ${input.cutawayTarget} cutaway beat(s) (0 to 2 allowed)`,
    `Target words: ${input.targetWords.min}-${input.targetWords.max}`,
  ];
  if (input.previous) {
    parts.push('', 'This is a revision.', 'Previous script (JSON):', JSON.stringify(input.previous, null, 2));
    const { fact, lint, length } = input.feedback;
    if (fact) parts.push('', 'Fact-check feedback:', fact);
    if (lint) parts.push('', 'Lint feedback:', lint);
    if (length) parts.push('', 'Length feedback:', length);
  }
  return parts.join('\n');
}
