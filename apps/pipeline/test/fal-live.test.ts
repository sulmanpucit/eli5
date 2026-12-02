import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FalTtsConfigSchema } from '@eli5/core';
import { createFalTtsProvider } from '../src/adapters/tts/fal.js';
import { silent } from './helpers/deps.js';

/**
 * Opt-in live check (PAID, about $0.003): ELI5_LIVE_FAL=1 FAL_KEY=... pnpm vitest run apps/pipeline/test/fal-live.test.ts
 * Never run by default or in CI.
 */
describe.skipIf(!process.env.ELI5_LIVE_FAL)('fal TTS live (Chris)', () => {
  it(
    'voices one short sentence with 1:1 word timings',
    async () => {
      const apiKey = process.env.FAL_KEY;
      if (!apiKey) throw new Error('FAL_KEY is required for the live fal test');
      const out = await mkdtemp(path.join(os.tmpdir(), 'eli5-fal-live-'));
      try {
        const tts = createFalTtsProvider(FalTtsConfigSchema.parse({ provider: 'fal' }), { apiKey, logger: silent });
        const text = 'Why is the sky blue? Sunlight bounces off tiny bits of air.';
        const res = await tts.synthesize({ text, outDir: out });
        expect(res.voice).toBe('Chris');
        expect(res.captions).toHaveLength(text.split(/\s+/).length);
        expect(existsSync(path.join(out, res.audioFile))).toBe(true);
      } finally {
        await rm(out, { recursive: true, force: true });
      }
    },
    120_000,
  );
});
