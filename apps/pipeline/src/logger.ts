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

const DEFAULT_LEVEL = 'info';

/**
 * IN-01: pino throws on an unknown level at startup, so a typo such as `INFO` or `verbose` would
 * crash the daily run. Trim and lowercase; an empty value (.env.example ships `ELI5_LOG_LEVEL=`)
 * means info; anything still unknown falls back to info and is reported as `invalid`.
 */
export function normalizeLogLevel(raw: string | undefined): { level: string; invalid: string | null } {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === '') return { level: DEFAULT_LEVEL, invalid: null };
  if (v === 'silent' || Object.hasOwn(pino.levels.values, v)) return { level: v, invalid: null };
  return { level: DEFAULT_LEVEL, invalid: v.slice(0, 32) };
}

/** Structured JSON logs to stderr, so stdout stays reserved for the RunSummary line. */
export function createLogger(level: string | undefined = process.env.ELI5_LOG_LEVEL): Logger {
  const norm = normalizeLogLevel(level);
  const logger = pino(
    {
      level: norm.level,
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      base: undefined,
    },
    pino.destination(2),
  );
  if (norm.invalid !== null) logger.warn({ requested: norm.invalid, using: norm.level }, 'unknown ELI5_LOG_LEVEL, using info');
  return logger;
}
