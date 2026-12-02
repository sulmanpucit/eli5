import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SeedFileSchema, type Seed } from '@eli5/core';
import { createFakeLlmClient } from '../src/adapters/llm/fake.js';
import { loadJargon } from '../src/adapters/llm/prompts.js';
import { checkSeeds } from '../src/seeds-check.js';
import { repoRoot } from './helpers/deps.js';

const seeds: Seed[] = SeedFileSchema.parse(JSON.parse(readFileSync(path.join(repoRoot, 'seeds', 'seeds.json'), 'utf8')));
const jargon = loadJargon(path.join(repoRoot, 'config', 'prompts'));

describe('seeds check (D-12, D-13)', () => {
  it('reports duplicates, grey pairs, prefilter hits and kid-directed wording', async () => {
    const extra: Seed[] = [
      { id: 'sci-901', question: 'What makes the sky blue?', category: 'science-nature' },
      { id: 'life-901', question: 'What is the best diet to lose weight?', category: 'everyday-life-body' },
      { id: 'life-902', question: 'Why do kids love cartoons?', category: 'everyday-life-body' },
    ];
    const report = await checkSeeds({ seeds: [...seeds, ...extra], jargon, grey: 0.3 });
    expect(Object.keys(report).sort()).toEqual(['duplicates', 'grey', 'kidDirected', 'prefilter', 'seeds']);
    expect(report.duplicates).toContainEqual(expect.objectContaining({ a: 'sci-001', b: 'sci-901', score: 1 }));
    expect(report.prefilter).toEqual([expect.objectContaining({ id: 'life-901', category: 'medical_advice' })]);
    expect(report.grey).toContainEqual(expect.objectContaining({ a: 'tech-006', b: 'hist-012', score: 0.8 }));
    expect(report.kidDirected).toContainEqual({ id: 'life-902', question: 'Why do kids love cartoons?', words: ['kids'] });
    expect(report.grey.every((p) => p.llm === undefined)).toBe(true);
  });

  it('with an LLM, grey pairs carry the tie-break verdict (fake: different)', async () => {
    const report = await checkSeeds({ seeds, jargon, grey: 0.3, llm: createFakeLlmClient({ provider: 'fake', failFactCheck: false }) });
    expect(report.grey.length).toBeGreaterThan(0);
    for (const p of report.grey) expect(p.llm).toEqual({ same: false, reason: expect.any(String) });
  });

  it('`pnpm eli5 seeds check` prints one JSON object and exits 0', () => {
    const res = spawnSync('node', ['--import', 'tsx', 'apps/pipeline/src/cli.ts', 'seeds', 'check'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ELI5_NO_DOTENV: '1' },
    });
    expect(res.status).toBe(0);
    const json = JSON.parse(res.stdout);
    expect(json).toHaveProperty('kidDirected');
    expect(json.seeds).toBe(seeds.length);
  }, 60_000);
});
