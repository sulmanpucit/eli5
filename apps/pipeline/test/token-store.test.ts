import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type OpenDb } from '../src/db/client.js';
import { createRepo, type Repo } from '../src/db/repo.js';
import { ReauthRequiredError } from '../src/security/errors.js';
import { createTokenStore } from '../src/security/token-store.js';
import { silent } from './helpers/deps.js';

const TOKENS = {
  access_token: 'ya29.ACCESS-TOKEN-VALUE-0123456789',
  refresh_token: '1//REFRESH-TOKEN-VALUE-abcdefghij',
  scope: 'https://www.googleapis.com/auth/youtube.upload',
  token_type: 'Bearer',
  expiry_date: 1_900_000_000_000,
};
const SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];

describe('encrypted TokenStore (FND-05)', () => {
  let db: OpenDb;
  let repo: Repo;
  const key = randomBytes(32);

  beforeEach(async () => {
    db = await openDb({ url: ':memory:' });
    repo = createRepo(db.db);
  });
  afterEach(() => db.close());

  it('5: save then get round-trips, and the raw row holds no token substring', async () => {
    const store = createTokenStore({ repo, key, logger: silent });
    await store.save('youtube', 'UC_A', TOKENS, SCOPES);
    const got = await store.get('youtube', 'UC_A');
    expect(got).toEqual({ platform: 'youtube', accountId: 'UC_A', tokens: TOKENS, scopes: SCOPES });
    // Latest row for the platform when accountId is omitted.
    expect((await store.get('youtube'))?.accountId).toBe('UC_A');
    expect(await store.get('tiktok')).toBeNull();

    const rs = await db.client.execute('SELECT * FROM oauth_tokens');
    const raw = JSON.stringify(rs.rows);
    expect(rs.rows).toHaveLength(1);
    expect(rs.rows[0]?.key_version ?? rs.rows[0]?.keyVersion).toBe('v1');
    for (const secret of [TOKENS.access_token, TOKENS.refresh_token]) {
      for (let i = 0; i + 12 <= secret.length; i++) expect(raw).not.toContain(secret.slice(i, i + 12));
    }
  });

  it('6: a ciphertext moved to another account row fails to decrypt (AAD binding)', async () => {
    const store = createTokenStore({ repo, key, logger: silent });
    await store.save('youtube', 'UC_A', TOKENS, SCOPES);
    const rowA = await repo.tokens.get('youtube', 'UC_A');
    expect(rowA).not.toBeNull();
    await repo.tokens.upsert({
      platform: 'youtube',
      accountId: 'UC_B',
      ciphertext: rowA!.ciphertext,
      keyVersion: 'v1',
      scopes: rowA!.scopes,
    });
    await expect(store.get('youtube', 'UC_B')).rejects.toThrow();
    // Wrong key fails as well.
    const other = createTokenStore({ repo, key: randomBytes(32), logger: silent });
    await expect(other.get('youtube', 'UC_A')).rejects.toThrow();
  });

  it('IN-05: a wrong TOKEN_ENC_KEY surfaces as ReauthRequiredError naming the key, never the value', async () => {
    const store = createTokenStore({ repo, key, logger: silent });
    await store.save('youtube', 'UC_A', TOKENS, SCOPES);
    const other = createTokenStore({ repo, key: randomBytes(32), logger: silent });
    const p = other.get('youtube', 'UC_A');
    await expect(p).rejects.toBeInstanceOf(ReauthRequiredError);
    await expect(p).rejects.toThrow(/TOKEN_ENC_KEY/);
    await expect(p).rejects.not.toThrow(/Unsupported state/);
  });

  it('IN-05: an unknown key version is reported clearly', async () => {
    const store = createTokenStore({ repo, key, logger: silent });
    await store.save('youtube', 'UC_A', TOKENS, SCOPES);
    const row = await repo.tokens.get('youtube', 'UC_A');
    await repo.tokens.upsert({ ...row!, keyVersion: 'v9' });
    const p = store.get('youtube', 'UC_A');
    await expect(p).rejects.toBeInstanceOf(ReauthRequiredError);
    await expect(p).rejects.toThrow(/key version v9/);
  });
});
