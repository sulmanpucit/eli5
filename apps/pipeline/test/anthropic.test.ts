import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LlmConfigSchema, LlmOutputError, FactCheckSchema, ScriptSchema, type Script } from '@eli5/core';
import { createAnthropicLlmClient, type AnthropicLlmConfig } from '../src/adapters/llm/anthropic.js';
import { createLlmClient } from '../src/adapters/llm/index.js';
import {
  factcheckPromptVars,
  loadJargon,
  loadPromptTemplate,
  renderPrompt,
  scriptPromptVars,
} from '../src/adapters/llm/prompts.js';
import { ConfigError } from '../src/config.js';
import { makeTestDeps, repoRoot, silent, type TestDeps } from './helpers/deps.js';
import { writerInput } from './helpers/scripts.js';

const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const scriptFixture = fixture('anthropic-script-response.json');
const factcheckFixture = fixture('anthropic-factcheck-response.json');

const promptsDir = path.join(repoRoot, 'config', 'prompts');
const cfg = LlmConfigSchema.parse({ provider: 'anthropic' }) as AnthropicLlmConfig;
const SAMPLING = ['temperature', 'top_p', 'top_k'];

interface Captured {
  url: string;
  body: Record<string, unknown>;
}

/** fetch mock: answers every request with `response` and records the parsed request body. */
function mockFetch(response: Record<string, unknown>, captured: Captured[]): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    captured.push({ url: String(input instanceof Request ? input.url : input), body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { 'content-type': 'application/json', 'request-id': 'req_test' },
    });
  }) as typeof fetch;
}

function client(response: Record<string, unknown>, captured: Captured[]) {
  return createAnthropicLlmClient(cfg, {
    apiKey: 'sk-ant-test-not-real',
    templates: {
      script: loadPromptTemplate(promptsDir, 'script'),
      factcheck: loadPromptTemplate(promptsDir, 'factcheck'),
      topicSafety: loadPromptTemplate(promptsDir, 'topic-safety'),
      topicDedupe: loadPromptTemplate(promptsDir, 'topic-dedupe'),
    },
    jargon,
    logger: silent,
    fetch: mockFetch(response, captured),
  });
}

const jargon = loadJargon(promptsDir);
const scriptVersion = renderPrompt(loadPromptTemplate(promptsDir, 'script'), scriptPromptVars(jargon, { min: 208, max: 232 })).version;
const factcheckVersion = renderPrompt(loadPromptTemplate(promptsDir, 'factcheck'), factcheckPromptVars(jargon)).version;
const userText = (c: Captured): string => (c.body.messages as Array<{ content: string }>)[0]!.content;
const systemText = (c: Captured): string => JSON.stringify(c.body.system);

const sampleScript = ScriptSchema.parse(JSON.parse((scriptFixture.content as Array<{ text: string }>)[0]!.text)) as Script;

