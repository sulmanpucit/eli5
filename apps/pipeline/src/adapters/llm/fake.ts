import type { FactCheck, LlmClient, LlmResult, Script } from '@eli5/core';
import type { FakeLlmConfigSchema } from '@eli5/core';
import type { z } from 'zod';

type FakeLlmConfig = z.infer<typeof FakeLlmConfigSchema>;

const meta = { provider: 'fake', model: 'fake', promptVersion: 'fake-v1' } as const;

function countWords(s: string): number {
  return s.split(/\s+/).filter(Boolean).length;
}

/** Deterministic writer + verifier. failFactCheck makes the verifier flag one misleading claim. */
export function createFakeLlmClient(cfg: FakeLlmConfig): LlmClient {
  return {
    async writeScript({ question }): Promise<LlmResult<Script>> {
      const beats: Script['beats'] = [
        {
          kind: 'explanation',
          narration: 'Here is the short version that a curious five year old would get.',
          diagramCue: null,
        },
        {
          kind: 'analogy',
          narration: 'Think of it like a busy playground where everyone bumps into each other.',
          diagramCue: null,
        },
        {
          kind: 'twist',
          narration: 'And the surprising part is that you see it happen every single day.',
          diagramCue: null,
        },
      ];
      const loopBackClose = `So next time someone asks you, just remember: ${question}`;
      const script: Script = {
        hook: question,
        beats,
        analogy: 'A busy playground where everyone bumps into each other.',
        loopBackClose,
        estimatedWords: countWords([question, ...beats.map((b) => b.narration), loopBackClose].join(' ')),
      };
      return { output: script, ...meta };
    },

    async factCheck({ script }): Promise<LlmResult<FactCheck>> {
      const claims: FactCheck['claims'] = script.beats.map((b) => ({
        claim: b.narration,
        label: 'accurate',
        reason: 'fake verifier accepts every claim',
        fix: null,
      }));
      if (cfg.failFactCheck) {
        claims.push({
          claim: script.beats[0]?.narration ?? script.hook,
          label: 'misleading',
          reason: 'fake verifier configured to fail (llm.failFactCheck)',
          fix: 'Rewrite the claim with the correct mechanism.',
        });
      }
      return { output: { claims, summary: cfg.failFactCheck ? 'fake: failing' : 'fake: all accurate' }, ...meta };
    },
  };
}
