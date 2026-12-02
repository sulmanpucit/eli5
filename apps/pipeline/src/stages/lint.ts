import {
  lintPasses,
  lintScript,
  targetWordRange,
  type BeatRole,
  type LintResult,
  type Script,
  type Variation,
  type WordTargets,
} from '@eli5/core';
import type { Deps } from '../container.js';
import { loadJargon, loadVariationCatalog } from '../adapters/llm/prompts.js';
import { ConfigError } from '../config.js';

/** D-08: spoken-word targets from pipeline.duration and the approved speed factor. */
export function wordTargets(deps: Deps): WordTargets {
  return targetWordRange(deps.config.pipeline.duration, deps.config.audio.speed.factor);
}

/** Role sequence of a structure id from config/variation.yaml. */
export function structureRoles(deps: Deps, structure: string): BeatRole[] {
  const roles = loadVariationCatalog(deps.config.paths.variationFile).structures[structure];
  if (!roles) throw new ConfigError(`variation.yaml has no structure "${structure}"`);
  return roles;
}

/** D-06: lint a script in code against the chosen structure, the word targets and jargon.yaml. */
export function runLint(deps: Deps, script: Script, variation: Variation): LintResult {
  const issues = lintScript(script, {
    structure: structureRoles(deps, variation.structure),
    targets: wordTargets(deps),
    jargon: loadJargon(deps.config.paths.promptsDir),
  });
  return { issues, passed: lintPasses(issues) };
}