describe('Anthropic LlmClient (CONT-03, CONT-04)', () => {
  it('1: writeScript uses the haiku writer, low effort, a JSON schema format and no sampling params', async () => {
    const captured: Captured[] = [];
    await client(scriptFixture, captured).writeScript(writerInput());
    expect(captured).toHaveLength(1);
    const body = captured[0]!.body;
    expect(captured[0]!.url).toContain('/v1/messages');
    expect(body.model).toBe('claude-haiku-5-5');
    // CR-02: the writer has its own (larger) output budget.
    expect(body.max_tokens).toBe(16000);
    const oc = body.output_config as { effort: string; format: { type: string; schema: unknown } };
    expect(oc.effort).toBe('low');
    expect(oc.format.type).toBe('json_schema');
    expect(oc.format.schema).toBeTypeOf('object');
    for (const k of SAMPLING) expect(Object.keys(body)).not.toContain(k);
    expect(JSON.stringify(body.messages)).toContain('Why is the sky blue?');
  });

  it('first draft: the user message carries structure, hook style, analogy world and word targets, no revision block', async () => {
    const captured: Captured[] = [];
    await client(scriptFixture, captured).writeScript(writerInput());
    const user = userText(captured[0]!);
    expect(user).toContain('Question: Why is the sky blue?');
    expect(user).toContain('Structure: A-classic (hook -> picture -> question -> reveal -> wow -> callback -> close)');
    expect(user).toContain('Hook style: contrast');
    expect(user).toContain('Analogy world: weather');
    expect(user).toContain('Target words: 208-232');
    expect(user).toContain('Cutaways: aim for 1 cutaway beat(s) (0 to 2 allowed)');
    expect(user).not.toContain('Previous script (JSON):');
  });

  it('D-08: the cutaway line follows the input cutawayTarget', async () => {
    for (const n of [0, 2] as const) {
      const captured: Captured[] = [];
      await client(scriptFixture, captured).writeScript(writerInput({ cutawayTarget: n }));
      expect(userText(captured[0]!)).toContain(`Cutaways: aim for ${n} cutaway beat(s)`);
    }
  });

  it('the fact-check request carries every diagram label and value and every cutaway label', async () => {
    const captured: Captured[] = [];
    await client(factcheckFixture, captured).factCheck({ question: 'Why is the sky blue?', script: sampleScript });
    const user = userText(captured[0]!);
    let diagrams = 0;
    let cutaways = 0;
    for (const b of sampleScript.beats) {
      for (const item of b.visual.diagram?.items ?? []) {
        diagrams++;
        expect(user).toContain(JSON.stringify(item.label));
        if (item.value !== null) expect(user).toContain(JSON.stringify(item.value));
      }
      if (b.cutaway) {
        cutaways++;
        expect(user).toContain(JSON.stringify(b.cutaway.label));
      }
    }
    expect(diagrams).toBeGreaterThan(0);
    expect(cutaways).toBeGreaterThan(0);
  });

  it('the system prompt is rendered from jargon.yaml and the targets (no placeholders left)', async () => {
    const captured: Captured[] = [];
    await client(scriptFixture, captured).writeScript(writerInput());
    const system = systemText(captured[0]!);
    expect(system).not.toMatch(/\{\{/);
    expect(system).toContain('molecule -> ');
    expect(system).toContain('208 to 232');
    expect(system).not.toMatch(/onScreenText/i);
  });

  it('WR-05: a revision sends the previous script JSON and only the non-null feedback blocks', async () => {
    const captured: Captured[] = [];
    await client(scriptFixture, captured).writeScript(
      writerInput({
        previous: sampleScript,
        feedback: { fact: '- Claim: "X" [false]. Reason: Y. Fix: Z', lint: '- [banned_word] beat b3: banned word "molecule"', length: null },
      }),
    );
    const user = userText(captured[0]!);
    expect(user).toContain('This is a revision.');
    expect(user).toContain('Previous script (JSON):');
    expect(user).toContain(sampleScript.beats[4]!.narration);
    expect(user).toContain('Fact-check feedback:\n- Claim: "X" [false]. Reason: Y. Fix: Z');
    expect(user).toContain('Lint feedback:\n- [banned_word]');
    expect(user).not.toContain('Length feedback:');
  });

  it('2: factCheck uses the sonnet verifier with high effort and no sampling params', async () => {
    const captured: Captured[] = [];
    await client(factcheckFixture, captured).factCheck({ question: 'Why is the sky blue?', script: sampleScript });
    const body = captured[0]!.body;
    expect(body.model).toBe('claude-sonnet-5-5');
    expect((body.output_config as { effort: string }).effort).toBe('high');
    expect(body.max_tokens).toBe(cfg.verifierMaxTokens);
    for (const k of SAMPLING) expect(Object.keys(body)).not.toContain(k);
    expect(JSON.stringify(body.messages)).toContain('ripples on a pond');
    expect(systemText(captured[0]!)).not.toMatch(/\{\{/);
  });

  it('3: parses fixtures into a valid Script / FactCheck with sha256 prompt versions', async () => {
    const w = await client(scriptFixture, []).writeScript(writerInput());
    expect(ScriptSchema.parse(w.output)).toEqual(w.output);
    expect(w).toMatchObject({ provider: 'anthropic', model: 'claude-haiku-5-5', promptVersion: scriptVersion });
    expect(w.promptVersion).toMatch(/^[0-9a-f]{12}$/);

    const f = await client(factcheckFixture, []).factCheck({ question: 'Why is the sky blue?', script: sampleScript });
    expect(FactCheckSchema.parse(f.output).claims).toHaveLength(3);
    expect(f).toMatchObject({ provider: 'anthropic', model: 'claude-sonnet-5-5', promptVersion: factcheckVersion });
  });

  it('D-19: every result carries the token usage from msg.usage', async () => {
    const w = await client({ ...scriptFixture, usage: { input_tokens: 1200, output_tokens: 800 } }, []).writeScript(writerInput());
    expect(w.usage).toEqual({ inputTokens: 1200, outputTokens: 800 });
    const f = await client(factcheckFixture, []).factCheck({ question: 'Why is the sky blue?', script: sampleScript });
    expect(f.usage).toEqual({ inputTokens: 812, outputTokens: 356 });
  });

  it('D-19: config defaults carry the haiku and sonnet prices for the cost estimate', () => {
    expect(cfg.pricing['claude-haiku-5-5']).toEqual({ inputPerMTok: 0.1, outputPerMTok: 0.5 });
    expect(cfg.pricing['claude-sonnet-5-5']).toEqual({ inputPerMTok: 2, outputPerMTok: 10 });
  });

  it.each(['refusal', 'max_tokens'])('4: stop_reason %s throws LlmOutputError with the role', async (stop) => {
    const res = { ...factcheckFixture, stop_reason: stop };
    const err = await client(res, [])
      .factCheck({ question: 'q?', script: sampleScript })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmOutputError);
    expect(err).toMatchObject({ stopReason: stop, role: 'verifier' });

    const err2 = await client({ ...scriptFixture, stop_reason: stop }, [])
      .writeScript(writerInput({ question: 'q?', category: 'c' }))
      .catch((e: unknown) => e);
    expect(err2).toMatchObject({ stopReason: stop, role: 'writer' });
  });

  it('4: unparseable output throws LlmOutputError (parse_error)', async () => {
    const res = { ...scriptFixture, content: [{ type: 'text', text: '{"angle": 42' }] };
    const err = await client(res, [])
      .writeScript(writerInput({ question: 'q?', category: 'c' }))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmOutputError);
    expect(err).toMatchObject({ stopReason: 'parse_error', role: 'writer' });
  });

  it('4: schema-invalid output throws LlmOutputError', async () => {
    const res = { ...scriptFixture, content: [{ type: 'text', text: JSON.stringify({ angle: 'x', beats: [] }) }] };
    const err = await client(res, [])
      .writeScript(writerInput({ question: 'q?', category: 'c' }))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmOutputError);
  });
});

/** A minimal Messages API response whose text is `output` as JSON. */
function textResponse(output: unknown, stop = 'end_turn'): Record<string, unknown> {
  return {
    ...factcheckFixture,
    model: 'claude-haiku-5-5',
    content: [{ type: 'text', text: JSON.stringify(output) }],
    stop_reason: stop,
  };
}

describe('Anthropic topic classifier (CONT-02, D-12)', () => {
  it('classifyTopic uses the classifier model and effort, the D-13 prompt and no sampling params', async () => {
    const captured: Captured[] = [];
    const res = await client(textResponse({ verdict: 'ok', reason: 'body curiosity' }), captured).classifyTopic({
      question: 'Why do we yawn?',
      category: 'everyday-life-body',
    });
    expect(res.output).toEqual({ verdict: 'ok', reason: 'body curiosity' });
    const body = captured[0]!.body;
    expect(body.model).toBe(cfg.classifierModel);
    expect(body.max_tokens).toBe(cfg.classifierMaxTokens);
    expect((body.output_config as { effort: string }).effort).toBe('low');
    for (const k of SAMPLING) expect(Object.keys(body)).not.toContain(k);
    expect(userText(captured[0]!)).toContain('Question: Why do we yawn?');
    const system = systemText(captured[0]!);
    expect(system).toContain('medical_advice');
    expect(system).toContain('curiosity about how the body works is ok');
  });

  it('a verdict outside the closed enum is an LlmOutputError with role classifier (T-02-08)', async () => {
    const err = await client(textResponse({ verdict: 'fine', reason: 'x' }), [])
      .classifyTopic({ question: 'Why do we yawn?', category: 'everyday-life-body' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmOutputError);
    expect((err as LlmOutputError).role).toBe('classifier');
  });

  it('sameQuestion sends both questions to the dedupe prompt', async () => {
    const captured: Captured[] = [];
    const res = await client(textResponse({ same: true, reason: 'synonyms' }), captured).sameQuestion({
      a: 'Why is the ocean salty?',
      b: 'Why is the sea salty?',
    });
    expect(res.output.same).toBe(true);
    expect(userText(captured[0]!)).toContain('Question A: Why is the ocean salty?');
    expect(userText(captured[0]!)).toContain('Question B: Why is the sea salty?');
    expect(systemText(captured[0]!)).toContain('75-second explainer');
  });
});

describe('createLlmClient anthropic factory', () => {
  let t: TestDeps | undefined;
  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  it('5: missing ANTHROPIC_API_KEY throws ConfigError naming the variable', async () => {
    t = await makeTestDeps();
    expect(() => createLlmClient(cfg, { ...t!.deps, env: {} })).toThrow(ConfigError);
    expect(() => createLlmClient(cfg, { ...t!.deps, env: {} })).toThrow(/ANTHROPIC_API_KEY/);
  });

  it('builds a client when the key is present', async () => {
    t = await makeTestDeps();
    const llm = createLlmClient(cfg, { ...t.deps, env: { ANTHROPIC_API_KEY: 'sk-ant-x' } });
    expect(typeof llm.writeScript).toBe('function');
  });

  it('config defaults: haiku writer, sonnet verifier, low/high effort', () => {
    expect(cfg).toMatchObject({
      writerModel: 'claude-haiku-5-5',
      verifierModel: 'claude-sonnet-5-5',
      writerEffort: 'low',
      verifierEffort: 'high',
    });
  });
});
