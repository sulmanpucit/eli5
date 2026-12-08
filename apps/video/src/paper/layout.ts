import { random } from 'remotion';

/**
 * Pure layout helpers for the 2D cut-paper templates (no React). Every template uses them so labels
 * stay inside the key-content box, particle fields never clump and every on-screen amount comes from a
 * diagram item value (D-03, D-04).
 */

/** Key-content box (D-03/D-04): x 60-900 (the action rail starts at 900), y 240-1420. */
export const CONTENT_LIMITS = Object.freeze({ x0: 60, x1: 900, y0: 240, y1: 1420 });

/** An axis-aligned box by its top-left corner. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Pt {
  x: number;
  y: number;
}

/** Moves (and if needed shrinks) a box so it lies fully inside x 60-900, y 240-1420. */
export function clampToContentBox(box: Rect): Rect {
  const B = CONTENT_LIMITS;
  const w = Math.min(box.w, B.x1 - B.x0);
  const h = Math.min(box.h, B.y1 - B.y0);
  return {
    x: Math.min(B.x1 - w, Math.max(B.x0, box.x)),
    y: Math.min(B.y1 - h, Math.max(B.y0, box.y)),
    w,
    h,
  };
}

/** Jitter amplitude as a fraction of the cell: two neighbours stay at least 1 - 2 * 0.3 = 40% apart. */
const JITTER = 0.3;

/**
 * D-04 clump fix: n points on a grid over the box, each jittered inside its own cell with remotion's
 * seeded `random`, so the field looks organic but no two points are closer than 40% of a cell.
 * Deterministic for a seed. The last (partial) row is centred.
 */
export function jitteredGrid(seed: string | number, box: Rect, n: number): Pt[] {
  if (n <= 0) return [];
  const cols = Math.max(1, Math.ceil(Math.sqrt((n * box.w) / Math.max(1, box.h))));
  const rows = Math.ceil(n / cols);
  const cw = box.w / cols;
  const ch = box.h / rows;
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / cols);
    const col = i % cols;
    const inRow = row === rows - 1 ? n - row * cols : cols;
    const shift = ((cols - inRow) * cw) / 2;
    const jx = (random(`${seed}-grid-${i}-x`) * 2 - 1) * JITTER * cw;
    const jy = (random(`${seed}-grid-${i}-y`) * 2 - 1) * JITTER * ch;
    out.push({ x: box.x + shift + (col + 0.5) * cw + jx, y: box.y + (row + 0.5) * ch + jy });
  }
  return out;
}

const UNITS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const SCALES: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
const SPECIAL: Record<string, number> = { half: 0.5, quarter: 0.25, twice: 2, double: 2, triple: 3, dozen: 12 };

/**
 * The amount a diagram value says, e.g. "5x" -> 5, "2 spoons" -> 2, "half" -> 0.5, "a thousand" ->
 * 1000. Null when the value carries no number ("lots"). D-04: comparison bar heights use only this,
 * so their proportions always match what the narration says (the value was lint-checked against it).
 */
export function parseValueMagnitude(value: string | null | undefined): number | null {
  if (!value) return null;
  const s = value.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, '$1');
  const digits = /(\d+(?:\.\d+)?)/.exec(s);
  if (digits) {
    let n = Number(digits[1]);
    const rest = s.slice(digits.index + digits[0].length).split(/[\s-]+/).filter(Boolean);
    const scale = rest[0] ? SCALES[rest[0]] ?? (rest[0] === 'hundred' ? 100 : undefined) : undefined;
    if (scale) n *= scale;
    return Number.isFinite(n) ? n : null;
  }

  const tokens = s.split(/[\s-]+/).filter(Boolean);
  let total = 0;
  let cur = 0;
  let found = false;
  let pendingA = false;
  for (const tok of tokens) {
    if (tok === 'a' || tok === 'an') {
      if (found) break;
      pendingA = true;
      continue;
    }
    if (tok in UNITS) {
      cur += UNITS[tok]!;
      found = true;
    } else if (tok === 'hundred') {
      cur = (cur || (pendingA ? 1 : 0)) * 100;
      found = cur > 0;
    } else if (tok in SCALES) {
      const base = cur || (pendingA ? 1 : 0);
      if (base === 0 && !found) break;
      total += base * SCALES[tok]!;
      cur = 0;
      found = true;
    } else if (tok in SPECIAL && !found) {
      return SPECIAL[tok]!;
    } else if (tok === 'and' && found) {
      continue;
    } else {
      if (found) break;
      pendingA = false;
    }
    pendingA = false;
  }
  return found ? total + cur : null;
}

/**
 * Comparison bar heights. Proportional to the parsed magnitudes when every side has one (the tallest is
 * `maxH`, none below `minH` so a tiny side stays visible); otherwise equal heights (the value labels
 * then carry the comparison) and no "largest" side. Never a constant ratio (D-04).
 */
export function barHeights(
  values: ReadonlyArray<string | null>,
  maxH: number,
  minH = 24,
): { heights: number[]; proportional: boolean; largest: number | null } {
  const mags = values.map(parseValueMagnitude);
  const max = Math.max(0, ...mags.map((m) => m ?? 0));
  if (mags.length > 0 && mags.every((m) => m !== null && m >= 0) && max > 0) {
    const heights = mags.map((m) => Math.max(minH, (maxH * m!) / max));
    return { heights, proportional: true, largest: mags.indexOf(max) };
  }
  return { heights: values.map(() => maxH * 0.7), proportional: false, largest: null };
}

/** The first fraction k (0-1) of a polyline by length; used to grow one-path arrows (no seams). */
export function partialPolyline(pts: ReadonlyArray<readonly [number, number]>, k: number): Array<[number, number]> {
  if (pts.length === 0) return [];
  const segs = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i]![0], p[1] - pts[i]![1]));
  const total = segs.reduce((a, b) => a + b, 0);
  const out: Array<[number, number]> = [[pts[0]![0], pts[0]![1]]];
  let left = Math.min(1, Math.max(0, k)) * total;
  for (let i = 0; i < segs.length; i++) {
    if (left <= 0) break;
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const len = segs[i]!;
    if (left >= len) {
      out.push([b[0], b[1]]);
      left -= len;
    } else {
      const f = left / len;
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
      left = 0;
    }
  }
  return out;
}
