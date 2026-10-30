import type { StoredToken, TokenStore } from '@eli5/core';
import type { Repo } from '../db/repo.js';
import type { Logger } from '../logger.js';
import { decrypt, encrypt } from './crypto.js';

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
      const plain = decrypt(row.ciphertext, key, aadFor(row.platform, row.accountId));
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
