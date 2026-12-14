import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RenderPropsSchema } from '@eli5/core';
import { ConfigError, loadConfig } from '../src/config.js';
import { runPipeline } from '../src/orchestrator/run.js';
import { makeTestDeps } from './helpers/deps.js';
import { writerInput } from './helpers/scripts.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');

describe('loadConfig', () => {
  it('defaults to fake llm/tts, seed-file topics and absolute paths under the repo root', () => {
    const cfg = loadConfig({ root: repoRoot, env: {} });
    expect(cfg.topics.provider).toBe('seed-file');
    expect(cfg.db.url).toBe(`file:${path.join(repoRoot, '.data', 'state.db')}`);
    expect(cfg.llm.provider).toBe('fake');
    expect(cfg.tts.provider).toBe('fake');
    expect(cfg.channel.name).toBe('ELI5 Channel (placeholder)');
    for (const p of [cfg.paths.runsDir, cfg.paths.seedsFile, cfg.paths.promptsDir]) {
      expect(path.isAbsolute(p)).toBe(true);
      expect(p.startsWith(repoRoot + path.sep)).toBe(true);
    }
    expect(cfg.paths.runsDir).toBe(path.join(repoRoot, 'runs'));
    expect(cfg.render.captions).toEqual({ mode: 'sentence', windowMs: 1400, minWords: 3, maxWords: 5 });
  });

  it('selects the DB from DATABASE_URL, and TURSO_DATABASE_URL wins over it', () => {
    expect(loadConfig({ root: repoRoot, env: { DATABASE_URL: 'file:/tmp/x/s.db' } }).db.url).toBe('file:/tmp/x/s.db');
    const turso = loadConfig({
      root: repoRoot,
      env: { DATABASE_URL: 'file:/tmp/x/s.db', TURSO_DATABASE_URL: 'libsql://db.example.turso.io', TURSO_AUTH_TOKEN: 't' },
    });
    expect(turso.db).toEqual({ url: 'libsql://db.example.turso.io', authToken: 't' });
    expect(loadConfig({ root: repoRoot, env: { DATABASE_URL: 'file:rel/s.db' } }).db.url).toBe(
      `file:${path.join(repoRoot, 'rel', 's.db')}`,
    );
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
    const t = await makeTestDeps({ tmp, config: (c) => (c.topics = { ...c.topics, provider: 'fake' }) });
    const { deps } = t;

    const topic = await deps.topics.next({});
    expect(topic).toEqual({ id: 'fake-001', question: 'Why is the sky blue?', category: 'science-nature', source: 'fake' });

    const cli = await deps.topics.next({ override: 'Why do cats purr?' });
    expect(cli.source).toBe('cli');
    expect(cli.category).toBe('cli');
    expect(cli.id).toMatch(/^cli-[0-9a-f]{8}$/);

    const script = await deps.llm.writeScript(writerInput({ question: topic.question, category: topic.category }));
    expect(script.provider).toBe('fake');
    expect(script.output.beats[0]!.narration.startsWith(topic.question)).toBe(true);
    expect(script.output.beats.map((b) => b.role)).toEqual(['hook', 'picture', 'picture', 'question', 'reveal', 'wow', 'callback', 'close']);

    const fc = await deps.llm.factCheck({ question: topic.question, script: script.output });
    expect(fc.output.claims.length).toBeGreaterThan(0);
    expect(fc.output.claims.every((c) => c.label === 'accurate')).toBe(true);
    expect(fc.promptVersion).toBe('fake-v2');

    await expect(deps.notifier.alert({ level: 'info', stage: 'test', message: 'hello' })).resolves.toBeUndefined();

    // AUD-04: the default music source is the generated fake bed (FND-01: no committed tracks needed).
    expect(deps.config.music.provider).toBe('fake');
    const bed = await deps.music.pick({ minDurationSec: 70, excludeTrackId: null, platform: 'youtube', seed: 'j_container' });
    expect(bed).toMatchObject({ id: 'fake-bed', attributionRequired: false });
    expect(existsSync(bed!.filePath)).toBe(true);
    deps.closeDb();
  });

  it('D-13: adds the Telegram notifier when TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set', async () => {
    const realFetch = globalThis.fetch;
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const t = await makeTestDeps({ env: { TELEGRAM_BOT_TOKEN: '123456:container-test-token', TELEGRAM_CHAT_ID: '42' } });
      await expect(t.deps.notifier.alert({ level: 'info', stage: 'test', message: 'hello' })).resolves.toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0]![0])).toContain('/sendMessage');
      await t.cleanup();
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('wires the library music source from music.provider and resolves the manifest path', async () => {
    const t = await makeTestDeps({ env: { ELI5_MUSIC_PROVIDER: 'library' } });
    expect(t.deps.config.music.provider).toBe('library');
    expect(t.deps.config.music.manifest).toBe(path.join(repoRoot, 'music', 'manifest.json'));
    expect(t.deps.config.paths.musicDir).toBe(path.join(repoRoot, 'music'));
    const picked = await t.deps.music.pick({ minDurationSec: 70, excludeTrackId: null, platform: 'youtube', seed: 'j_lib' });
    if (picked) expect(picked.filePath.startsWith(path.join(repoRoot, 'music') + path.sep)).toBe(true);
    await t.cleanup();
  });

  it('fake LLM returns a misleading claim when failFactCheck is set', async () => {
    const t = await makeTestDeps({ config: (c) => (c.llm = { provider: 'fake', failFactCheck: true }) });
    const { deps } = t;
    const script = await deps.llm.writeScript(writerInput({ question: 'Q?', category: 'c' }));
    const fc = await deps.llm.factCheck({ question: 'Q?', script: script.output });
    expect(fc.output.claims.some((c) => c.label === 'misleading')).toBe(true);
    await t.cleanup();
  });

  it('fake TTS writes a RIFF/WAVE file and leading-space captions', async () => {
    const t = await makeTestDeps();
    const res = await t.deps.tts.synthesize({ text: 'Why is the sky blue today?', outDir: tmp });
    await t.cleanup();

    expect(res.audioFile).toBe('narration.wav');
    const wav = await readFile(path.join(tmp, res.audioFile));
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.length).toBeGreaterThan(44);

    expect(res.captions).toHaveLength(6);
    expect(res.captions[0]!.text).toBe('Why');
    for (const c of res.captions.slice(1)) expect(c.text.startsWith(' ')).toBe(true);
    expect(res.captions[1]).toMatchObject({ startMs: 340, endMs: 680, timestampMs: 510, confidence: null });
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

  it('stops at the fact-check gate: outcome exhausted, error alert, TTS never called (D-09, D-11, D-12)', async () => {
    const t = await makeTestDeps({ config: (c) => (c.llm = { provider: 'fake', failFactCheck: true }) });
    const { deps } = t;
    const ttsSpy = vi.spyOn(deps.tts, 'synthesize');
    const alertSpy = vi.spyOn(deps.notifier, 'alert');

    const summary = await runPipeline(deps, {});
    expect(summary.outcome).toBe('exhausted');
    expect(summary.videoPath).toBeNull();
    expect(ttsSpy).toHaveBeenCalledTimes(0);
    expect(alertSpy).toHaveBeenCalledWith(expect.objectContaining({ level: 'error', stage: 'factcheck' }));
    expect(await deps.repo.jobs.get(summary.jobId)).toMatchObject({ status: 'exhausted', topicId: 'life-001' }); // last of the 3 topics tried (D-11)
    const topic = await deps.repo.topics.get('sci-001');
    expect(topic?.status).toBe('rejected');
    expect(topic?.rejectReason).toContain('misleading');
    await t.cleanup();
  });

  it(
    'writes checkpointed stage artifacts and sets durationMs = last caption endMs + tailMs',
    async () => {
      const t = await makeTestDeps({ tmp });
      const { deps } = t;
      const config = deps.config;
      const runsDir = config.paths.runsDir;

      const publish = vi.spyOn(deps.publishers.youtube, 'publish');
      const summary = await runPipeline(deps, { topicOverride: 'Why do cats purr?' });
      expect(summary.outcome).toBe('published');
      // AUD-04 / CONT-05: the upload gets the mixed video.mp4 and D-18 metadata.
      const sent = publish.mock.calls[0]![0];
      expect(path.basename(sent.videoPath)).toBe('video.mp4');
      expect(sent.metadata.title).toBe('Why do cats purr?');
      expect(sent.metadata.description).toContain('Narration voice is AI-generated.');
      expect(sent.metadata.description.endsWith('#Shorts #ELI5 #Explained')).toBe(true);
      expect(await deps.repo.jobs.get(summary.jobId)).toMatchObject({ status: 'published' });
      const job = await deps.repo.jobs.get(summary.jobId);
      expect((await deps.repo.topics.get(job!.topicId!))).toMatchObject({ status: 'used', source: 'cli' });
      expect(summary.jobId).toMatch(/^j_\d{14}_[0-9a-f]{6}$/);
      const jobDir = path.join(runsDir, summary.jobId);
      expect(summary.videoPath).toBe(path.join(jobDir, 'video.mp4'));
      expect(existsSync(summary.videoPath!)).toBe(true);

      for (const f of ['topic.c1.json', 'dedupe.c1.json', 'safety.c1.json', 'variation.t1.json', 'script.t1.json', 'lint.t1.json', 'factcheck.t1.json', 'tts.t1.v1.json', 'speed.t1.v1.json', 'props.json', 'render.json', 'mix.json', 'video.voice.mp4']) expect(existsSync(path.join(jobDir, f))).toBe(true);
      const props = RenderPropsSchema.parse(JSON.parse(await readFile(path.join(jobDir, 'props.json'), 'utf8')));
      // The fake writer always narrates the sky-blue script; the hook text is its first beat.
      expect(props.beats[0]!.narration).toBe('Why is the sky blue? Not green. Not pink. Blue.');
      // VID-02: one timed beat per script beat, covering every caption; fps from config (WR-10).
      expect(props.fps).toBe(config.render.fps);
      expect(props.beats.at(-1)!.lastWord).toBe(props.captions.length - 1);
      expect(props.beats.at(-1)!.endMs).toBe(props.durationMs);
      // VID-04 / D-14: the variation stage recorded a style for the job and the render props use it.
      expect(props.style).toEqual(await deps.repo.variations.getStyle(summary.jobId));
      expect(props.style.seed.paletteId).not.toBe('meadow');
      expect(props.durationMs).toBe(props.captions.at(-1)!.endMs + config.render.tailMs);
      // D-05: props carry the sped-up captions (raw take / audio.speed.factor).
      const tts = JSON.parse(await readFile(path.join(jobDir, 'tts.t1.v1.json'), 'utf8')) as { captions: Array<{ endMs: number }> };
      expect(props.captions.at(-1)!.endMs).toBeCloseTo(tts.captions.at(-1)!.endMs / config.audio.speed.factor, 6);
      expect(props.audioFile).toBe('narration.wav');
      expect(existsSync(path.join(jobDir, 'public', 'narration.wav'))).toBe(true);
      deps.closeDb();
    },
    300_000,
  );
});
