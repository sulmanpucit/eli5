import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { runStage, sha256File, type JobCtx } from '../src/orchestrator/checkpoint.js';
import { JobNotFoundError, SimulatedCrash, runPipeline } from '../src/orchestrator/run.js';
import { makeTestDeps, silent, type TestDeps } from './helpers/deps.js';

const Value = z.object({ n: z.number() });

describe('runStage (checkpoint wrapper)', () => {
  let t: TestDeps | undefined;
  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  async function ctx(): Promise<JobCtx> {
    t = await makeTestDeps();
    const dir = path.join(t.tmp, 'job');
    await t.deps.repo.jobs.create({ id: 'j_test', dir });
    return { jobId: 'j_test', dir, repo: t.deps.repo, logger: silent };
  }

  it('skips a done stage whose artifact sha256 matches (fn not called)', async () => {
    const c = await ctx();
    const fn = vi.fn(async () => ({ value: { n: 1 }, meta: { provider: 'fake', model: 'm', promptVersion: 'p1' } }));
    expect(await runStage(c, 'demo', Value, fn)).toEqual({ n: 1 });
    expect(fn).toHaveBeenCalledTimes(1);

    const row = await c.repo.stages.get(c.jobId, 'demo');
    expect(row).toMatchObject({ status: 'done', provider: 'fake', model: 'm', promptVersion: 'p1' });
    expect(row!.sha256).toBe(await sha256File(path.join(c.dir, 'demo.json')));

    expect(await runStage(c, 'demo', Value, fn)).toEqual({ n: 1 });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('re-runs the stage when the artifact was modified after done (sha mismatch)', async () => {
    const c = await ctx();
    const fn = vi.fn(async () => ({ value: { n: 2 } }));
    await runStage(c, 'demo', Value, fn);
    await writeFile(path.join(c.dir, 'demo.json'), JSON.stringify({ n: 999 }));
    expect(await runStage(c, 'demo', Value, fn)).toEqual({ n: 2 });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('re-runs when the artifact file is missing or the extra validity check fails', async () => {
    const c = await ctx();
    const fn = vi.fn(async () => ({ value: { n: 3 } }));
    await runStage(c, 'demo', Value, fn);
    await runStage(c, 'demo', Value, fn, { isValid: async () => false });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('writes artifacts atomically: no *.tmp file remains after success', async () => {
    const c = await ctx();
    await runStage(c, 'a.t1', Value, async () => ({ value: { n: 4 } }));
    const files = await readdir(c.dir);
    expect(files).toContain('a.t1.json');
    expect(files.filter((f) => f.endsWith('.tmp'))).toEqual([]);
    expect(JSON.parse(await readFile(path.join(c.dir, 'a.t1.json'), 'utf8'))).toEqual({ n: 4 });
  });

  it('rejects a value that does not match the schema and leaves no artifact', async () => {
    const c = await ctx();
    await expect(runStage(c, 'bad', Value, async () => ({ value: { n: 'x' } as never }))).rejects.toThrow();
    expect(existsSync(path.join(c.dir, 'bad.json'))).toBe(false);
  });
});

describe('resume (FND-03)', () => {
  let t: TestDeps | undefined;
  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  it(
    'a run killed after tts resumes the same job without calling the LLM or TTS again',
    async () => {
      t = await makeTestDeps();
      const first = t.deps;
      await expect(runPipeline(first, { crashAfter: 'tts' })).rejects.toBeInstanceOf(SimulatedCrash);
      const running = await first.repo.jobs.findRunning();
      expect(running).not.toBeNull();
      const jobId = running!.id;
      for (const s of ['topic.t1', 'script.t1', 'factcheck.t1', 'tts']) {
        expect((await first.repo.stages.get(jobId, s))?.status).toBe('done');
      }
      expect(await first.repo.stages.get(jobId, 'render')).toBeNull();
      first.closeDb();

      // Fresh process: new container on the same DB file and runs dir.
      const second = await makeTestDeps({ tmp: t.tmp, dbUrl: t.dbUrl });
      const writeSpy = vi.spyOn(second.deps.llm, 'writeScript');
      const fcSpy = vi.spyOn(second.deps.llm, 'factCheck');
      const ttsSpy = vi.spyOn(second.deps.tts, 'synthesize');
      const topicSpy = vi.spyOn(second.deps.topics, 'next');

      const summary = await runPipeline(second.deps, {});
      expect(summary.jobId).toBe(jobId);
      expect(summary.outcome).toBe('published');
      expect(writeSpy).toHaveBeenCalledTimes(0);
      expect(fcSpy).toHaveBeenCalledTimes(0);
      expect(ttsSpy).toHaveBeenCalledTimes(0);
      expect(topicSpy).toHaveBeenCalledTimes(0);
      expect(existsSync(summary.videoPath!)).toBe(true);
      expect((await second.deps.repo.stages.get(jobId, 'render'))?.status).toBe('done');
      second.deps.closeDb();
    },
    300_000,
  );

  it('--job <id> resumes that job; an unknown id throws JobNotFoundError', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    await expect(runPipeline(deps, { crashAfter: 'factcheck.t1' })).rejects.toBeInstanceOf(SimulatedCrash);
    const jobId = (await deps.repo.jobs.findRunning())!.id;

    const writeSpy = vi.spyOn(deps.llm, 'writeScript');
    // Stop again after tts so the test does not need to render.
    await expect(runPipeline(deps, { jobId, crashAfter: 'tts' })).rejects.toBeInstanceOf(SimulatedCrash);
    expect(writeSpy).toHaveBeenCalledTimes(0);
    expect((await deps.repo.stages.get(jobId, 'tts'))?.status).toBe('done');

    await expect(runPipeline(deps, { jobId: 'j_nope' })).rejects.toBeInstanceOf(JobNotFoundError);
  });

  it('re-runs tts when its audio file is missing on resume', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    await expect(runPipeline(deps, { crashAfter: 'tts' })).rejects.toBeInstanceOf(SimulatedCrash);
    const job = (await deps.repo.jobs.findRunning())!;
    const { rm } = await import('node:fs/promises');
    await rm(path.join(job.dir, 'narration.wav'));
    const ttsSpy = vi.spyOn(deps.tts, 'synthesize');
    await expect(runPipeline(deps, { crashAfter: 'tts' })).rejects.toBeInstanceOf(SimulatedCrash);
    expect(ttsSpy).toHaveBeenCalledTimes(1);
  });
});
