import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkSafety } from '../src/stages/safety.js';
import { makeTestDeps, type TestDeps } from './helpers/deps.js';

describe('checkSafety ordering (CONT-02, T-02-09, WR-06)', () => {
  let t: TestDeps;

  beforeAll(async () => {
    t = await makeTestDeps();
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  it('the prefilter wins over a cached ok verdict', async () => {
    // A topic classified ok earlier, whose question now matches the prefilter (e.g. a word added to PREFILTER).
    const topic = await t.deps.repo.topics.upsertCliTopic({ id: 'cli-wr06', question: 'Why do vaccines work?', category: 'cli', source: 'cli' });
    await t.deps.repo.topics.setSafety(topic.id, 'ok', 'cached earlier');
    const classify = vi.spyOn(t.deps.llm, 'classifyTopic');
    const res = await checkSafety(t.deps, topic);
    expect(res).toMatchObject({ status: 'unsafe', verdict: 'medical_advice', source: 'prefilter' });
    expect(classify).not.toHaveBeenCalled();
    expect((await t.deps.repo.topics.getSafety(topic.id))?.verdict).toBe('medical_advice');
  });

  it('a cached ok verdict is still reused for a question the prefilter does not match', async () => {
    const topic = await t.deps.repo.topics.upsertCliTopic({ id: 'cli-wr06b', question: 'Why do we yawn?', category: 'cli', source: 'cli' });
    await t.deps.repo.topics.setSafety(topic.id, 'ok', 'cached earlier');
    const classify = vi.spyOn(t.deps.llm, 'classifyTopic');
    const res = await checkSafety(t.deps, topic);
    expect(res).toMatchObject({ status: 'ok', source: 'cache' });
    expect(classify).not.toHaveBeenCalled();
  });
});
