import { describe, expect, it } from 'vitest';
import {
  CONTENT_LIMITS,
  barHeights,
  clampToContentBox,
  jitteredGrid,
  parseValueMagnitude,
  partialPolyline,
} from '../src/paper/layout';

describe('parseValueMagnitude (D-04: numbers only from lint-checked values)', () => {
  it.each([
    ['5x', 5],
    ['2 spoons', 2],
    ['1 liter', 1],
    ['half', 0.5],
    ['a thousand', 1000],
    ['five times', 5],
    ['twenty-one', 21],
    ['3 million', 3_000_000],
    ['1,000 km', 1000],
    ['0.5 seconds', 0.5],
    ['50%', 50],
    ['x10', 10],
    ['a hundred billion', 100_000_000_000],
  ])('%s -> %d', (value, expected) => {
    expect(parseValueMagnitude(value)).toBe(expected);
  });

  it.each(['lots', '', 'many', 'a few', 'big'])('%s -> null', (value) => {
    expect(parseValueMagnitude(value)).toBeNull();
  });

  it('null value -> null', () => {
    expect(parseValueMagnitude(null)).toBeNull();
  });
});

describe('jitteredGrid (D-04 clump fix)', () => {
  const box = { x: 100, y: 300, w: 700, h: 600 };

  it('returns n points inside the box', () => {
    for (const n of [1, 5, 12, 30]) {
      const pts = jitteredGrid('air', box, n);
      expect(pts).toHaveLength(n);
      for (const p of pts) {
        expect(p.x).toBeGreaterThanOrEqual(box.x);
        expect(p.x).toBeLessThanOrEqual(box.x + box.w);
        expect(p.y).toBeGreaterThanOrEqual(box.y);
        expect(p.y).toBeLessThanOrEqual(box.y + box.h);
      }
    }
  });

  it('is deterministic for a seed and differs across seeds', () => {
    expect(jitteredGrid('a', box, 20)).toEqual(jitteredGrid('a', box, 20));
    expect(jitteredGrid('a', box, 20)).not.toEqual(jitteredGrid('b', box, 20));
  });

  it('keeps every pair at least 40% of a grid cell apart (no clumps)', () => {
    for (const seed of ['s1', 's2', 's3', 7, 99]) {
      for (const n of [6, 16, 30]) {
        const pts = jitteredGrid(seed, box, n);
        const cols = Math.ceil(Math.sqrt((n * box.w) / box.h));
        const rows = Math.ceil(n / cols);
        const cell = Math.min(box.w / cols, box.h / rows);
        let min = Infinity;
        for (let i = 0; i < pts.length; i++)
          for (let j = i + 1; j < pts.length; j++) min = Math.min(min, Math.hypot(pts[i]!.x - pts[j]!.x, pts[i]!.y - pts[j]!.y));
        expect(min).toBeGreaterThanOrEqual(cell * 0.4);
      }
    }
  });
});

describe('clampToContentBox (labels inside x 60-900, y 240-1420)', () => {
  const inside = (b: { x: number; y: number; w: number; h: number }) => {
    expect(b.x).toBeGreaterThanOrEqual(CONTENT_LIMITS.x0);
    expect(b.x + b.w).toBeLessThanOrEqual(CONTENT_LIMITS.x1);
    expect(b.y).toBeGreaterThanOrEqual(CONTENT_LIMITS.y0);
    expect(b.y + b.h).toBeLessThanOrEqual(CONTENT_LIMITS.y1);
  };

  it('moves an off-box label fully inside', () => {
    const b = clampToContentBox({ x: 1000, y: 100, w: 200, h: 80 });
    inside(b);
    expect(b).toEqual({ x: 700, y: 240, w: 200, h: 80 });
  });

  it('keeps an inside box unchanged', () => {
    expect(clampToContentBox({ x: 300, y: 500, w: 200, h: 80 })).toEqual({ x: 300, y: 500, w: 200, h: 80 });
  });

  it('shrinks a box larger than the content box', () => {
    inside(clampToContentBox({ x: -50, y: 0, w: 2000, h: 3000 }));
  });
});

describe('barHeights (comparison bars from values)', () => {
  it('is proportional when every value parses', () => {
    const h = barHeights(['1x', '5x'], 600);
    expect(h.proportional).toBe(true);
    expect(h.heights[1]).toBe(600);
    expect(h.heights[0]).toBeCloseTo(120, 5);
    expect(h.largest).toBe(1);
  });

  it('uses equal heights with no largest side when any value has no magnitude', () => {
    const h = barHeights(['lots', '5x', null], 600);
    expect(h.proportional).toBe(false);
    expect(new Set(h.heights).size).toBe(1);
    expect(h.largest).toBeNull();
  });

  it('keeps a tiny side visible', () => {
    const h = barHeights(['1', 'a thousand'], 600, 30);
    expect(h.heights[0]).toBe(30);
    expect(h.heights[1]).toBe(600);
    expect(h.largest).toBe(1);
  });
});

describe('partialPolyline', () => {
  const pts: Array<[number, number]> = [
    [0, 0],
    [100, 0],
    [100, 100],
  ];
  it('returns the start at k 0 and the full path at k 1', () => {
    expect(partialPolyline(pts, 0)).toEqual([[0, 0]]);
    expect(partialPolyline(pts, 1)).toEqual(pts);
  });
  it('cuts mid-way along the total length', () => {
    expect(partialPolyline(pts, 0.75)).toEqual([
      [0, 0],
      [100, 0],
      [100, 50],
    ]);
  });
});
