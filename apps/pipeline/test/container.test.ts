import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RenderPropsSchema } from '@eli5/core';
import { buildContainer } from '../src/container.js';
import { ConfigError, loadConfig } from '../src/config.js';
import { runPipeline } from '../src/orchestrator/run.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');
const silent = pino({ level: 'silent' });

describe('loadConfig', () => {
  it('defaults to all-fake providers with absolute paths under the repo root', () => {
    const cfg = loadConfig({ root: repoRoot, env: {} });
    expect(cfg.topics.provider).toBe('fake');
    expect(cfg.llm.provider).toBe('fake');
    expect(cfg.tts.provider).toBe('fake');
    expect(cfg.channel.name).toBe('ELI5 Channel (placeholder)');
    for (const p of [cfg.paths.runsDir, cfg.paths.seedsFile, cfg.paths.promptsDir]) {
      expect(path.isAbsolute(p)).toBe(true);
      expect(p.startsWith(repoRoot + path.sep)).toBe(true);
    }
    expect(cfg.paths.runsDir).toBe(path.join(repoRoot, 'runs'));
    expect(cfg.render.captions).toEqual({ windowMs: 1600, minWords: 3, maxWords: 5 });
  });

  it('applies ENV_OVERRIDES (ELI5_RUNS_DIR)', () => {
    const cfg = loadConfig({ root: repoRoot, env: { ELI5_RUNS_DIR: '/tmp/eli5-x/runs' } });
    expect(cfg.paths.runsDir).toBe('/tmp/eli5-x/runs');
  });

  it('rejects an unknown provider with a ConfigError that names the path but not env values', () => {
    const env = { ELI5_TTS_PROVIDER: 'nope', UNRELATED_SECRET: 'sk-supersecret-123' };
    let err: unknown;
    try {
      loadConfig({ root: repoRoot, env });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConfigError);
    const msg = (err as Error).message;
    expect(msg).toContain('tts.provider');
    expect(msg).not.toContain('sk-supersecret-123');
  });
});

describe('buildContainer', () => {
  let tmp: string;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-container-'));
  });

  afterAll(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  it('wires fake topics/llm/tts adapters and the console notifier from the default config', async () => {
    const config = loadConfig({ root: repoRoot, env: {} });
    const deps = buildContainer({ config, logger: silent, env: {} });

    const topic = await deps.topics.next({});
    expect(topic).toEqual({ id: 'fake-001', question: 'Why is the sky blue?', category: 'science-nature', source: 'fake' });

    const cli = await deps.topics.next({ override: 'Why do cats purr?' });
    expect(cli.source).toBe('cli');
    expect(cli.category).toBe('cli');
    expect(cli.id).toMatch(/^cli-[0-9a-f]{8}$/);

    const script = await deps.llm.writeScript({ question: topic.question, category: topic.category, feedback: null });
    expect(script.provider).toBe('fake');
    expect(script.output.hook).toBe(topic.question);
    expect(script.output.beats.map((b) => b.kind)).toEqual(['explanation', 'analogy', 'twist']);

    const fc = await deps.llm.factCheck({ question: topic.question, script: script.output });
    expect(fc.output.claims.length).toBeGreaterThan(0);
    expect(fc.output.claims.every((c) => c.label === 'accurate')).toBe(true);
    expect(fc.promptVersion).toBe('fake-v1');

    await expect(deps.notifier.alert({ level: 'info', stage: 'test', message: 'hello' })).resolves.toBeUndefined();
  });

  it('fake LLM returns a misleading claim when failFactCheck is set', async () => {
    const config = loadConfig({ root: repoRoot, env: {} });
    config.llm = { provider: 'fake', failFactCheck: true };
    const deps = buildContainer({ config, logger: silent, env: {} });
    const script = await deps.llm.writeScript({ question: 'Q?', category: 'c', feedback: null });
    const fc = await deps.llm.factCheck({ question: 'Q?', script: script.output });
    expect(fc.output.claims.some((c) => c.label === 'misleading')).toBe(true);
  });

  it('fake TTS writes a RIFF/WAVE file and leading-space captions', async () => {
    const config = loadConfig({ root: repoRoot, env: {} });
    const deps = buildContainer({ config, logger: silent, env: {} });
    const res = await deps.tts.synthesize({ text: 'Why is the sky blue today?', outDir: tmp });

    expect(res.audioFile).toBe('narration.wav');
    const wav = await readFile(path.join(tmp, res.audioFile));
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.length).toBeGreaterThan(44);

    expect(res.captions).toHaveLength(6);
    expect(res.captions[0]!.text).toBe('Why');
    for (const c of res.captions.slice(1)) expect(c.text.startsWith(' ')).toBe(true);
    expect(res.captions[1]).toMatchObject({ startMs: 400, endMs: 800, timestampMs: 600, confidence: null });
  });
});

describe('runPipeline', () => {
  let tmp: string;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-run-'));
  });

  afterAll(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  it('stops at the fact-check gate: outcome exhausted, error alert, TTS never called (D-09, D-11)', async () => {
    const config = loadConfig({ root: repoRoot, env: { ELI5_RUNS_DIR: path.join(tmp, 'runs-fail') } });
    config.llm = { provider: 'fake', failFactCheck: true };
    const deps = buildContainer({ config, logger: silent, env: {} });
    const ttsSpy = vi.spyOn(deps.tts, 'synthesize');
    const alertSpy = vi.spyOn(deps.notifier, 'alert');

    const summary = await runPipeline(deps, {});
    expect(summary.outcome).toBe('exhausted');
    expect(summary.videoPath).toBeNull();
    expect(ttsSpy).toHaveBeenCalledTimes(0);
    expect(alertSpy).toHaveBeenCalledWith(expect.objectContaining({ level: 'error', stage: 'factcheck' }));
  });

  it(
    'writes script/factcheck/props JSON and sets durationMs = last caption endMs + tailMs',
    async () => {
      const runsDir = path.join(tmp, 'runs-ok');
      const config = loadConfig({ root: repoRoot, env: { ELI5_RUNS_DIR: runsDir } });
      const deps = buildContainer({ config, logger: silent, env: {} });

      const summary = await runPipeline(deps, { topicOverride: 'Why do cats purr?' });
      expect(summary.outcome).toBe('rendered');
      expect(summary.jobId).toMatch(/^j_\d{14}_[0-9a-f]{6}$/);
      const jobDir = path.join(runsDir, summary.jobId);
      expect(summary.videoPath).toBe(path.join(jobDir, 'video.mp4'));
      expect(existsSync(summary.videoPath!)).toBe(true);

      for (const f of ['script.json', 'factcheck.json', 'props.json']) expect(existsSync(path.join(jobDir, f))).toBe(true);
      const props = RenderPropsSchema.parse(JSON.parse(await readFile(path.join(jobDir, 'props.json'), 'utf8')));
      expect(props.hook).toBe('Why do cats purr?');
      expect(props.durationMs).toBe(props.captions.at(-1)!.endMs + config.render.tailMs);
      expect(props.audioFile).toBe('narration.wav');
      expect(existsSync(path.join(jobDir, 'public', 'narration.wav'))).toBe(true);
    },
    300_000,
  );
});
