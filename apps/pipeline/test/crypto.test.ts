import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ConfigError } from '../src/config.js';
import { decrypt, encrypt, loadEncryptionKey } from '../src/security/crypto.js';

const AAD = 'youtube:UC123';

function flipByte(b64: string, index = 0): string {
  const buf = Buffer.from(b64, 'base64');
  buf[index] = (buf[index] ?? 0) ^ 0xff;
  return buf.toString('base64');
}

describe('AES-256-GCM token crypto (FND-05)', () => {
  const key = randomBytes(32);

  it('1: round-trips and uses a random IV per encryption', () => {
    const plain = JSON.stringify({ access_token: 'ya29.abc', refresh_token: '1//xyz' });
    const a = encrypt(plain, key, AAD);
    const b = encrypt(plain, key, AAD);
    expect(a.startsWith('v1:')).toBe(true);
    expect(a.split(':')).toHaveLength(4);
    expect(a).not.toBe(b);
    expect(decrypt(a, key, AAD)).toBe(plain);
    expect(decrypt(b, key, AAD)).toBe(plain);
  });

  it('2: wrong key, wrong AAD, flipped tag or flipped ciphertext all throw', () => {
    const blob = encrypt('secret payload', key, AAD);
    const [v, iv, tag, ct] = blob.split(':') as [string, string, string, string];
    expect(() => decrypt(blob, randomBytes(32), AAD)).toThrow();
    expect(() => decrypt(blob, key, 'youtube:OTHER')).toThrow();
    expect(() => decrypt([v, iv, flipByte(tag), ct].join(':'), key, AAD)).toThrow();
    expect(() => decrypt([v, iv, tag, flipByte(ct)].join(':'), key, AAD)).toThrow();
  });

  it('3: a blob with an unknown version prefix throws "unknown token format"', () => {
    const blob = encrypt('x', key, AAD).replace(/^v1:/, 'v2:');
    expect(() => decrypt(blob, key, AAD)).toThrow(/unknown token format/);
    expect(() => decrypt('garbage', key, AAD)).toThrow(/unknown token format/);
  });

  it('4: loadEncryptionKey requires 32 bytes of base64 and never echoes the value', () => {
    expect(loadEncryptionKey({ TOKEN_ENC_KEY: key.toString('base64') }).equals(key)).toBe(true);
    expect(() => loadEncryptionKey({})).toThrow(ConfigError);
    expect(() => loadEncryptionKey({})).toThrow(/TOKEN_ENC_KEY/);
    const short = randomBytes(16).toString('base64');
    let msg = '';
    try {
      loadEncryptionKey({ TOKEN_ENC_KEY: short });
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      msg = (e as Error).message;
    }
    expect(msg).toMatch(/TOKEN_ENC_KEY/);
    expect(msg).not.toContain(short);
  });
});
