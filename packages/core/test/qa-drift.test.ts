import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AppConfigSchema, onsetDrift, scaleCaptions, type Caption } from '../src/index.js';

interface Phase2Fixture {
  captions: Caption[];
  /** silencedetect n=-35dB d=0.25 silence_end values of the Phase 2 video.voice.mp4 (EOF row dropped). */
  onsetsMs: number[];
}
const fx = JSON.parse(readFileSync(new URL('./fixtures/phase2-qa.json', import.meta.url), 'utf8')) as Phase2Fixture;
const qa = AppConfigSchema.parse({}).qa;

describe('onsetDrift (VID-06 caption-audio drift)', () => {
  it('passes the Phase 2 live job', () => {
    const d = onsetDrift(fx.onsetsMs, fx.captions);
    expect(d.n).toBeGreaterThanOrEqual(qa.drift.minOnsets);
    expect(d.medianAbsMs).toBeLessThan(qa.drift.maxMedianMs);
    expect(d.p90AbsMs).toBeLessThanOrEqual(qa.drift.maxP90Ms);
    expect(Math.abs(d.trendMs)).toBeLessThanOrEqual(qa.drift.maxTrendMs);
  });

  it('fails the trend rule when the captions miss a 1.06 speed factor', () => {
    // Captions stretched by 1.06 relative to the audio (the speed-up forgotten on the captions).
    const drifted = scaleCaptions(fx.captions, 1 / 1.06);
    const d = onsetDrift(fx.onsetsMs, drifted);
    expect(Math.abs(d.trendMs)).toBeGreaterThan(qa.drift.maxTrendMs);
    expect(d.medianAbsMs).toBeGreaterThan(qa.drift.maxMedianMs);
  });

  it('flags small timing errors (2 %) through the median rule', () => {
    const d = onsetDrift(fx.onsetsMs, scaleCaptions(fx.captions, 1 / 1.02));
    expect(d.medianAbsMs).toBeGreaterThan(qa.drift.maxMedianMs);
  });

  it('falls back to every word start when the captions carry no punctuation', () => {
    const bare = fx.captions.map((c) => ({ ...c, text: c.text.replace(/[.?!,;:]/g, '') }));
    const d = onsetDrift(fx.onsetsMs, bare);
    expect(d.n).toBeGreaterThan(0);
    expect(d.medianAbsMs).toBeLessThan(qa.drift.maxMedianMs);
  });

  it('returns zeros for no onsets', () => {
    expect(onsetDrift([], fx.captions)).toEqual({ n: 0, medianAbsMs: 0, p90AbsMs: 0, trendMs: 0 });
  });
});

describe('QaConfigSchema defaults (D-18)', () => {
  it('has the documented thresholds', () => {
    expect(qa.durationSec).toEqual([62, 88]);
    expect(qa.lufsTarget).toBe(-14);
    expect(qa.black.pixTh).toBe(0.05);
    expect(qa.freeze).toEqual({ noise: 0.001, minSec: 2 });
    expect(qa.deadAir).toEqual({ noiseDb: -40, maxSec: 1.5, maxLeadSec: 0.5 });
    expect(qa.maxQaFailuresPerTopic).toBe(2);
  });
});
