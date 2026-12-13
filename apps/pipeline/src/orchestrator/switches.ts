import type { AppConfig } from '@eli5/core';
import { ConfigError } from '../config.js';
import type { Logger } from '../logger.js';

type Env = Readonly<Record<string, string | undefined>>;

const TRUE = new Set(['1', 'true']);
const OFF = new Set(['', '0', 'false']);

const norm = (v: string | undefined): string => (v ?? '').trim().toLowerCase();

/** FND-06 dry-run: --dry-run, pipeline.dryRun or ELI5_DRY_RUN=1|true. */
export function isDryRun(config: AppConfig, env: Env, cliFlag = false): boolean {
  return cliFlag || config.pipeline.dryRun || TRUE.has(norm(env.ELI5_DRY_RUN));
}

/**
 * FND-06 kill switch, read from `env` AT CALL TIME (call it right before every publisher call).
 * WR-08: `env` is required and is the same source isDryRun reads (deps.env in the pipeline, which
 * is the live process.env in production), so both publish gates always agree.
 * Unset, '', '0' or 'false' defer to config (on when publishing.enabled is false). '1', 'true' and
 * ANY other value are ON: an unparseable switch fails closed (T-01-07).
 */
export function isKillSwitchOn(config: AppConfig, env: Env): boolean {
  const raw = env.ELI5_KILL_SWITCH;
  if (raw === undefined || OFF.has(norm(raw))) return !config.publishing.enabled;
  return true;
}

const CONTENT_PROVIDERS = ['topics', 'llm', 'tts', 'music', 'stock'] as const;

/** WR-05: the content providers (fixed order) configured as 'fake'. */
export function fakeContentProviders(config: AppConfig): string[] {
  return CONTENT_PROVIDERS.filter((k) => (config[k].provider as string) === 'fake');
}

/**
 * WR-05 (T-03-12-01): fail closed. A real publisher on a non-dry run must not receive fake content
 * (test-pattern stock, canned scripts, silent voice...). Throws ConfigError naming config paths only,
 * never values, unless pipeline.allowFakeContent (ELI5_ALLOW_FAKE_CONTENT=1) opts in, which warns.
 * Call it before any job is created.
 */
export function assertNoFakeContentForPublish(config: AppConfig, env: Env, dryRunFlag: boolean, logger: Logger): void {
  if (config.publisher.youtube.provider === 'fake') return;
  if (isDryRun(config, env, dryRunFlag)) return;
  const fakeProviders = fakeContentProviders(config);
  if (fakeProviders.length === 0) return;
  if (config.pipeline.allowFakeContent) {
    logger.warn({ fakeProviders }, 'allowFakeContent: a real publisher will receive fake content');
    return;
  }
  throw new ConfigError(
    `real publisher with fake content provider(s): ${fakeProviders.join(', ')}; configure real providers ` +
      '(stock without keys: stock.provider off) or set pipeline.allowFakeContent: true for testing',
  );
}
