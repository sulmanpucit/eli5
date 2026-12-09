import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { QaConfigSchema } from '@eli5/core';
import { loadStyleCatalog } from '../src/adapters/llm/prompts.js';
import { repoRoot } from './helpers/deps.js';

const execFileAsync = promisify(execFile);
const black = QaConfigSchema.parse({}).black;

/** blackdetect intervals on a 1 s lavfi colour source (the QA gate's thresholds). */
async function blackIntervals(hex: string): Promise<number> {
  const c = `0x${hex.slice(1)}`;
  const { stderr } = await execFileAsync('ffmpeg', [
    '-hide_banner', '-f', 'lavfi', '-i', `color=c=${c}:s=108x192:r=30:d=1`,
    '-vf', `format=yuv420p,blackdetect=d=${black.minSec}:pic_th=${black.picTh}:pix_th=${black.pixTh}`,
    '-f', 'null', '-',
  ]);
  return (stderr.match(/black_start/g) ?? []).length;
}

describe('palette luma floor vs QA blackdetect (Pitfall 1, T-03-22)', () => {
  const catalog = loadStyleCatalog(path.join(repoRoot, 'config/style.yaml'));

  it('the detector does flag a near-black colour (sanity)', async () => {
    expect(await blackIntervals('#050505')).toBeGreaterThan(0);
  }, 30_000);

  for (const p of catalog.palettes) {
    it(`${p.id}: bg and sky are never black`, async () => {
      expect(await blackIntervals(p.bg)).toBe(0);
      expect(await blackIntervals(p.sky)).toBe(0);
    }, 30_000);
  }
});
