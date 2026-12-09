import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  JargonConfigSchema,
  StyleCatalogSchema,
  VariationCatalogSchema,
  type JargonConfig,
  type StyleCatalog,
  type VariationCatalog,
} from '@eli5/core';
import type { z } from 'zod';
import { ConfigError, readYaml } from '../../config.js';

export type PromptName = 'script' | 'factcheck' | 'topic-safety' | 'topic-dedupe';

export interface LoadedPrompt {
  text: string;
  /** First 12 hex chars of sha256(rendered text); recorded on job_stages as promptVersion (T-01-18). */
  version: string;
}

/** Read the raw template <promptsDir>/<name>.md. promptsDir is already absolute (loadConfig resolves it). */
export function loadPromptTemplate(promptsDir: string, name: PromptName): string {
  const file = path.join(promptsDir, `${name}.md`);
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    throw new ConfigError(`prompt file ${name}.md could not be read from paths.promptsDir (${(e as Error).name})`);
  }
  if (text.trim().length === 0) throw new ConfigError(`prompt file ${name}.md is empty`);
  return text;
}

/**
 * Substitute {{name}} placeholders. A placeholder with no value is a ConfigError naming the placeholder
 * only (T-02-06). The version is the hash of the rendered text, so a jargon.yaml edit bumps it.
 */
export function renderPrompt(template: string, vars: Readonly<Record<string, string | number>>): LoadedPrompt {
  const text = template.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (m, name: string) => {
    const v = vars[name];
    if (v === undefined) throw new ConfigError(`prompt placeholder {{${name}}} has no value`);
    return String(v);
  });
  return { text, version: createHash('sha256').update(text).digest('hex').slice(0, 12) };
}

/** Values for config/prompts/script.md. The word lists come only from jargon.yaml (D-06). */
export function scriptPromptVars(jargon: JargonConfig, targets: { min: number; max: number }): Record<string, string | number> {
  return {
    bannedList: jargon.banned.map((b) => `   - ${b.word} -> ${b.say}`).join('\n'),
    kidDirectedList: jargon.kidDirected.join(', '),
    ctaList: jargon.cta.map((c) => `"${c}"`).join(', '),
    minWords: targets.min,
    maxWords: targets.max,
  };
}

/** Values for config/prompts/factcheck.md. */
export function factcheckPromptVars(jargon: JargonConfig): Record<string, string> {
  return { bannedWords: [...new Set(jargon.banned.map((b) => b.word))].join(', ') };
}

function loadValidatedYaml<T>(file: string, schema: z.ZodType<T>): T {
  const name = path.basename(file);
  if (!existsSync(file)) throw new ConfigError(`${name} is missing`);
  const parsed = schema.safeParse(readYaml(file));
  // T-02-02: name the file and the failing paths, never the content.
  if (!parsed.success) {
    const paths = parsed.error.issues.map((i) => (i.path.length > 0 ? i.path.join('.') : '(root)'));
    throw new ConfigError(`${name} is invalid at: ${[...new Set(paths)].join(', ')}`);
  }
  return parsed.data;
}

/** <promptsDir>/jargon.yaml, Zod-validated (T-02-02). */
export function loadJargon(promptsDir: string): JargonConfig {
  return loadValidatedYaml(path.join(promptsDir, 'jargon.yaml'), JargonConfigSchema);
}

/** paths.variationFile (config/variation.yaml), Zod-validated (T-02-02). */
export function loadVariationCatalog(file: string): VariationCatalog {
  return loadValidatedYaml(file, VariationCatalogSchema);
}

/** paths.styleFile (config/style.yaml): Zod-validated with the D-16 contrast rule and luma floor (T-03-19). */
export function loadStyleCatalog(file: string): StyleCatalog {
  return loadValidatedYaml(file, StyleCatalogSchema);
}
