import { ScriptSchema, type LlmResult, type Script, type Topic, type Variation, type WriteScriptFeedback } from '@eli5/core';
import type { Deps } from '../container.js';
import { structureRoles, wordTargets } from './lint.js';

export interface WriteScriptOptions {
  variation: Variation;
  /** D-08 nudge: cutaway beats to aim for, seeded by job id (cutawayTarget). */
  cutawayTarget: 0 | 1 | 2;
  /** WR-05: the script being revised, or null for a first draft. */
  previous?: Script | null;
  feedback?: Partial<WriteScriptFeedback>;
}

/** Write a script through the LlmClient port; the output is untrusted and re-validated. */
export async function writeScript(deps: Deps, topic: Topic, opts: WriteScriptOptions): Promise<LlmResult<Script>> {
  const targets = wordTargets(deps);
  const res = await deps.llm.writeScript({
    question: topic.question,
    category: topic.category,
    variation: opts.variation,
    structureRoles: structureRoles(deps, opts.variation.structure),
    targetWords: { min: targets.min, max: targets.max },
    cutawayTarget: opts.cutawayTarget,
    previous: opts.previous ?? null,
    feedback: { fact: opts.feedback?.fact ?? null, lint: opts.feedback?.lint ?? null, length: opts.feedback?.length ?? null },
  });
  return { ...res, output: ScriptSchema.parse(res.output) };
}
