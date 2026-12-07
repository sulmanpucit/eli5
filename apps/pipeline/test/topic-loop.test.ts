import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LlmOutputError, cutawayTarget, type Claim, type FactCheck, type LlmClient, type Script, type WriteScriptInput } from '@eli5/core';
import { fakeScriptFor } from '../src/adapters/llm/fake.js';
import type { JobCtx } from '../src/orchestrator/checkpoint.js';
import { SimulatedCrash, runPipeline } from '../src/orchestrator/run.js';
import { runTopicLoop } from '../src/orchestrator/topic-loop.js';
import { makeTestDeps, repoRoot, silent, type TestDeps } from './helpers/deps.js';

// The topic loop is about state, not pixels: render.test.ts and e2e cover rendering.
vi.mock('../src/stages/render.js', () => ({
  renderVideo: vi.fn(async ({ jobDir }: { jobDir: string }) => {
    const videoPath = path.join(jobDir, 'video.voice.mp4');
    await writeFile(videoPath, 'not really an mp4');
    return { videoPath, bundleMs: 1, renderMs: 1 };
  }),
}));

// No real media here: the mix copies the voice-only stand-in to video.mp4 with no track (mix.test.ts covers audio).
vi.mock('../src/stages/mix.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/stages/mix.js')>();
  const { copyFile } = await import('node:fs/promises');
  const { sha256File } = await import('../src/orchestrator/checkpoint.js');
  return {
    ...actual,
    chooseTrack: vi.fn(async () => null),
    mixVideo: vi.fn(async (_deps: unknown, { jobDir, voiceVideoPath }: { jobDir: string; voiceVideoPath: string }) => {
      const videoPath = path.join(jobDir, 'video.mp4');
      await copyFile(voiceVideoPath, videoPath);
      return {
        videoPath,
        videoSha256: await sha256File(videoPath),
        trackId: null,
        attributionRequired: false,
        creditLine: null,
        gainDb: null,
        voiceLufs: null,
        integratedLufs: -14,
        truePeakDb: -1.5,
        passes: 1,
        mixMs: 1,
      };
    }),
  };
});

// VID-06: the QA gate needs real media; these stand-ins pass it (qa-stage.test.ts and e2e cover QA).
vi.mock('../src/stages/qa.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/stages/qa.js')>();
  return { ...actual, runQa: vi.fn(async () => ({ passed: true, checks: [], videoSha256: 'stand-in', qaMs: 0, grabsDir: null })) };
});

const meta ={ provider: 'stub', model: 'stub-model', promptVersion: 'stub-v1' };

const good: FactCheck = {
  claims: [{ claim: 'Sunlight bounces', label: 'accurate', reason: 'Rayleigh scattering', fix: null, beatId: 'b5', where: 'narration' }],
  summary: 'all good',
};

function bad(n: number): FactCheck {
  const c: Claim = {
    claim: `Wrong claim ${n}`,
    label: 'misleading',
    reason: `Because reason ${n}`,
    fix: `Correct wording ${n}`,
    beatId: 'b5',
    where: 'narration',
  };
  return { claims: [good.claims[0]!, c], summary: `summary ${n}` };
}

/** A lint-failing first draft: the reveal beat says "molecule". */
function withMolecule(input: WriteScriptInput): Script {
  const s = fakeScriptFor(input.structureRoles);
  const reveal = s.beats.find((b) => b.role === 'reveal')!;
  reveal.narration = `${reveal.narration} Each molecule helps.`;
  return s;
}

type FcStep = FactCheck | Error;
type WriteStep = (input: WriteScriptInput) => Script;

/**
 * Writer returns the queued drafts (then the lint-clean fake script for the chosen structure);
 * verifier returns (or throws) the scripted sequence, then passes.
 */
