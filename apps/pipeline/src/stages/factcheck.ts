import { FactCheckSchema, factCheckPasses, type FactCheck, type LlmResult, type Script, type Topic } from '@eli5/core';
import type { Deps } from '../container.js';

export interface FactCheckStageResult {
  result: LlmResult<FactCheck>;
  factCheck: FactCheck;
  /** D-09: computed in code from the claim labels, never taken from the verifier. */
  passed: boolean;
}

export async function factCheckScript(deps: Deps, topic: Topic, script: Script): Promise<FactCheckStageResult> {
  const res = await deps.llm.factCheck({ question: topic.question, script });
  const factCheck = FactCheckSchema.parse(res.output);
  return { result: { ...res, output: factCheck }, factCheck, passed: factCheckPasses(factCheck) };
}
