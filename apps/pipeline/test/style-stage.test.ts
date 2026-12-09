import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ResolvedStyleSchema, type ResolvedStyle } from '@eli5/core';
import { ConfigError } from '../src/config.js';
import { loadStyleCatalog } from '../src/adapters/llm/prompts.js';
import { pickStyleStage } from '../src/stages/style.js';
import { pickVariationStage } from '../src/stages/variation.js';
import { makeTestDeps, repoRoot, type TestDeps } from './helpers/deps.js';

let t: TestDeps | undefined;
afterEach(async () => {
  await t?.cleanup();
  t = undefined;
});

async function job(deps: TestDeps['deps'], n: number, question: string): Promise<{ jobId: string; topicId: string }> {
  const topic = await deps.repo.topics.upsertCliTopic({ id: `cli-style-${n}`, question, category: 'science-nature', source: 'cli' });
  const jobId = `j_style_${n}`;
  await deps.repo.jobs.create({ id: jobId, topicId: topic.id, dir: path.join(deps.config.paths.runsDir, jobId) });
  return { jobId, topicId: topic.id };
}

describe('pickStyleStage (VID-04, D-14)', () => {
  it('records the style on the job, reuses it on a second call, and the variation stage calls it', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const ids = await job(deps, 1, 'Why is the ocean salty?');
    await pickVariationStage(deps, ids);
    const stored = ResolvedStyleSchema.parse(await deps.repo.variations.getStyle(ids.jobId));
    // Topic match: ocean -> beach (no history, so nothing blocks it).
    expect(stored.seed.settingId).toBe('beach');
    expect(stored.setting.decor).toContain('palm');
    expect(await pickStyleStage(deps, ids)).toEqual(stored);
  });

  it('excludes the job itself from history and never repeats palette, setting or caption style back to back', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const picks: ResolvedStyle[] = [];
    const questions = ['Why is the ocean salty?', 'Why is the sea blue?', 'How do planets orbit?', 'Why do we yawn?', 'Why does ice float?', 'Why do fish swim?'];
    for (let i = 0; i < questions.length; i++) {
      const ids = await job(deps, i, questions[i]!);
      await deps.repo.variations.record({ ...ids, structure: 'A-classic', hookStyle: 'contrast', analogyWorld: 'weather' });
      picks.push(await pickStyleStage(deps, ids));
      // Re-picking for the same job ignores its own row: same result.
      await deps.repo.variations.setStyle(ids.jobId, { broken: true });
      expect(await pickStyleStage(deps, ids)).toEqual(picks[i]);
    }
    for (let i = 1; i < picks.length; i++) {
      expect(picks[i]!.seed.paletteId).not.toBe(picks[i - 1]!.seed.paletteId);
      expect(picks[i]!.seed.settingId).not.toBe(picks[i - 1]!.seed.settingId);
      expect(picks[i]!.seed.captionStyle).not.toBe(picks[i - 1]!.seed.captionStyle);
    }
  });

  it('drops unparsable history rows (T-03-20)', async () => {
    t = await makeTestDeps();
    const { deps } = t;
    const a = await job(deps, 1, 'Why is the ocean salty?');
    await deps.repo.variations.record({ ...a, structure: 'A-classic', hookStyle: 'contrast', analogyWorld: 'weather' });
    await deps.repo.variations.setStyle(a.jobId, { palette: 'not-a-style' });
    const b = await job(deps, 2, 'Why is the sea blue?');
    await deps.repo.variations.record({ ...b, structure: 'A-classic', hookStyle: 'contrast', analogyWorld: 'weather' });
    // The bad row is not history, so the ocean-ish topic is still free to use beach.
    expect((await pickStyleStage(deps, b)).seed.settingId).toBe('beach');
  });
});

describe('loadStyleCatalog (D-16, T-03-19)', () => {
  it('throws a ConfigError naming style.yaml and the failing palette path', async () => {
    t = await makeTestDeps();
    const file = path.join(t.tmp, 'style.yaml');
    const real = await import('node:fs/promises').then((fs) => fs.readFile(path.join(repoRoot, 'config/style.yaml'), 'utf8'));
    // Make the second palette's sky near-black: luma floor and backing-vs-sky both fail.
    await writeFile(file, real.replace("sky: '#9FE0F0'", "sky: '#0B1026'"));
    expect(() => loadStyleCatalog(file)).toThrow(ConfigError);
    expect(() => loadStyleCatalog(file)).toThrow(/style\.yaml is invalid at: .*palettes\.1\.sky/);
  });
});