function stubLlm(steps: FcStep[], writes: WriteStep[] = []): LlmClient & {
  writeScript: ReturnType<typeof vi.fn>;
  factCheck: ReturnType<typeof vi.fn>;
  classifyTopic: ReturnType<typeof vi.fn>;
  sameQuestion: ReturnType<typeof vi.fn>;
} {
  const queue = [...steps];
  const wqueue = [...writes];
  return {
    writeScript: vi.fn(async (input: WriteScriptInput) => {
      const next = wqueue.shift();
      return { output: next ? next(input) : fakeScriptFor(input.structureRoles), ...meta };
    }),
    factCheck: vi.fn(async () => {
      const next = queue.shift() ?? good;
      if (next instanceof Error) throw next;
      return { output: next, ...meta };
    }),
    classifyTopic: vi.fn(async () => ({ output: { verdict: 'ok' as const, reason: 'stub ok' }, ...meta })),
    sameQuestion: vi.fn(async () => ({ output: { same: false, reason: 'stub different' }, ...meta })),
  };
}

/** Stage keys in the order runStage started them. */
function recordStages(deps: TestDeps['deps']): string[] {
  const order: string[] = [];
  const orig = deps.repo.stages.markRunning.bind(deps.repo.stages);
  vi.spyOn(deps.repo.stages, 'markRunning').mockImplementation(async (jobId, stage, m) => {
    order.push(stage);
    return orig(jobId, stage, m);
  });
  return order;
}

