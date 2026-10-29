import type { FactCheck } from '../schemas/factcheck.js';
import type { Script } from '../schemas/script.js';

export interface LlmResult<T> {
  output: T;
  provider: string;
  model: string;
  promptVersion: string;
}

export interface WriteScriptInput {
  question: string;
  category: string;
  /** Fact-check feedback for a revision pass (D-10), or null for the first draft. */
  feedback: string | null;
}

export interface FactCheckInput {
  question: string;
  script: Script;
}

export interface LlmClient {
  writeScript(input: WriteScriptInput): Promise<LlmResult<Script>>;
  factCheck(input: FactCheckInput): Promise<LlmResult<FactCheck>>;
}
