import { afterEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';

const ORIGINAL = process.env.ELI5_LOG_LEVEL;

describe('createLogger', () => {
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.ELI5_LOG_LEVEL;
    else process.env.ELI5_LOG_LEVEL = ORIGINAL;
  });

  it('falls back to info when ELI5_LOG_LEVEL is set but empty (as in .env.example)', () => {
    process.env.ELI5_LOG_LEVEL = '';
    expect(createLogger().level).toBe('info');
  });

  it('honours a non-empty ELI5_LOG_LEVEL', () => {
    process.env.ELI5_LOG_LEVEL = 'debug';
    expect(createLogger().level).toBe('debug');
  });
});
