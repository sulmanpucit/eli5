import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { prefilterTopic, SeedFileSchema, TopicsExhaustedError, type Seed } from '@eli5/core';
import { makeTestDeps, repoRoot, type TestDeps } from './helpers/deps.js';

const seeds: Seed[] = SeedFileSchema.parse(JSON.parse(readFileSync(path.join(repoRoot, 'seeds', 'seeds.json'), 'utf8')));

describe('seeds/seeds.json (D-05..D-07)', () => {
  it('has 90-110 seeds with at least 20 per category', () => {
    expect(seeds.length).toBeGreaterThanOrEqual(90);
    expect(seeds.length).toBeLessThanOrEqual(110);
    const counts = new Map<string, number>();
    for (const s of seeds) counts.set(s.category, (counts.get(s.category) ?? 0) + 1);
    expect([...counts.keys()].sort()).toEqual([
      'everyday-life-body',
      'history-society',
      'science-nature',
      'tech-how-things-work',
    ]);
    for (const n of counts.values()) expect(n).toBeGreaterThanOrEqual(20);
  });

  it('has unique ids and questions', () => {
    expect(new Set(seeds.map((s) => s.id)).size).toBe(seeds.length);
    expect(new Set(seeds.map((s) => s.question.toLowerCase())).size).toBe(seeds.length);
  });

  it('id prefixes match categories', () => {
    const prefix: Record<string, string> = {
      'science-nature': 'sci',
      'tech-how-things-work': 'tech',
      'everyday-life-body': 'life',
      'history-society': 'hist',
    };
    for (const s of seeds) expect(s.id.split('-')[0]).toBe(prefix[s.category]);
  });

  it('passes the shared safety prefilter (D-13)', () => {
    const hits = seeds.filter((s) => prefilterTopic(s.question) !== null).map((s) => `${s.id}: ${s.question}`);
    expect(hits).toEqual([]);
  });
});

describe('seed-file TopicSource (D-08, D-11)', () => {
  let t: TestDeps | undefined;
  afterEach(async () => {
    await t?.cleanup();
    t = undefined;
  });

  it('returns sci-001, then the first tech seed once sci-001 is in progress (rotation)', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    expect(deps.config.topics.provider).toBe('seed-file');

    const first = await deps.topics.next({});
    expect(first).toEqual({ ...seeds[0], source: 'seed' });
    // Not yet recorded: the same seed comes back.
    expect((await deps.topics.next({})).id).toBe(seeds[0]!.id);

    await deps.repo.jobs.create({ id: 'j1', dir: t.tmp });
    await deps.repo.topics.markInProgress(first, 'j1');
    const second = await deps.topics.next({});
    expect(second).toEqual({ ...seeds[1], source: 'seed' });
  });

  it('records a --topic override as a cli topic', async () => {
    t = await makeTestDeps();
    const topic = await t.deps.topics.next({ override: '  Why do owls hoot?  ' });
    expect(topic).toMatchObject({ question: 'Why do owls hoot?', category: 'cli', source: 'cli' });
    expect(topic.id).toMatch(/^cli-[0-9a-f]{8}$/);
    expect((await t.deps.repo.topics.get(topic.id))?.source).toBe('cli');
  });

  it('CR-02: a seed whose question was already used via --topic is skipped, not re-picked', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const cli = await deps.topics.next({ override: seeds[0]!.question });
    expect(cli.id).toMatch(/^cli-/);
    await deps.repo.jobs.create({ id: 'j1', dir: t.tmp });
    expect((await deps.repo.topics.markInProgress(cli, 'j1')).id).toBe(cli.id);
    await deps.repo.topics.markUsed(cli.id);
    // A cli-recorded topic does not move the D-11 rotation, so the next science seed comes up.
    expect((await deps.topics.next({})).id).toBe('sci-002');
  });

  it('CR-02: markInProgress reuses the stored row when the question exists under another id', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const cli = await deps.topics.next({ override: seeds[0]!.question });
    await deps.repo.jobs.create({ id: 'j1', dir: t.tmp });
    // A checkpointed seed topic with the same question (the wedged-job case) must not throw UNIQUE.
    const seedTopic = { ...seeds[0]!, source: 'seed' as const };
    const canonical = await deps.repo.topics.markInProgress(seedTopic, 'j1');
    expect(canonical.id).toBe(cli.id);
    expect(canonical.question).toBe(seeds[0]!.question);
    expect((await deps.repo.topics.get(cli.id))?.status).toBe('in_progress');
    expect(await deps.repo.topics.get(seeds[0]!.id)).toBeNull();
  });

  it('throws TopicsExhaustedError when every seed is used', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    await deps.repo.jobs.create({ id: 'j1', dir: t.tmp });
    for (const s of seeds) {
      await deps.repo.topics.markInProgress({ ...s, source: 'seed' }, 'j1');
      await deps.repo.topics.markUsed(s.id);
    }
    await expect(deps.topics.next({})).rejects.toBeInstanceOf(TopicsExhaustedError);
  });
});
