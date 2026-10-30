import { statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TtsConfigSchema } from '@eli5/core';
import { createEdgeTtsProvider } from '../src/adapters/tts/edge.js';

// Live call to the (unofficial) Edge TTS endpoint. Opt-in only: EDGE_LIVE=1 pnpm vitest run test/edge-live.test.ts
describe.skipIf(!process.env.EDGE_LIVE)('edge TTS live (EDGE_LIVE=1)', () => {
  it(
    '5: synthesizes real narration with increasing word timings',
    async () => {
      const out = await mkdtemp(path.join(os.tmpdir(), 'eli5-edge-live-'));
      try {
        const cfg = TtsConfigSchema.parse({ provider: 'edge' });
        if (cfg.provider !== 'edge') throw new Error('unreachable');
        const res = await createEdgeTtsProvider(cfg).synthesize({
          text: 'Why is the sky blue? Because sunlight scatters.',
          outDir: out,
        });
        expect(res.captions.length).toBeGreaterThanOrEqual(6);
        for (let i = 1; i < res.captions.length; i++) {
          expect(res.captions[i]!.startMs).toBeGreaterThan(res.captions[i - 1]!.startMs);
        }
        expect(statSync(path.join(out, res.audioFile)).size).toBeGreaterThan(0);
      } finally {
        await rm(out, { recursive: true, force: true });
      }
    },
    60_000,
  );
});
