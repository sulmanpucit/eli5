import type { AppConfig } from '@eli5/core';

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
