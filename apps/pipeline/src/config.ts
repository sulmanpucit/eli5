import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { parse as parseYaml } from 'yaml';
import { AppConfigSchema, type AppConfig } from '@eli5/core';
import { z } from 'zod';

/** Config could not be loaded or validated. The message names config paths, never values. */
export class ConfigError extends Error {
  override name = 'ConfigError';
}

/**
 * Single table of env var → dotted config path. Env wins over the overlay (config/local.yaml, or the
 * file named by ELI5_CONFIG_FILE), which wins over config/default.yaml. Later plans add their entries here.
 */
export const ENV_OVERRIDES: Record<string, string> = {
  ELI5_RUNS_DIR: 'paths.runsDir',
  ELI5_LLM_PROVIDER: 'llm.provider',
  ELI5_TTS_PROVIDER: 'tts.provider',
  ELI5_TOPICS_PROVIDER: 'topics.provider',
  ELI5_MUSIC_PROVIDER: 'music.provider',
  ELI5_STOCK_PROVIDER: 'stock.provider',
  // FND-04: TURSO_DATABASE_URL is listed after DATABASE_URL so Turso wins when both are set.
  DATABASE_URL: 'db.url',
  TURSO_DATABASE_URL: 'db.url',
  TURSO_AUTH_TOKEN: 'db.authToken',
  ELI5_DRY_RUN: 'pipeline.dryRun',
  ELI5_ALLOW_FAKE_CONTENT: 'pipeline.allowFakeContent',
  ELI5_YOUTUBE_PROVIDER: 'publisher.youtube.provider',
  ELI5_YOUTUBE_PRIVACY: 'publisher.youtube.privacy',
  // D-03: render tuning per host (Docker/Actions vs a laptop).
  ELI5_RENDER_CONCURRENCY: 'render.concurrency',
  ELI5_X264_PRESET: 'render.x264Preset',
  ELI5_RENDER_GL: 'render.gl',
  // D-01/D-05: owner-gated automatic re-upload of a clearly-missing interrupted upload (plan 04-11).
  ELI5_RECONCILE_AUTO_REUPLOAD: 'reconcile.autoReupload',
};

/** Config paths whose env value is a boolean: '1'/'true' → true, '0'/'false' → false (else zod rejects it). */
const BOOLEAN_PATHS = new Set(['pipeline.dryRun', 'pipeline.allowFakeContent', 'reconcile.autoReupload']);

function coerceEnv(dotted: string, value: string): unknown {
  if (!BOOLEAN_PATHS.has(dotted)) return value;
  const v = value.trim().toLowerCase();
  if (v === '1' || v === 'true') return true;
  if (v === '0' || v === 'false') return false;
  return value;
}

type Plain = Record<string, unknown>;