describe('runTopicLoop (D-09..D-12)', () => {
  let t: TestDeps | undefined;
  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  async function setup(llm: LlmClient): Promise<JobCtx> {
    t = await makeTestDeps();
    t.deps.llm = llm;
    const dir = path.join(t.tmp, 'job');
    await t.deps.repo.jobs.create({ id: 'j_loop', dir });
    return { jobId: 'j_loop', dir, repo: t.deps.repo, logger: silent };
  }

  it('1: a first script that passes returns attempt t1 after one write', async () => {
    const llm = stubLlm([]);
    const ctx = await setup(llm);
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(res.attempt).toBe('t1');
    expect(res.topic.id).toBe('sci-001');
    expect(llm.writeScript).toHaveBeenCalledTimes(1);
    expect(llm.writeScript.mock.calls[0]![0]).toMatchObject({ previous: null, feedback: { fact: null, lint: null, length: null } });
    expect(llm.writeScript.mock.calls[0]![0].targetWords).toEqual({ min: 208, max: 232 });
    expect((await t!.deps.repo.topics.get('sci-001'))?.status).toBe('in_progress');
  });

  it('CONT-06: variation.t1 is recorded in job_variations and passed to the writer', async () => {
    const llm = stubLlm([]);
    const ctx = await setup(llm);
    await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    const row = await t!.deps.repo.variations.get('j_loop');
    expect(row).toMatchObject({ topicId: 'sci-001' });
    const input = llm.writeScript.mock.calls[0]![0] as WriteScriptInput;
    expect(input.variation).toEqual({ structure: row!.structure, hookStyle: row!.hookStyle, analogyWorld: row!.analogyWorld });
    expect(input.structureRoles[0]).toBe('hook');
    expect((await t!.deps.repo.stages.get('j_loop', 'variation.t1'))?.status).toBe('done');
  });

  it('D-06/WR-05: a lint failure gets a lint revision that receives the previous draft and the lint feedback', async () => {
    const llm = stubLlm([], [withMolecule]);
    const ctx = await setup(llm);
    const order = recordStages(t!.deps);
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(res.attempt).toBe('t1');
    expect(order).toEqual(['topic.c1', 'dedupe.c1', 'safety.c1', 'variation.t1', 'script.t1', 'lint.t1', 'script.t1.lint1', 'lint.t1.lint1', 'factcheck.t1', 'tts.t1.v1', 'speed.t1.v1']);
    const second = llm.writeScript.mock.calls[1]![0] as WriteScriptInput;
    expect(second.previous).toEqual(withMolecule(second));
    expect(second.feedback.lint).toContain('molecule');
    expect(second.feedback.fact).toBeNull();
    expect(llm.factCheck).toHaveBeenCalledTimes(1);
  });

  it('D-08: every writer call (draft and revision) carries cutawayTarget(jobId)', async () => {
    const llm = stubLlm([], [withMolecule]);
    const ctx = await setup(llm);
    await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(llm.writeScript.mock.calls.length).toBeGreaterThanOrEqual(2);
    for (const [input] of llm.writeScript.mock.calls as Array<[WriteScriptInput]>) {
      expect(input.cutawayTarget).toBe(cutawayTarget('j_loop'));
    }
  });

  it('a hard lint error left after maxLintRevisions rejects the topic with a lint: reason and no fact-check', async () => {
    const llm = stubLlm([], [withMolecule, withMolecule, withMolecule]);
    const ctx = await setup(llm);
    const order = recordStages(t!.deps);
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(res.attempt).toBe('t2');
    const t1 = await t!.deps.repo.topics.get('sci-001');
    expect(t1?.status).toBe('rejected');
    expect(t1?.rejectReason).toMatch(/^lint: .*banned_word/);
    expect(order.filter((s) => s.startsWith('factcheck.t1'))).toEqual([]);
    expect(order).toContain('lint.t1.lint2');
    expect(llm.factCheck).toHaveBeenCalledTimes(1);
  });

  it('2: a misleading claim triggers one revision whose feedback names the claim, reason and fix', async () => {
    const llm = stubLlm([bad(1)]);
    const ctx = await setup(llm);
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(res.attempt).toBe('t1.rev1');
    expect(llm.writeScript).toHaveBeenCalledTimes(2);
    const rev = llm.writeScript.mock.calls[1]![0] as WriteScriptInput;
    const feedback = rev.feedback.fact!;
    expect(feedback).toContain('Beat b5 (narration)');
    expect(feedback).toContain('Wrong claim 1');
    expect(feedback).toContain('Because reason 1');
    expect(feedback).toContain('Correct wording 1');
    expect(feedback).toContain('summary 1');
    expect(rev.feedback.lint).toBeNull();
    // WR-05: the revision sees the script that was fact-checked.
    expect(rev.previous).toEqual(fakeScriptFor(rev.structureRoles));
  });

  it('a fact-check revision is linted again before its own fact-check', async () => {
    const llm = stubLlm([bad(1)]);
    const ctx = await setup(llm);
    const order = recordStages(t!.deps);
    await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(order).toEqual([
      'topic.c1',
      'dedupe.c1',
      'safety.c1',
      'variation.t1',
      'script.t1',
      'lint.t1',
      'factcheck.t1',
      'script.t1.rev1',
      'lint.t1.rev1',
      'factcheck.t1.rev1',
      'tts.t1.v1',
      'speed.t1.v1',
    ]);
  });

  it('3: a topic failing twice is rejected with the reason and topic 2 uses t2 stage keys', async () => {
    const llm = stubLlm([bad(1), bad(2)]);
    const ctx = await setup(llm);
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(res.attempt).toBe('t2');
    const t1 = await t!.deps.repo.topics.get('sci-001');
    expect(t1?.status).toBe('rejected');
    expect(t1?.rejectReason).toContain('Wrong claim 2');
    expect(t1?.rejectReason).toContain('Because reason 2');
    expect(res.topic.id).not.toBe('sci-001');
    for (const s of ['topic.c2', 'dedupe.c2', 'safety.c2', 'variation.t2', 'script.t2', 'lint.t2', 'factcheck.t2']) {
      expect((await t!.deps.repo.stages.get('j_loop', s))?.status).toBe('done');
    }
  });

  it('5: a verifier refusal is checkpointed as a failed check and the revision path runs', async () => {
    const llm = stubLlm([new LlmOutputError('refusal', 'verifier')]);
    const ctx = await setup(llm);
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(res.attempt).toBe('t1.rev1');
    const { readFile } = await import('node:fs/promises');
    const art = JSON.parse(await readFile(path.join(ctx.dir, 'factcheck.t1.json'), 'utf8'));
    expect(art).toEqual({ claims: [], summary: 'verifier_error: refusal' });
    expect(llm.writeScript).toHaveBeenCalledTimes(2);
  });

  it('6: zero claims is a failed check', async () => {
    const llm = stubLlm([{ claims: [], summary: 'nothing' }, { claims: [], summary: 'nothing' }]);
    const ctx = await setup(llm);
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(res.attempt).toBe('t2');
    expect((await t!.deps.repo.topics.get('sci-001'))?.status).toBe('rejected');
  });

  it('a writer max_tokens error hands the seed back (not rejected) and moves on (CR-02)', async () => {
    const llm = stubLlm([]);
    llm.writeScript.mockRejectedValueOnce(new LlmOutputError('max_tokens', 'writer'));
    const ctx = await setup(llm);
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(res.attempt).toBe('t2');
    expect(res.topic.id).not.toBe('sci-001');
    const row = await t!.deps.repo.topics.get('sci-001');
    expect(row?.status).toBe('new');
    expect(row?.rejectReason ?? null).toBeNull();
  });

  it('a writer refusal still rejects the topic with writer_error', async () => {
    const llm = stubLlm([]);
    llm.writeScript.mockRejectedValueOnce(new LlmOutputError('refusal', 'writer'));
    const ctx = await setup(llm);
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(res.attempt).toBe('t2');
    expect((await t!.deps.repo.topics.get('sci-001'))?.rejectReason).toBe('writer_error: refusal');
  });

  it('a non-LLM error (network) propagates', async () => {
    const llm = stubLlm([new Error('ECONNRESET')]);
    const ctx = await setup(llm);
    await expect(runTopicLoop(t!.deps, ctx, { topicOverride: null })).rejects.toThrow('ECONNRESET');
  });

  it('only t1 uses the --topic override; later attempts use seeds', async () => {
    const llm = stubLlm([bad(1), bad(2)]);
    const ctx = await setup(llm);
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: 'Why do cats purr?' });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(res.topic.source).toBe('seed');
    expect(llm.writeScript.mock.calls[0]![0]).toMatchObject({ question: 'Why do cats purr?' });
  });

  it('8: a rejected topic is never returned by the seed source again', async () => {
    const llm = stubLlm([bad(1), bad(2)]);
    const ctx = await setup(llm);
    await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect((await t!.deps.repo.topics.get('sci-001'))?.status).toBe('rejected');
    for (let i = 0; i < 5; i++) {
      const next = await t!.deps.topics.next({ override: null });
      expect(next.id).not.toBe('sci-001');
      await t!.deps.repo.topics.markInProgress(next, 'j_loop');
      await t!.deps.repo.topics.markUsed(next.id);
    }
  });
});

