import type { StoredToken, TokenStore } from '@eli5/core';
import type { Repo } from '../db/repo.js';
import type { Logger } from '../logger.js';
import { decrypt, encrypt } from './crypto.js';
import { ReauthRequiredError } from './errors.js';

export interface TokenStoreDeps {
  repo: Pick<Repo, 'tokens'>;
  key: Buffer;
  logger: Logger;
}

const KEY_VERSION = 'v1';
const aadFor = (platform: string, accountId: string): string => `${platform}:${accountId}`;

/**
 * FND-05: TokenStore over oauth_tokens. Rows hold only AES-256-GCM ciphertext bound to
 * platform:accountId. Logs carry platform, accountId and updatedAt only (T-01-22).
 */
export function createTokenStore({ repo, key, logger }: TokenStoreDeps): TokenStore {
  const log = logger.child({ component: 'token-store' });
  return {
    async get(platform, accountId) {
      const row = await repo.tokens.get(platform, accountId);
      if (!row) return null;
      // IN-05: name the likely cause instead of surfacing an opaque crypto error.
      if (row.keyVersion !== KEY_VERSION) {
        throw new ReauthRequiredError(
          row.platform,
          `stored token uses key version ${row.keyVersion.slice(0, 16)}, this build expects ${KEY_VERSION}`,
        );
      }
      let plain: string;
      try {
        plain = decrypt(row.ciphertext, key, aadFor(row.platform, row.accountId));
      } catch {
        log.warn({ platform: row.platform, accountId: row.accountId }, 'oauth token could not be decrypted');
        throw new ReauthRequiredError(
          row.platform,
          'stored token could not be decrypted: TOKEN_ENC_KEY is not the key it was saved with (restore that key), or the row was altered',
        );
      }
      const parsed = JSON.parse(plain) as Record<string, unknown>;
      log.debug({ platform: row.platform, accountId: row.accountId, updatedAt: row.updatedAt }, 'oauth token loaded');
      const stored: StoredToken = {
        platform: row.platform,
        accountId: row.accountId,
        tokens: parsed,
        scopes: row.scopes ? row.scopes.split(' ').filter(Boolean) : [],
      };
      return stored;
    },
    async save(platform, accountId, tokens, scopes) {
      const ciphertext = encrypt(JSON.stringify(tokens), key, aadFor(platform, accountId));
      await repo.tokens.upsert({ platform, accountId, ciphertext, keyVersion: KEY_VERSION, scopes: scopes.join(' ') });
      log.info({ platform, accountId, updatedAt: new Date().toISOString() }, 'oauth token saved (encrypted)');
    },
  };
}
