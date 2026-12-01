import pino from 'pino';

export type Logger = pino.Logger;

/** T-01-02: redaction set up once here so every adapter inherits it. */
export const REDACT_PATHS = [
  '*.access_token',
  '*.refresh_token',
  '*.id_token',
  '*.apiKey',
  '*.authorization',
  '*.headers.authorization',
  'tokens',
  'apiKey',
  'authorization',
];

/** Structured JSON logs to stderr, so stdout stays reserved for the RunSummary line.
 *  `||` (not `??`): .env.example ships `ELI5_LOG_LEVEL=` empty, and pino rejects an empty level. */
export function createLogger(level: string = process.env.ELI5_LOG_LEVEL || 'info'): Logger {
  return pino(
    {
      level,
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      base: undefined,
    },
    pino.destination(2),
  );
}
