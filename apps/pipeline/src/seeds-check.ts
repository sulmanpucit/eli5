import {
  classifyPair,
  jaccard,
  normalizeQuestion,
  prefilterTopic,
  type JargonConfig,
  type LlmClient,
  type Seed,
} from '@eli5/core';

export interface SeedPair {
  a: string;
  b: string;
  questionA: string;
  questionB: string;
  score: number;
  /** --llm only: the sameQuestion tie-break verdict for a grey pair. */
  llm?: { same: boolean; reason: string } | null;
}

export interface SeedsCheckReport {
  seeds: number;
  /** D-12: identical content-token sets (Jaccard 1): the second will be skipped as a duplicate. */
  duplicates: SeedPair[];
  /** D-12: grey band (>= grey floor): the LLM tie-break decides at run time. */
  grey: SeedPair[];
  /** D-13: seeds the deterministic safety prefilter would reject. */
  prefilter: Array<{ id: string; question: string; category: string; match: string }>;
  /** Phase 1 D-02: kid-directed wording (jargon.yaml kidDirected) that fails script lint when restated. */
  kidDirected: Array<{ id: string; question: string; words: string[] }>;
}

export interface SeedsCheckInput {
  seeds: readonly Seed[];
  jargon: JargonConfig;
  grey: number;
  /** When given, grey pairs are also sent to llm.sameQuestion (`seeds check --llm`). */
  llm?: LlmClient | null;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `pnpm eli5 seeds check`: problems in the seed file, before they cost a slot. Offline unless llm is set. */
export async function checkSeeds({ seeds, jargon, grey, llm }: SeedsCheckInput): Promise<SeedsCheckReport> {
  const report: SeedsCheckReport = { seeds: seeds.length, duplicates: [], grey: [], prefilter: [], kidDirected: [] };
  const kid = jargon.kidDirected.map((w) => ({ w, re: new RegExp(`\\b${escape(w)}\\b`, 'i') }));

  for (const s of seeds) {
    const hit = prefilterTopic(s.question);
    if (hit) report.prefilter.push({ id: s.id, question: s.question, category: hit.category, match: hit.match });
    const words = kid.filter((k) => k.re.test(s.question)).map((k) => k.w);
    if (words.length > 0) report.kidDirected.push({ id: s.id, question: s.question, words });
  }

  const tokens = seeds.map((s) => normalizeQuestion(s.question));
  for (let i = 0; i < seeds.length; i++) {
    for (let j = i + 1; j < seeds.length; j++) {
      const score = jaccard(tokens[i]!, tokens[j]!);
      const cls = classifyPair(score, { grey });
      if (cls === 'distinct') continue;
      const pair: SeedPair = {
        a: seeds[i]!.id,
        b: seeds[j]!.id,
        questionA: seeds[i]!.question,
        questionB: seeds[j]!.question,
        score: Math.round(score * 1000) / 1000,
      };
      (cls === 'duplicate' ? report.duplicates : report.grey).push(pair);
    }
  }
  report.grey.sort((x, y) => y.score - x.score);

  if (llm) {
    for (const p of report.grey) {
      const res = await llm.sameQuestion({ a: p.questionA, b: p.questionB });
      p.llm = { same: res.output.same, reason: res.output.reason };
    }
  }
  return report;
}