function isPlainObject(v: unknown): v is Plain {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Recursive merge of plain objects; arrays and scalars from `override` replace those in `base`. */
export function deepMerge<T extends Plain>(base: T, override: Plain): T {
  const out: Plain = { ...base };
  for (const [k, v] of Object.entries(override)) {
    const cur = out[k];
    out[k] = isPlainObject(cur) && isPlainObject(v) ? deepMerge(cur, v) : v;
  }
  return out as T;
}

function setByPath(obj: Plain, dotted: string, value: unknown): void {
  const keys = dotted.split('.');
  let node = obj;
  for (const k of keys.slice(0, -1)) {
    if (!isPlainObject(node[k])) node[k] = {};
    node = node[k] as Plain;
  }
  node[keys.at(-1)!] = value;
}

export function readYaml(file: string): Plain {
  if (!existsSync(file)) return {};
  let parsed: unknown;
  try {
    parsed = parseYaml(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new ConfigError(`${path.basename(file)} is not valid YAML (${(e as Error).name})`);
  }
  if (parsed == null) return {};
  if (!isPlainObject(parsed)) throw new ConfigError(`${path.basename(file)} must be a mapping at the top level`);
  return parsed;
}

/** Load <root>/.env into process.env without overwriting variables that are already set. */
function loadDotEnv(root: string): void {
  const file = path.join(root, '.env');
  if (!existsSync(file)) return;
  const parsed = parseEnv(readFileSync(file, 'utf8'));
  for (const [k, v] of Object.entries(parsed)) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
}

export interface LoadConfigOptions {
  root: string;
  env?: Readonly<Record<string, string | undefined>>;
}

/** WR-09: any value other than empty, '0' or 'false' turns the implicit .env load off. */
function dotEnvDisabled(env: Readonly<Record<string, string | undefined>>): boolean {
  const v = (env.ELI5_NO_DOTENV ?? '').trim().toLowerCase();
  return v !== '' && v !== '0' && v !== 'false';
}

export function loadConfig({ root, env = process.env }: LoadConfigOptions): AppConfig {
  // .env only feeds the real process environment; tests pass an explicit env and stay hermetic.
  // ELI5_NO_DOTENV lets a subprocess (the e2e fake test) opt out so nothing from a developer's .env leaks in.
  if (env === process.env && !dotEnvDisabled(env)) loadDotEnv(root);

  let raw = readYaml(path.join(root, 'config', 'default.yaml'));
  // An explicit env (tests) skips the implicit config/local.yaml, so a developer's real-mode overlay
  // never leaks into hermetic runs. An explicit ELI5_CONFIG_FILE still applies.
  const useOverlay = env === process.env || (env.ELI5_CONFIG_FILE ?? '') !== '';
  if (useOverlay) raw = deepMerge(raw, readYaml(overlayPath(root, env)));
  for (const [envName, dotted] of Object.entries(ENV_OVERRIDES)) {
    const v = env[envName];
    if (v !== undefined && v !== '') setByPath(raw, dotted, coerceEnv(dotted, v));
  }

  const result = AppConfigSchema.safeParse(raw);
  if (!result.success) throw toConfigError(result.error);
  const cfg = result.data;

  cfg.paths = {
    runsDir: path.resolve(root, cfg.paths.runsDir),
    seedsFile: path.resolve(root, cfg.paths.seedsFile),
    promptsDir: path.resolve(root, cfg.paths.promptsDir),
    variationFile: path.resolve(root, cfg.paths.variationFile),
    styleFile: path.resolve(root, cfg.paths.styleFile),
    musicDir: path.resolve(root, cfg.paths.musicDir),
  };
  cfg.music.manifest = path.resolve(root, cfg.music.manifest);
  cfg.db.url = resolveDbUrl(root, cfg.db.url);
  return cfg;
}

/**
 * The overlay merged on top of config/default.yaml. ELI5_CONFIG_FILE (absolute, or relative to the
 * repo root) replaces config/local.yaml; it is how a Docker real run gets the host's overlay, since
 * config/local.yaml is excluded from the image. A missing ELI5_CONFIG_FILE is an error, never a
 * silent fall-back to the fake defaults.
 */
export function overlayPath(root: string, env: Readonly<Record<string, string | undefined>>): string {
  const override = env.ELI5_CONFIG_FILE;
  if (override === undefined || override === '') return path.join(root, 'config', 'local.yaml');
  const file = path.resolve(root, override);
  if (!existsSync(file)) throw new ConfigError('ELI5_CONFIG_FILE points at a file that does not exist');
  return file;
}

/** A relative `file:` URL is resolved against the repo root (never the cwd). Other URLs pass through. */
export function resolveDbUrl(root: string, url: string): string {
  if (!url.startsWith('file:')) return url;
  const file = url.slice('file:'.length);
  if (file === '' || file === ':memory:' || file.startsWith('//') || path.isAbsolute(file)) return url;
  return 'file:' + path.resolve(root, file);
}

/** T-01-01: list failing paths and issue codes only, never the offending values. */
function toConfigError(err: z.ZodError): ConfigError {
  const lines = err.issues.map((i) => {
    const p = i.path.length > 0 ? i.path.join('.') : '(root)';
    return `  - ${p}: ${i.code}`;
  });
  return new ConfigError(`invalid configuration:\n${lines.join('\n')}`);
}