describe('runPipeline with the topic loop', () => {
  let t: TestDeps | undefined;
  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  it('4: all 3 topics failing → exhausted, error alert, no TTS and no publish (D-11)', async () => {
    t = await makeTestDeps();
    const llm = stubLlm([bad(1), bad(2), bad(3), bad(4), bad(5), bad(6)]);
    t.deps.llm = llm;
    const ttsSpy = vi.spyOn(t.deps.tts, 'synthesize');
    const pubSpy = vi.spyOn(t.deps.publishers.youtube, 'publish');
    const alertSpy = vi.spyOn(t.deps.notifier, 'alert');

    const summary = await runPipeline(t.deps, {});
    expect(summary.outcome).toBe('exhausted');
    expect(summary.videoPath).toBeNull();
    expect(llm.factCheck).toHaveBeenCalledTimes(6);
    expect(ttsSpy).toHaveBeenCalledTimes(0);
    expect(pubSpy).toHaveBeenCalledTimes(0);
    expect(alertSpy).toHaveBeenCalledWith(expect.objectContaining({ level: 'error', stage: 'factcheck' }));
    expect((await t.deps.repo.jobs.get(summary.jobId))?.status).toBe('exhausted');
    const statuses = await t.deps.repo.topics.getStatusMap();
    expect([...statuses.values()].filter((s) => s === 'rejected')).toHaveLength(3);
  });

  it('CR-02: a --topic run whose question is also a seed does not wedge later runs', async () => {
    t = await makeTestDeps();
    t.deps.llm = stubLlm([]);
    const seeds = JSON.parse(readFileSync(path.join(repoRoot, 'seeds', 'seeds.json'), 'utf8')) as Array<{ id: string; question: string }>;
    const first = await runPipeline(t.deps, { topicOverride: seeds[0]!.question });
    expect(first.outcome).toBe('published');
    const firstTopic = (await t.deps.repo.jobs.get(first.jobId))?.topicId;
    expect(firstTopic).toMatch(/^cli-/);

    const second = await runPipeline(t.deps, {});
    expect(second.outcome).toBe('published');
    // The cli topic does not move the D-11 rotation: the next science seed is used.
    expect((await t.deps.repo.jobs.get(second.jobId))?.topicId).toBe('sci-002');
  });

  it('7: a crash after factcheck.t2 resumes at script.t2.rev1 without repeating earlier calls', async () => {
    t = await makeTestDeps();
    t.deps.llm = stubLlm([bad(1), bad(2), bad(3)]);
    await expect(runPipeline(t.deps, { crashAfter: 'factcheck.t2' })).rejects.toBeInstanceOf(SimulatedCrash);
    const jobId = (await t.deps.repo.jobs.findRunning())!.id;
    t.deps.closeDb();

    const second = await makeTestDeps({ tmp: t.tmp, dbUrl: t.dbUrl });
    const llm = stubLlm([]);
    second.deps.llm = llm;
    const topicSpy = vi.spyOn(second.deps.topics, 'next');
    const summary = await runPipeline(second.deps, {});
    expect(summary.jobId).toBe(jobId);
    expect(summary.outcome).toBe('published');
    expect(topicSpy).toHaveBeenCalledTimes(0);
    expect(llm.writeScript).toHaveBeenCalledTimes(1);
    expect(llm.factCheck).toHaveBeenCalledTimes(1);
    expect(llm.writeScript.mock.calls[0]![0].feedback.fact).toContain('Wrong claim 3');
    expect((await second.deps.repo.stages.get(jobId, 'script.t2.rev1'))?.status).toBe('done');
    second.deps.closeDb();
  });
});

