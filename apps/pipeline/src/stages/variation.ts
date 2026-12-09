import { createHash } from 'node:crypto';
import { VARIATION_HISTORY, pickVariation, type Variation } from '@eli5/core';
import type { Deps } from '../container.js';
import { loadVariationCatalog } from '../adapters/llm/prompts.js';
import { pickStyleStage } from './style.js';

/**
 * CONT-06 / D-07: pick this video's structure, hook style and analogy world, excluding the last 5
 * jobs' combinations, and record it on the job (job_variations). Seeded from the job and topic ids so
 * the pick is reproducible.
 */
export async function pickVariationStage(deps: Deps, ids: { jobId: string; topicId: string }): Promise<Variation> {
  const catalog = loadVariationCatalog(deps.config.paths.variationFile);
  const history = (await deps.repo.variations.recent(VARIATION_HISTORY + 1))
    .filter((r) => r.jobId !== ids.jobId)
    .slice(0, VARIATION_HISTORY)
    .map(({ structure, hookStyle, analogyWorld }) => ({ structure, hookStyle, analogyWorld }));
  const seed = createHash('sha256').update(ids.jobId + ids.topicId).digest('hex');
  const pick = pickVariation(catalog, history, seed);
  await deps.repo.variations.record({ ...ids, ...pick });
  // VID-04 / D-14: the per-video look, recorded in the same checkpointed stage so a resume reuses it.
  await pickStyleStage(deps, ids);
  return pick;
}
