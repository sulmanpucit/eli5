import type { AppConfig, PlatformId } from '@eli5/core';
import { ConfigError } from '../config.js';
import type { JobRunMode } from '../db/schema.js';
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

/**
 * CR-02 / CR-03 (03-14, 03-16): the run mode a new job records. Order: dry run (any source), then a fake
 * publisher, then a real publisher with fake content (allowFakeContent), else a real publish.
 */
export function runModeFor(config: AppConfig, env: Env, dryRunFlag: boolean): JobRunMode {
  if (isDryRun(config, env, dryRunFlag)) return 'dry_run';
  if (config.publisher.youtube.provider === 'fake') return 'fake_publisher';
  if (fakeContentProviders(config).length > 0) return 'publish_fake_content';
  return 'publish';
}

/**
 * WR-12 / T-03-16-02: a real publishing run never resumes content produced under a dry run, a fake
 * publisher or an unknown (pre-0004) mode. Non-publishing runs (dry run, fake publisher) may resume any
 * job: they cannot publish. A publish_fake_content run resumes publish jobs, and its own mode only while
 * pipeline.allowFakeContent is still on.
 */
export function canResumeUnder(jobMode: JobRunMode | null, runMode: JobRunMode, allowFakeContent: boolean): boolean {
  if (runMode === 'dry_run' || runMode === 'fake_publisher') return true;
  if (jobMode === 'publish') return true;
  if (runMode === 'publish_fake_content') return jobMode === 'publish_fake_content' && allowFakeContent;
  return false;
}

/** PUB-07 / D-20: every platform in a fixed order (YouTube first: it is the primary platform today). */
export const PLATFORM_ORDER: readonly PlatformId[] = ['youtube', 'tiktok', 'instagram', 'facebook'];

/** PUB-07: whether publishing.platforms.<platform> is on. The global kill switch is checked separately. */
export function isPlatformEnabled(config: AppConfig, platform: PlatformId): boolean {
  return config.publishing.platforms[platform] === true;
}

/** PUB-07: the enabled platforms in PLATFORM_ORDER (may be empty; createPublishers rejects that). */
export function enabledPlatforms(config: AppConfig): PlatformId[] {
  return PLATFORM_ORDER.filter((p) => isPlatformEnabled(config, p));
}

/**
 * PUB-07: the platform whose upload row settles the job (the first enabled one in PLATFORM_ORDER).
 * Throws ConfigError when no platform is enabled (fail closed).
 */
export function primaryPlatform(config: AppConfig): PlatformId {
  const first = enabledPlatforms(config)[0];
  if (!first) {
    throw new ConfigError(
      'no platform enabled in publishing.platforms; to pause publishing use the kill switch (ELI5_KILL_SWITCH=1) instead',
    );
  }
  return first;
}
