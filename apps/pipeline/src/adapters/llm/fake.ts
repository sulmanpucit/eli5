import type { BeatRole, FactCheck, LlmClient, LlmResult, SameQuestion, Script, TopicSafety } from '@eli5/core';
import type { FakeLlmConfigSchema } from '@eli5/core';
import type { z } from 'zod';
import { SKY_BLUE_SCRIPT } from './fake-script.js';

type FakeLlmConfig = z.infer<typeof FakeLlmConfigSchema>;

const meta = { provider: 'fake', model: 'fake', promptVersion: 'fake-v2' } as const;

/**
 * The fixture script with its beat roles relabelled to follow `structureRoles`. The fixture has 8
 * beats and every catalog structure has 6-7 roles: beat 1 stays hook, the last beat stays close, and
 * the surplus beats repeat the role after the hook (picture or wrong_guess), so the collapsed role
 * sequence equals the structure and there is exactly one reveal. Narration and visuals are unchanged,
 * so the result passes lintScript for every catalog structure.
 */
export function fakeScriptFor(structureRoles: readonly BeatRole[]): Script {
  const script = structuredClone(SKY_BLUE_SCRIPT);
  const n = script.beats.length;
  const roles = [...structureRoles];
  if (roles.length < 3 || roles.length > n || roles[0] !== 'hook' || roles.at(-1) !== 'close') {
    throw new Error(`fake writer cannot fit structure ${roles.join(',')} into ${n} beats`);
  }
  const surplus = n - roles.length;
  const filled: BeatRole[] = [roles[0]!, ...Array<BeatRole>(surplus).fill(roles[1]!), ...roles.slice(1)];
  script.beats.forEach((b, i) => (b.role = filled[i]!));
  return script;
}

/**
 * Deterministic writer + verifier + topic classifier. The writer returns the same lint-passing script for the same
 * structure (first draft and every revision), so loops converge. failFactCheck makes the verifier flag
 * one misleading claim on every call.
 */
export function createFakeLlmClient(cfg: FakeLlmConfig): LlmClient {
  return {
    async writeScript({ structureRoles }): Promise<LlmResult<Script>> {
      return { output: fakeScriptFor(structureRoles), ...meta };
    },

    async factCheck({ script }): Promise<LlmResult<FactCheck>> {
      const claims: FactCheck['claims'] = script.beats.map((b) => ({
        claim: b.narration,
        label: 'accurate',
        reason: 'fake verifier accepts every claim',
        fix: null,
        beatId: b.id,
        where: 'narration',
      }));
      if (cfg.failFactCheck) {
        const first = script.beats[0];
        claims.push({
          claim: first?.narration ?? script.summary,
          label: 'misleading',
          reason: 'fake verifier configured to fail (llm.failFactCheck)',
          fix: 'Rewrite the claim with the correct mechanism.',
          beatId: first?.id ?? null,
          where: 'narration',
        });
      }
      return { output: { claims, summary: cfg.failFactCheck ? 'fake: failing' : 'fake: all accurate' }, ...meta };
    },

    /** Hermetic: every topic is safe (the deterministic prefilter still runs before this). */
    async classifyTopic(): Promise<LlmResult<TopicSafety>> {
      return { output: { verdict: 'ok', reason: 'fake classifier accepts every topic' }, ...meta };
    },

    /** Hermetic: grey-band pairs are different videos; exact duplicates never reach the LLM. */
    async sameQuestion(): Promise<LlmResult<SameQuestion>> {
      return { output: { same: false, reason: 'fake tie-break says different' }, ...meta };
    },
  };
}
