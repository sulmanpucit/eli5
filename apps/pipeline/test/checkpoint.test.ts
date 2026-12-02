import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ScriptSchema } from '@eli5/core';
import { runStage, sha256File, sha256Json, writeJsonAtomic, type JobCtx } from '../src/orchestrator/checkpoint.js';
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

  it('WR-04: same inputSha is a hit; a different inputSha re-runs and stores the new one', async () => {
    const c = await ctx();
    const fn = vi.fn(async () => ({ value: { n: 5 } }));
    await runStage(c, 'in', Value, fn, { inputSha: 'a' });
    await runStage(c, 'in', Value, fn, { inputSha: 'a' });
    expect(fn).toHaveBeenCalledTimes(1);
    expect((await c.repo.stages.get(c.jobId, 'in'))?.inputSha).toBe('a');

    await runStage(c, 'in', Value, fn, { inputSha: 'b' });
    expect(fn).toHaveBeenCalledTimes(2);
    expect((await c.repo.stages.get(c.jobId, 'in'))?.inputSha).toBe('b');
  });

  it('WR-04: a row written without inputSha is a hit only when the caller passes none', async () => {
    const c = await ctx();
    const fn = vi.fn(async () => ({ value: { n: 6 } }));
    await runStage(c, 'legacy', Value, fn);
    expect((await c.repo.stages.get(c.jobId, 'legacy'))?.inputSha).toBeNull();
    await runStage(c, 'legacy', Value, fn);
    expect(fn).toHaveBeenCalledTimes(1);
    await runStage(c, 'legacy', Value, fn, { inputSha: 'x' });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('stores stage meta as JSON', async () => {
    const c = await ctx();
    await runStage(c, 'm', Value, async () => ({ value: { n: 7 }, meta: { meta: { words: 220 } } }));
    expect(JSON.parse((await c.repo.stages.get(c.jobId, 'm'))!.meta!)).toEqual({ words: 220 });
  });

  it('sha256Json ignores key order', () => {
    expect(sha256Json({ a: 1, b: { c: 2, d: [1, { e: 1, f: 2 }] } })).toBe(sha256Json({ b: { d: [1, { f: 2, e: 1 }], c: 2 }, a: 1 }));
    expect(sha256Json({ a: 1 })).not.toBe(sha256Json({ a: 2 }));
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
    'a run killed after tts + speed resumes the same job without calling the LLM or TTS again',
    async () => {
      t = await makeTestDeps();
      const first = t.deps;
      await expect(runPipeline(first, { crashAfter: 'speed.t1.v1' })).rejects.toBeInstanceOf(SimulatedCrash);
      const running = await first.repo.jobs.findRunning();
      expect(running).not.toBeNull();
      const jobId = running!.id;
      for (const s of ['topic.c1', 'dedupe.c1', 'safety.c1', 'variation.t1', 'script.t1', 'lint.t1', 'factcheck.t1', 'tts.t1.v1', 'speed.t1.v1']) {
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
    await expect(runPipeline(deps, { jobId, crashAfter: 'tts.t1.v1' })).rejects.toBeInstanceOf(SimulatedCrash);
    expect(writeSpy).toHaveBeenCalledTimes(0);
    expect((await deps.repo.stages.get(jobId, 'tts.t1.v1'))?.status).toBe('done');

    await expect(runPipeline(deps, { jobId: 'j_nope' })).rejects.toBeInstanceOf(JobNotFoundError);
  });

  it('WR-04: an edited script on disk re-runs its lint and fact-check on resume', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    await expect(runPipeline(deps, { crashAfter: 'factcheck.t1' })).rejects.toBeInstanceOf(SimulatedCrash);
    const job = (await deps.repo.jobs.findRunning())!;
    const lintRow = await deps.repo.stages.get(job.id, 'lint.t1');
    const fcRow = await deps.repo.stages.get(job.id, 'factcheck.t1');
    expect(fcRow?.inputSha).toMatch(/^[0-9a-f]{64}$/);

    // Operator (or a regenerated artifact) changes the script and the row's sha is brought in line.
    const file = path.join(job.dir, 'script.t1.json');
    const script = ScriptSchema.parse(JSON.parse(await readFile(file, 'utf8')));
    script.beats[1]!.narration = script.beats[1]!.narration.replace('all packed into one beam', 'all packed into one bright beam');
    await writeJsonAtomic(file, script);
    const row = (await deps.repo.stages.get(job.id, 'script.t1'))!;
    await deps.repo.stages.markDone(job.id, 'script.t1', { artifactPath: file, sha256: await sha256File(file), provider: row.provider });

    const writeSpy = vi.spyOn(deps.llm, 'writeScript');
    const fcSpy = vi.spyOn(deps.llm, 'factCheck');
    await expect(runPipeline(deps, { crashAfter: 'tts.t1.v1' })).rejects.toBeInstanceOf(SimulatedCrash);
    expect(writeSpy).toHaveBeenCalledTimes(0);
    expect(fcSpy).toHaveBeenCalledTimes(1);
    expect(fcSpy.mock.calls[0]![0].script).toEqual(script);
    const lintAfter = await deps.repo.stages.get(job.id, 'lint.t1');
    const fcAfter = await deps.repo.stages.get(job.id, 'factcheck.t1');
    expect(lintAfter?.inputSha).toBe(sha256Json(script));
    expect(lintAfter?.inputSha).not.toBe(lintRow?.inputSha);
    expect(fcAfter?.inputSha).toBe(sha256Json(script));
    expect(fcAfter?.inputSha).not.toBe(fcRow?.inputSha);
  });

  it('re-runs tts when its audio file is missing on resume', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    await expect(runPipeline(deps, { crashAfter: 'tts.t1.v1' })).rejects.toBeInstanceOf(SimulatedCrash);
    const job = (await deps.repo.jobs.findRunning())!;
    const { rm } = await import('node:fs/promises');
    await rm(path.join(job.dir, 'takes', 't1.v1', 'narration.wav'));
    const ttsSpy = vi.spyOn(deps.tts, 'synthesize');
    await expect(runPipeline(deps, { crashAfter: 'tts.t1.v1' })).rejects.toBeInstanceOf(SimulatedCrash);
    expect(ttsSpy).toHaveBeenCalledTimes(1);
  });

  it('Pitfall 9: a changed speed factor re-runs only the speed stage on resume', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    await expect(runPipeline(deps, { crashAfter: 'speed.t1.v1' })).rejects.toBeInstanceOf(SimulatedCrash);
    const job = (await deps.repo.jobs.findRunning())!;
    const before = await deps.repo.stages.get(job.id, 'speed.t1.v1');
    deps.config.audio.speed.factor = 1.05;
    const ttsSpy = vi.spyOn(deps.tts, 'synthesize');
    await expect(runPipeline(deps, { crashAfter: 'speed.t1.v1' })).rejects.toBeInstanceOf(SimulatedCrash);
    expect(ttsSpy).toHaveBeenCalledTimes(0);
    const after = await deps.repo.stages.get(job.id, 'speed.t1.v1');
    expect(after?.inputSha).not.toBe(before?.inputSha);
    const art = JSON.parse(await readFile(path.join(job.dir, 'speed.t1.v1.json'), 'utf8')) as { factor: number };
    expect(art.factor).toBe(1.05);
  });
});
