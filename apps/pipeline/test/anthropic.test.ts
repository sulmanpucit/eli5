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
    templates: { script: loadPromptTemplate(promptsDir, 'script'), factcheck: loadPromptTemplate(promptsDir, 'factcheck') },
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
    expect(body.max_tokens).toBeGreaterThanOrEqual(4000);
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
    expect(user).not.toContain('Previous script (JSON):');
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
