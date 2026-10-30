import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ConfigError } from '../../config.js';

export interface LoadedPrompt {
  text: string;
  /** First 12 hex chars of sha256(text); recorded on job_stages as promptVersion (T-01-18). */
  version: string;
}

/** Read <promptsDir>/<name>.md. promptsDir is already absolute (loadConfig resolves it). */
export function loadPrompt(promptsDir: string, name: 'script' | 'factcheck'): LoadedPrompt {
  const file = path.join(promptsDir, `${name}.md`);
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    throw new ConfigError(`prompt file ${name}.md could not be read from paths.promptsDir (${(e as Error).name})`);
  }
  if (text.trim().length === 0) throw new ConfigError(`prompt file ${name}.md is empty`);
  return { text, version: createHash('sha256').update(text).digest('hex').slice(0, 12) };
}
