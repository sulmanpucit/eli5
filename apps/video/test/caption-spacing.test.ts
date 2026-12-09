import { describe, expect, it } from 'vitest';
import { FONT_PX, POP_RESERVE_PX, POP_SCALE, POP_SPILL_PX, STROKE_PX, popScale } from '../src/captions/CaptionPage';
import { strokeWordSpacing } from '../src/fonts';

// Post-merge fix (03): the centered caption stroke ate the spaces next to the active word
// ("throughall"), and the pop scale ran into its neighbours ("don'tbounce").
describe('caption word spacing with a thick stroke', () => {
  it('adds back about one stroke width of word spacing', () => {
    for (const s of [STROKE_PX, 16, Math.round(150 / 6)]) {
      expect(strokeWordSpacing(s)).toBeGreaterThanOrEqual(Math.floor(s * 0.8));
      expect(strokeWordSpacing(s)).toBeLessThanOrEqual(s);
    }
  });

  it('pop never spills more than POP_SPILL_PX per side', () => {
    for (const w of ['a', 'is', 'all', 'bounce', 'through', 'electromagnetic', 'supercalifragilistic']) {
      const k = popScale(w);
      expect(k).toBeGreaterThan(1);
      expect(k).toBeLessThanOrEqual(POP_SCALE);
      const spill = ((k - 1) / 2) * w.length * 0.7 * FONT_PX;
      expect(spill).toBeLessThanOrEqual(POP_SPILL_PX + 1e-9);
    }
  });

  it('the spill leaves a visible gap: 2 x reserve + the ~18 px stroke-adjusted gap, minus the spill, is >= 12 px', () => {
    expect(2 * POP_RESERVE_PX + 18 - POP_SPILL_PX).toBeGreaterThanOrEqual(12);
  });

  it('short words still get the full pop', () => {
    expect(popScale('all')).toBe(POP_SCALE);
    expect(popScale('bounce')).toBeGreaterThan(1.1);
  });
});