describe('topic gate: rotation, dedupe, safety (CONT-01, CONT-02, D-10..D-14, D-21)', () => {
  let t: TestDeps | undefined;
  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  async function setup(llm: LlmClient, jobId = 'j_gate'): Promise<JobCtx> {
    t ??= await makeTestDeps();
    t.deps.llm = llm;
    const dir = path.join(t.tmp, jobId);
    await t.deps.repo.jobs.create({ id: jobId, dir });
    return { jobId, dir, repo: t.deps.repo, logger: silent };
  }

  /** Store a finished topic (e.g. an earlier --topic run) the dedupe check compares against. */
  async function usedCli(id: string, question: string): Promise<void> {
    await t!.deps.repo.topics.markInProgress({ id, question, category: 'cli', source: 'cli' }, 'j_hist');
    await t!.deps.repo.topics.markUsed(id);
  }

  it('rotation: no history starts at science-nature; after sci-001 the next topic is the first unused tech seed', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    expect((await deps.topics.next({})).id).toBe('sci-001');
    await deps.repo.jobs.create({ id: 'j_hist', dir: t.tmp });
    await deps.repo.topics.markInProgress({ id: 'sci-001', question: 'Why is the sky blue?', category: 'science-nature', source: 'seed' }, 'j_hist');
    await deps.repo.topics.markUsed('sci-001');
    expect((await deps.topics.next({})).id).toBe('tech-001');
    // afterCategory overrides the DB history; an empty category is skipped.
    expect((await deps.topics.next({ afterCategory: 'tech-how-things-work' })).id).toBe('life-001');
    expect((await deps.topics.next({ afterCategory: 'history-society' })).id).toBe('sci-002');
  });

  it('rotation skips a category with no unused seed', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    await deps.repo.jobs.create({ id: 'j_hist', dir: t.tmp });
    const seeds = JSON.parse(readFileSync(path.join(repoRoot, 'seeds', 'seeds.json'), 'utf8')) as Array<{ id: string; question: string; category: string }>;
    for (const s of seeds.filter((x) => x.category === 'tech-how-things-work')) {
      await deps.repo.topics.markInProgress({ ...s, source: 'seed' }, 'j_hist');
      await deps.repo.topics.markUsed(s.id);
    }
    expect((await deps.topics.next({ afterCategory: 'science-nature' })).id).toBe('life-001');
  });

  it('an unsafe classifier verdict rejects before any script stage and does not use a topic slot', async () => {
    const llm = stubLlm([]);
    llm.classifyTopic.mockResolvedValueOnce({ output: { verdict: 'politics', reason: 'about elections' }, ...meta });
    const ctx = await setup(llm);
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(res.attempt).toBe('t1');
    expect(res.topic.id).toBe('tech-001');
    const row = await t!.deps.repo.topics.get('sci-001');
    expect(row?.status).toBe('rejected');
    expect(row?.rejectReason).toMatch(/^unsafe:politics:classifier/);
    expect(res.unsafe).toEqual([{ topicId: 'sci-001', reason: expect.stringMatching(/^unsafe:politics:classifier/) }]);
    // No script.* row was ever written for the unsafe candidate (only t1 = tech-001 exists).
    expect(await t!.deps.repo.stages.get(ctx.jobId, 'safety.c1')).toMatchObject({ status: 'done' });
    expect(await t!.deps.repo.stages.get(ctx.jobId, 'script.t2')).toBeNull();
    const t1 = JSON.parse(readFileSync(path.join(ctx.dir, 'variation.t1.json'), 'utf8'));
    expect((await t!.deps.repo.variations.get(ctx.jobId))?.topicId).toBe('tech-001');
    expect(t1).toBeTruthy();
    expect(llm.writeScript).toHaveBeenCalledTimes(1);
    expect(llm.writeScript.mock.calls[0]![0]).toMatchObject({ question: res.topic.question });
  });

  it('a prefilter hit rejects with unsafe:<cat>:prefilter and never calls the classifier', async () => {
    const llm = stubLlm([]);
    const ctx = await setup(llm);
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: 'What is the best diet to lose weight?' });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(res.topic.source).toBe('seed');
    expect(res.unsafe[0]!.reason).toMatch(/^unsafe:medical_advice:prefilter/);
    // Only the seed that passed reached the classifier.
    expect(llm.classifyTopic).toHaveBeenCalledTimes(1);
    expect(llm.classifyTopic.mock.calls[0]![0]).toMatchObject({ question: res.topic.question });
    expect(llm.writeScript.mock.calls.every((c) => (c[0] as WriteScriptInput).question !== 'What is the best diet to lose weight?')).toBe(true);
  });

  it('an exact duplicate of a used topic is marked duplicate and skipped; runPipeline sends one warn alert', async () => {
    t = await makeTestDeps();
    await t.deps.repo.jobs.create({ id: 'j_hist', dir: t.tmp });
    await usedCli('cli-sky', 'What makes the sky blue?');
    const llm = stubLlm([]);
    t.deps.llm = llm;
    const alertSpy = vi.spyOn(t.deps.notifier, 'alert');
    const summary = await runPipeline(t.deps, { dryRun: true });
    expect(summary.outcome).toBe('dry_run_complete');
    const row = await t.deps.repo.topics.get('sci-001');
    expect(row).toMatchObject({ status: 'duplicate', duplicateOf: 'cli-sky' });
    expect(llm.sameQuestion).not.toHaveBeenCalled();
    const warns = alertSpy.mock.calls.filter(([e]) => e.level === 'warn' && e.stage === 'topic');
    expect(warns).toHaveLength(1);
    expect(warns[0]![0].message).toContain('sci-001');
    expect((await t.deps.repo.jobs.get(summary.jobId))?.topicId).toBe('tech-001');
  });

  it('a grey pair asks sameQuestion once and caches the verdict in topic_pairs', async () => {
    const llm = stubLlm([]);
    const ctx = await setup(llm);
    await t!.deps.repo.jobs.create({ id: 'j_hist', dir: t!.tmp });
    await usedCli('cli-skyt', 'Why is the sky blue today?');
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status === 'passed' && res.topic.id).toBe('sci-001');
    expect(llm.sameQuestion).toHaveBeenCalledTimes(1);
    expect(await t!.deps.repo.pairs.get('sci-001', 'cli-skyt')).toMatchObject({ verdict: 'different' });

    // Second job on the same topic: cached pair verdict and cached safety verdict, no LLM calls.
    await t!.deps.repo.topics.markNew('sci-001');
    const llm2 = stubLlm([]);
    const ctx2 = await setup(llm2, 'j_gate2');
    const res2 = await runTopicLoop(t!.deps, ctx2, { topicOverride: 'Why is the sky blue?' });
    expect(res2.status === 'passed' && res2.topic.id).toBe('sci-001');
    expect(llm2.sameQuestion).not.toHaveBeenCalled();
    expect(llm2.classifyTopic).not.toHaveBeenCalled();
  });

  it('a grey pair the tie-break calls "same" is skipped as a duplicate', async () => {
    const llm = stubLlm([]);
    llm.sameQuestion.mockResolvedValueOnce({ output: { same: true, reason: 'same video' }, ...meta });
    const ctx = await setup(llm);
    await t!.deps.repo.jobs.create({ id: 'j_hist', dir: t!.tmp });
    await usedCli('cli-skyt', 'Why is the sky blue today?');
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.duplicates).toEqual([{ topicId: 'sci-001', question: 'Why is the sky blue?', duplicateOf: 'cli-skyt' }]);
    expect(await t!.deps.repo.pairs.get('cli-skyt', 'sci-001')).toMatchObject({ verdict: 'same' });
  });

  it('a classifier LlmOutputError leaves the topic new and skips it for this run (fail closed)', async () => {
    const llm = stubLlm([]);
    llm.classifyTopic.mockRejectedValueOnce(new LlmOutputError('refusal', 'classifier'));
    const ctx = await setup(llm);
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status === 'passed' && res.topic.id).toBe('tech-001');
    const row = await t!.deps.repo.topics.get('sci-001');
    expect(row).toMatchObject({ status: 'new', safety: null });
  });

  it('a seed stored under a cli- id is not re-offered in the same run after a classifier error (WR-08)', async () => {
    const llm = stubLlm([]);
    // Classifier outage: every candidate fails closed, so the gate walks the rotation (4 categories)
    // up to maxCandidatesPerRun (10) and comes back to science-nature.
    llm.classifyTopic.mockRejectedValue(new LlmOutputError('refusal', 'classifier'));
    const ctx = await setup(llm);
    // The sci-001 question was stored earlier by a --topic run (canonical id cli-…, still new).
    await t!.deps.repo.topics.upsertCliTopic({ id: 'cli-sky', question: 'Why is the sky blue?', category: 'cli', source: 'cli' });
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('exhausted');
    const asked = llm.classifyTopic.mock.calls.map((c) => (c[0] as { question: string }).question);
    expect(asked.filter((q) => q === 'Why is the sky blue?')).toHaveLength(1);
    expect(new Set(asked).size).toBe(asked.length);
  });

  it('resume replays the candidate stages without new LLM calls', async () => {
    const llm = stubLlm([]);
    llm.classifyTopic.mockResolvedValueOnce({ output: { verdict: 'tragedy', reason: 'x' }, ...meta });
    const ctx = await setup(llm);
    await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    const llm2 = stubLlm([]);
    t!.deps.llm = llm2;
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status === 'passed' && res.topic.id).toBe('tech-001');
    expect(llm2.classifyTopic).not.toHaveBeenCalled();
    expect(llm2.writeScript).not.toHaveBeenCalled();
  });

  it('D-21: an unsafe --topic is rejected; a duplicate --topic proceeds with a warning', async () => {
    const llm = stubLlm([]);
    llm.classifyTopic.mockResolvedValueOnce({ output: { verdict: 'politics', reason: 'party politics' }, ...meta });
    const ctx = await setup(llm);
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: 'Why do people argue about leaders?' });
    expect(res.status === 'passed' && res.topic.source).toBe('seed');
    expect(res.unsafe).toHaveLength(1);

    await t!.deps.repo.jobs.create({ id: 'j_hist', dir: t!.tmp });
    await usedCli('cli-yawn', 'What causes yawning?');
    const llm2 = stubLlm([]);
    const ctx2 = await setup(llm2, 'j_gate2');
    const res2 = await runTopicLoop(t!.deps, ctx2, { topicOverride: 'Why do we yawn?' });
    expect(res2.status === 'passed' && res2.topic.question).toBe('Why do we yawn?');
    expect(res2.duplicates).toEqual([]);
  });

  it('maxCandidatesPerRun bounds the gate', async () => {
    const llm = stubLlm([]);
    llm.classifyTopic.mockResolvedValue({ output: { verdict: 'nsfw', reason: 'x' }, ...meta });
    t = await makeTestDeps({ config: (c) => (c.pipeline.maxCandidatesPerRun = 4) });
    const ctx = await setup(llm);
    const res = await runTopicLoop(t.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('exhausted');
    expect(res.unsafe).toHaveLength(4);
    expect(llm.writeScript).not.toHaveBeenCalled();
  });
});

