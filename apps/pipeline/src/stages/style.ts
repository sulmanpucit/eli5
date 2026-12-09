import { createHash } from 'node:crypto';
import { ResolvedStyleSchema, STYLE_HISTORY, pickStyle, type ResolvedStyle, type StyleSeed } from '@eli5/core';
import type { Deps } from '../container.js';
import { loadStyleCatalog } from '../adapters/llm/prompts.js';

/**
 * VID-04 / D-12..D-14: pick this video's look (palette, caption style and position, island setting, Pip
 * prop, camera, Pip side, diagram layout) and record it on the job (job_variations.style). Runs inside
 * the checkpointed variation stage after the variation row exists. A job that already has a valid
 * recorded style keeps it, so a resume renders the same look. History rows that fail to parse (T-03-20)
 * and the job's own row are ignored.
 */
export async function pickStyleStage(deps: Deps, ids: { jobId: string; topicId: string }): Promise<ResolvedStyle> {
  const existing = ResolvedStyleSchema.safeParse(await deps.repo.variations.getStyle(ids.jobId));
  if (existing.success) return existing.data;

  const catalog = loadStyleCatalog(deps.config.paths.styleFile);
  const topic = await deps.repo.topics.get(ids.topicId);
  const history: StyleSeed[] = [];
  for (const row of await deps.repo.variations.recentStyles(STYLE_HISTORY + 1)) {
    if (row.jobId === ids.jobId) continue;
    const parsed = ResolvedStyleSchema.safeParse(row.style);
    if (parsed.success) history.push(parsed.data.seed);
  }
  const seed = createHash('sha256').update(`${ids.jobId}${ids.topicId}style`).digest('hex');
  const style = pickStyle(
    catalog,
    history.slice(0, STYLE_HISTORY),
    { question: topic?.question ?? '', category: topic?.category ?? '' },
    seed,
  );
  await deps.repo.variations.setStyle(ids.jobId, style);
  return style;
}
