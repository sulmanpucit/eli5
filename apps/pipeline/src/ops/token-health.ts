import type { AppConfig, Notifier, TokenStore } from '@eli5/core';
import { hhmmToMinutes } from '@eli5/core';
import { createYoutubePublisher, type YoutubeClients } from '../adapters/publish/youtube.js';
import type { Logger } from '../logger.js';
import { requireGoogleOAuthClient } from '../oauth/youtube-helper.js';
import { loadEncryptionKey } from '../security/crypto.js';

/**
 * OPS-07 / D-17 (research Pattern 12): the daily token check (token-health.yml, 10:23 UTC, about 2 h before
 * the first slot run). It force-refreshes the stored YouTube grant and calls channels.list(mine), so a revoked
 * or lapsed grant, a lost TOKEN_ENC_KEY or a missing token is caught hours before a slot needs it. A rotated
 * token is saved (encrypted) through the normal token store. Only failures alert (D-17).
 *
 * T-04-09-02: alerts and logs carry the error message only (sanitized Google errors / ReauthRequiredError /
 * ConfigError naming a variable), never a token, the key or a stack.
 */

type Env = Readonly<Record<string, string | undefined>>;

export interface TokenCheckDeps {
  config: AppConfig;
  env: Env;
  logger: Logger;
  notifier: Notifier;
  /** Opens the token store with the loaded key (CLI: openDb + createRepo + createTokenStore). */
  makeStore: (key: Buffer) => Promise<{ store: TokenStore; close: () => void }>;
  /** Test seam: the Google clients (defaults to the real OAuth2Client + youtube v3). */
  clientFactory?: () => YoutubeClients;
  /** p-retry minTimeout for the channels.list call (tests pass 1). */
  retryMinTimeoutMs?: number;
}

export interface TokenCheckReport {
  ok: boolean;
  skipped?: string;
  accountId?: string;
  channelId?: string | null;
  refreshed?: boolean;
  error?: string;
}

export interface TokenCheckResult {
  exitCode: 0 | 1;
  report: TokenCheckReport;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** 'HH:MM' UTC when the first slot's run window opens (slot 0 go-live minus leadMinutes). */
export function firstSlotRunUtc(config: AppConfig): string {
  const first = config.schedule.slotsUtc[0] ?? '14:00';
  const m = (((hhmmToMinutes(first) - config.schedule.leadMinutes) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

export async function runTokenCheck(d: TokenCheckDeps): Promise<TokenCheckResult> {
  const cfg = d.config.publisher.youtube;
  if (cfg.provider !== 'youtube') {
    return { exitCode: 0, report: { ok: true, skipped: 'publisher.youtube.provider is fake' } };
  }

  let close: (() => void) | null = null;
  try {
    // Fail fast on missing secrets (the errors name the variable, never its value).
    requireGoogleOAuthClient(d.env);
    const key = loadEncryptionKey(d.env);
    const opened = await d.makeStore(key);
    close = opened.close;
    const publisher = createYoutubePublisher({
      config: cfg,
      tokenStore: opened.store,
      logger: d.logger,
      env: d.env,
      ...(d.clientFactory ? { clientFactory: d.clientFactory } : {}),
      ...(d.retryMinTimeoutMs !== undefined ? { retryMinTimeoutMs: d.retryMinTimeoutMs } : {}),
    });
    const health = await publisher.checkHealth();
    // Success: no alert (D-17); log ids only.
    d.logger.info({ accountId: cfg.accountId, channelId: health.channelId, refreshed: health.refreshed }, 'token check ok');
    return { exitCode: 0, report: { ok: true, accountId: cfg.accountId, channelId: health.channelId, refreshed: health.refreshed } };
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    const detail = err.message.slice(0, 1500);
    d.logger.error({ accountId: cfg.accountId, err: err.name }, 'token check failed');
    await d.notifier.alert({
      level: 'error',
      stage: 'token',
      kind: 'token',
      message: (
        `YouTube token check failed: ${detail}. ` +
        `Re-run \`pnpm eli5 oauth youtube\` on the host before the ${firstSlotRunUtc(d.config)} UTC slot run.`
      ).slice(0, 2000),
    });
    return { exitCode: 1, report: { ok: false, accountId: cfg.accountId, error: `${err.name}: ${detail}` } };
  } finally {
    close?.();
  }
}