describe('D-14 low-topic alerts', () => {
  let t: TestDeps | undefined;
  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  async function useSeeds(n: number | 'all'): Promise<void> {
    const seeds = JSON.parse(readFileSync(path.join(repoRoot, 'seeds', 'seeds.json'), 'utf8')) as Array<{ id: string; question: string; category: string }>;
    await t!.deps.repo.jobs.create({ id: 'j_hist', dir: t!.tmp });
    for (const s of n === 'all' ? seeds : seeds.slice(0, n)) {
      await t!.deps.repo.topics.markInProgress({ ...s, source: 'seed' }, 'j_hist');
      await t!.deps.repo.topics.markUsed(s.id);
    }
  }

  it('19 unused seeds → one warn alert with stage topic', async () => {
    t = await makeTestDeps();
    await useSeeds(81);
    t.deps.llm = stubLlm([]);
    const alertSpy = vi.spyOn(t.deps.notifier, 'alert');
    const summary = await runPipeline(t.deps, { dryRun: true });
    expect(summary.outcome).toBe('dry_run_complete');
    const warns = alertSpy.mock.calls.filter(([e]) => e.level === 'warn' && e.stage === 'topic');
    expect(warns).toHaveLength(1);
    expect(warns[0]![0].message).toContain('19');
  });

  it('20 unused seeds → no low-topic alert', async () => {
    t = await makeTestDeps();
    await useSeeds(80);
    t.deps.llm = stubLlm([]);
    const alertSpy = vi.spyOn(t.deps.notifier, 'alert');
    await runPipeline(t.deps, { dryRun: true });
    expect(alertSpy.mock.calls.filter(([e]) => e.stage === 'topic')).toHaveLength(0);
  });

  it('0 unused seeds → slot skipped (exhausted) with an error alert', async () => {
    t = await makeTestDeps();
    await useSeeds('all');
    const alertSpy = vi.spyOn(t.deps.notifier, 'alert');
    const summary = await runPipeline(t.deps, {});
    expect(summary.outcome).toBe('exhausted');
    expect(alertSpy).toHaveBeenCalledWith(expect.objectContaining({ level: 'error', stage: 'topic' }));
    expect((await t.deps.repo.jobs.get(summary.jobId))?.status).toBe('exhausted');
  });
});
