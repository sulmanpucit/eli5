import type { FactCheck } from '../schemas/factcheck.js';
import type { BeatRole, Script } from '../schemas/script.js';
import type { SameQuestion, TopicSafety } from '../schemas/topic.js';
import type { Variation } from '../schemas/variation.js';

export interface LlmResult<T> {
  output: T;
  provider: string;
  model: string;
  promptVersion: string;
  /** D-19 / OPS-06: token usage reported by the provider (absent for the fake); stored in the stage meta for the cost estimate. */
  usage?: { inputTokens: number; outputTokens: number };
}

/** Feedback blocks for a writer revision; each is null when that check did not ask for changes. */
export interface WriteScriptFeedback {
  /** D-10: failing fact-check claims. */
  fact: string | null;
  /** D-06: lint issues (banned words, long sentences, structure...). */
  lint: string | null;
  /** AUD-03: tighten/extend instructions from the duration loop. */
  length: string | null;
}

export interface WriteScriptInput {
  question: string;
  category: string;
  /** CONT-06: structure, hook style and analogy world chosen in code for this video. */
  variation: Variation;
  /** Role sequence of variation.structure (from the catalog), so adapters need not load it. */
  structureRoles: readonly BeatRole[];
  /** D-08: spoken-word target derived in code (targetWordRange). */
  targetWords: { min: number; max: number };
  /** D-08 nudge: cutaway beats to aim for (cutawayTarget(jobId)); lint only enforces at most 2. */
  cutawayTarget: 0 | 1 | 2;
  /** WR-05: the script being revised, or null for a first draft. */
  previous: Script | null;
  feedback: WriteScriptFeedback;
}

export interface FactCheckInput {
  question: string;
  script: Script;
}

export interface ClassifyTopicInput {
  question: string;
  category: string;
}

export interface SameQuestionInput {
  a: string;
  b: string;
}

export interface LlmClient {
  writeScript(input: WriteScriptInput): Promise<LlmResult<Script>>;
  factCheck(input: FactCheckInput): Promise<LlmResult<FactCheck>>;
  /** CONT-02 / D-13: safety verdict for a topic question (role 'classifier'). */
  classifyTopic(input: ClassifyTopicInput): Promise<LlmResult<TopicSafety>>;
  /** D-12: grey-band tie-break, would one 75-second explainer fully answer both questions? */
  sameQuestion(input: SameQuestionInput): Promise<LlmResult<SameQuestion>>;
}
