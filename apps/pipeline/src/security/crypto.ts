import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { ConfigError } from '../config.js';

/**
 * FND-05 / T-01-20: AES-256-GCM with a random 96-bit IV per message and AAD binding the
 * ciphertext to its row (`platform:accountId`). Blob format: `v1:<iv b64>:<tag b64>:<ct b64>`.
 */
const ALGO = 'aes-256-gcm';
const VERSION = 'v1';

export function encrypt(plain: string, key: Buffer, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv(ALGO, key, iv);
  c.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [VERSION, iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}

export function decrypt(blob: string, key: Buffer, aad: string): string {
  const parts = blob.split(':');
  const [v, iv, tag, ct] = parts;
  if (parts.length !== 4 || v !== VERSION || iv === undefined || tag === undefined || ct === undefined) {
    throw new Error('unknown token format');
  }
  const d = createDecipheriv(ALGO, key, Buffer.from(iv, 'base64'));
  d.setAAD(Buffer.from(aad, 'utf8'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}

/** 32-byte key from base64 TOKEN_ENC_KEY. The error names the variable, never its value. */
export function loadEncryptionKey(env: Readonly<Record<string, string | undefined>>): Buffer {
  const raw = env.TOKEN_ENC_KEY?.trim();
  const key = raw ? Buffer.from(raw, 'base64') : Buffer.alloc(0);
  if (key.length !== 32) {
    throw new ConfigError('TOKEN_ENC_KEY must be 32 bytes base64 (openssl rand -base64 32)');
  }
  return key;
}
