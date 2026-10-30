import { ScriptSchema, type LlmResult, type Script, type Topic } from '@eli5/core';
import type { Deps } from '../container.js';

/** Write a script through the LlmClient port; the output is untrusted and re-validated. */
export async function writeScript(deps: Deps, topic: Topic, feedback: string | null = null): Promise<LlmResult<Script>> {
  const res = await deps.llm.writeScript({ question: topic.question, category: topic.category, feedback });
  return { ...res, output: ScriptSchema.parse(res.output) };
}
