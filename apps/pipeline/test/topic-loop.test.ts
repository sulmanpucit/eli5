import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LlmOutputError, type Claim, type FactCheck, type LlmClient, type Script, type WriteScriptInput } from '@eli5/core';
import { fakeScriptFor } from '../src/adapters/llm/fake.js';
import type { JobCtx } from '../src/orchestrator/checkpoint.js';
import { SimulatedCrash, runPipeline } from '../src/orchestrator/run.js';
import { runTopicLoop } from '../src/orchestrator/topic-loop.js';
import { makeTestDeps, repoRoot, silent, type TestDeps } from './helpers/deps.js';

// The topic loop is about state, not pixels: render.test.ts and e2e cover rendering.
vi.mock('../src/stages/render.js', () => ({
  renderVideo: vi.fn(async ({ jobDir }: { jobDir: string }) => {
    const videoPath = path.join(jobDir, 'video.mp4');
    await writeFile(videoPath, 'not really an mp4');
    return { videoPath, bundleMs: 1, renderMs: 1 };
  }),
}));

const meta = { provider: 'stub', model: 'stub-model', promptVersion: 'stub-v1' };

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
    expect(order).toEqual(['topic.t1', 'variation.t1', 'script.t1', 'lint.t1', 'script.t1.lint1', 'lint.t1.lint1', 'factcheck.t1']);
    const second = llm.writeScript.mock.calls[1]![0] as WriteScriptInput;
    expect(second.previous).toEqual(withMolecule(second));
    expect(second.feedback.lint).toContain('molecule');
    expect(second.feedback.fact).toBeNull();
    expect(llm.factCheck).toHaveBeenCalledTimes(1);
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
      'topic.t1',
      'variation.t1',
      'script.t1',
      'lint.t1',
      'factcheck.t1',
      'script.t1.rev1',
      'lint.t1.rev1',
      'factcheck.t1.rev1',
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
    for (const s of ['topic.t2', 'variation.t2', 'script.t2', 'lint.t2', 'factcheck.t2']) {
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

  it('a writer LlmOutputError rejects the topic with writer_error and moves on', async () => {
    const llm = stubLlm([]);
    llm.writeScript.mockRejectedValueOnce(new LlmOutputError('max_tokens', 'writer'));
    const ctx = await setup(llm);
    const res = await runTopicLoop(t!.deps, ctx, { topicOverride: null });
    expect(res.status).toBe('passed');
    if (res.status !== 'passed') return;
    expect(res.attempt).toBe('t2');
    expect((await t!.deps.repo.topics.get('sci-001'))?.rejectReason).toBe('writer_error: max_tokens');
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
    expect((await t.deps.repo.jobs.get(second.jobId))?.topicId).toBe(seeds[1]!.id);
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
