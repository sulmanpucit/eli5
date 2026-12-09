import { describe, expect, it } from 'vitest';
import { DEFAULT_STYLE, MIN_BG_LUMA, StyleCatalogSchema, bt709Luma, contrastRatio, relativeLuminance } from '../src/index.js';

describe('contrast maths (D-16, Pattern 5b)', () => {
  it('black on white is 21:1 and luminance spans 0..1', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 2);
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 2);
    expect(relativeLuminance('#FFFFFF')).toBe(1);
    expect(relativeLuminance('#000000')).toBe(0);
    expect(contrastRatio('#777777', '#777777')).toBe(1);
  });

  it('matches a known WCAG value (#767676 on white is about 4.54)', () => {
    expect(contrastRatio('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2);
  });

  it('bt709Luma flags the dark night palette but not light ones', () => {
    expect(bt709Luma('#0B1026')).toBeLessThan(MIN_BG_LUMA);
    expect(bt709Luma('#FFFFFF')).toBeCloseTo(1, 5);
    expect(bt709Luma(DEFAULT_STYLE.palette.bg)).toBeGreaterThan(MIN_BG_LUMA);
  });

  it('rejects malformed colours', () => {
    expect(() => contrastRatio('red', '#FFFFFF')).toThrow(/#rrggbb/);
  });
});

const good = { ...DEFAULT_STYLE.palette, id: 'good' };
const catalog = (palettes: unknown[], captionStyles = ['color', 'pill', 'underline', 'pop']) => ({
  palettes,
  captionStyles,
  captionPositions: ['top', 'middle'],
  settings: [{ id: 'meadow', tags: ['plants'], decor: ['tree', 'cloud'] }],
  props: [{ id: 'partyHat', tags: [] }],
  cameraStyles: ['orbit'],
});

function issues(palettes: unknown[], captionStyles?: string[]): Array<{ path: string; message: string }> {
  const r = StyleCatalogSchema.safeParse(catalog(palettes, captionStyles));
  return r.success ? [] : r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
}

describe('StyleCatalogSchema contrast rule and luma floor (D-16, Pitfall 1)', () => {
  it('accepts the default palette under every caption style', () => {
    expect(issues([good])).toEqual([]);
  });

  it('rejects captionText vs captionStroke below 4.5', () => {
    const got = issues([good, { ...good, id: 'weak', captionText: '#3A4A60' }]);
    expect(got.map((i) => i.path)).toContain('palettes.1.captionText');
    expect(got.find((i) => i.path === 'palettes.1.captionText')!.message).toMatch(/weak/);
  });

  it('rejects captionHi vs its backing below 3.0', () => {
    expect(issues([{ ...good, captionHi: '#2A3448' }]).map((i) => i.path)).toContain('palettes.0.captionHi');
  });

  it('checks pillBg only when the pill style is pooled', () => {
    const pale = { ...good, pillBg: '#F0F0F0' };
    const withPill = issues([pale]);
    expect(withPill.map((i) => i.path)).toContain('palettes.0.captionText');
    expect(withPill.map((i) => i.path)).toContain('palettes.0.pillBg');
    expect(withPill.some((i) => /pill/.test(i.message))).toBe(true);
    expect(issues([pale], ['color', 'underline', 'pop'])).toEqual([]);
  });

  it('rejects a backing that does not stand out from the sky or bg (Pitfall 8)', () => {
    const got = issues([{ ...good, captionStroke: '#8FB5C8', captionText: '#000000', captionHi: '#000000' }]);
    expect(got.map((i) => i.path)).toContain('palettes.0.captionStroke');
    expect(got.some((i) => /sky/.test(i.message))).toBe(true);
  });

  it('rejects ink vs paper below 4.5', () => {
    expect(issues([{ ...good, ink: '#C8C0B0' }]).map((i) => i.path)).toContain('palettes.0.ink');
  });

  it('rejects a bg or sky below the luma floor', () => {
    const got = issues([{ ...good, bg: '#0B1026', sky: '#101830' }]).map((i) => i.path);
    expect(got).toContain('palettes.0.bg');
    expect(got).toContain('palettes.0.sky');
  });

  it('rejects unknown decor or prop ids and duplicate palette ids', () => {
    const r = StyleCatalogSchema.safeParse({ ...catalog([good, good]), settings: [{ id: 's', tags: [], decor: ['volcano'] }], props: [{ id: 'cape', tags: [] }] });
    expect(r.success).toBe(false);
    const paths = r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
    expect(paths).toContain('settings.0.decor.0');
    expect(paths).toContain('props.0.id');
  });

  it('reports duplicate palette ids', () => {
    expect(issues([good, good]).map((i) => i.path)).toContain('palettes.1.id');
  });
});
