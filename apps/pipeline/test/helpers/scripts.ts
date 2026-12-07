import type { WriteScriptInput } from '@eli5/core';
import { fakeScriptFor } from '../../src/adapters/llm/fake.js';

export const A_CLASSIC = ['hook', 'picture', 'question', 'reveal', 'wow', 'callback', 'close'] as const;

/** A complete first-draft writer input (structure A-classic, targets 208-232) with overrides. */
export function writerInput(overrides: Partial<WriteScriptInput> = {}): WriteScriptInput {
  return {
    question: 'Why is the sky blue?',
    category: 'science-nature',
    variation: { structure: 'A-classic', hookStyle: 'contrast', analogyWorld: 'weather' },
    structureRoles: A_CLASSIC,
    targetWords: { min: 208, max: 232 },
    cutawayTarget: 1,
    previous: null,
    feedback: { fact: null, lint: null, length: null },
    ...overrides,
  };
}

/** The approved sky-blue script with A-classic roles (lints clean). */
export const skyBlue = () => fakeScriptFor(A_CLASSIC);
