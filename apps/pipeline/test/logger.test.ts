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

  it('IN-01: normalizes case and whitespace', () => {
    process.env.ELI5_LOG_LEVEL = ' INFO ';
    expect(createLogger().level).toBe('info');
    process.env.ELI5_LOG_LEVEL = 'Debug';
    expect(createLogger().level).toBe('debug');
    expect(createLogger('WARN').level).toBe('warn');
    expect(createLogger('silent').level).toBe('silent');
  });

  it('IN-01: an unknown level falls back to info instead of crashing', () => {
    for (const v of ['verbose', ' ', 'loud']) {
      process.env.ELI5_LOG_LEVEL = v;
      expect(() => createLogger()).not.toThrow();
      expect(createLogger().level).toBe('info');
    }
  });
});
