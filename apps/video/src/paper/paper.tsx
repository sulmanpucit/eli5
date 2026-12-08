import React from 'react';
import { FONT_FAMILY } from '../fonts';
import { SH_DX, SH_DY, paperShadow, usePalette } from './PaletteContext';

/**
 * "Paper Light" cut-paper primitives, ported from spike B (hybrid/paper.tsx). 6 px ink outline, hard
 * offset paper shadow (+10, +14 at 18% ink), round caps and joins. No filters, no blur (D-03).
 * Ink and paper colours come from the palette context instead of module constants.
 */

/** Key-content box (D-03/D-04): every label, pointer and sticker stays inside it. */
export const CONTENT_BOX = Object.freeze({ x0: 60, x1: 900, y0: 240, y1: 1420 });

/** Clamp a box centred on (cx, cy) with size w x h into the key-content box. */
export function clampCenter(cx: number, cy: number, w: number, h: number): { x: number; y: number } {
  const B = CONTENT_BOX;
  const hw = Math.min(w, B.x1 - B.x0) / 2;
  const hh = Math.min(h, B.y1 - B.y0) / 2;
  return { x: Math.min(B.x1 - hw, Math.max(B.x0 + hw, cx)), y: Math.min(B.y1 - hh, Math.max(B.y0 + hh, cy)) };
}

/** Draws `shape` twice: an offset flat shadow copy, then the real shape with ink outline. */
export const Paper: React.FC<{ shape: (fill: string, stroke: string, sw: number) => React.ReactNode; fill: string; sw?: number; shadow?: boolean }> = ({
  shape,
  fill,
  sw = 6,
  shadow = true,
}) => {
  const { ink } = usePalette();
  return (
    <>
      {shadow && <g transform={`translate(${SH_DX},${SH_DY})`}>{shape(paperShadow(ink), 'none', 0)}</g>}
      {shape(fill, ink, sw)}
    </>
  );
};

export const PCircle: React.FC<{ cx: number; cy: number; r: number; fill: string; sw?: number; shadow?: boolean; opacity?: number }> = ({
  cx,
  cy,
  r,
  fill,
  sw = 6,
  shadow = true,
  opacity = 1,
}) =>
  r <= 0.5 ? null : (
    <g opacity={opacity}>
      <Paper fill={fill} sw={sw} shadow={shadow} shape={(f, s, w) => <circle cx={cx} cy={cy} r={r} fill={f} stroke={s} strokeWidth={w} />} />
    </g>
  );

/** Path data through points (one path, so joints have no seams: D-04 beam fix). */
export function polylinePath(pts: ReadonlyArray<readonly [number, number]>): string {
  return pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

/**
 * A beam or line as a cut-paper strip: one path with round joins and caps, drawn as shadow, ink edge,
 * then colour core. Multi-point beams stay one path, so there are no per-segment seams (D-04).
 */
export const Strip: React.FC<{ d: string; w: number; color: string; shadow?: boolean; opacity?: number }> = ({ d, w, color, shadow = true, opacity = 1 }) => {
  const { ink } = usePalette();
  const common = { d, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  return (
    <g opacity={opacity}>
      {shadow && <path {...common} transform={`translate(${SH_DX},${SH_DY})`} stroke={paperShadow(ink)} strokeWidth={w + 12} />}
      <path {...common} stroke={ink} strokeWidth={w + 12} />
      <path {...common} stroke={color} strokeWidth={w} />
    </g>
  );
};

/** Arrow (shaft + head) from a toward b, drawn up to fraction `k`. */
export const PArrow: React.FC<{ x1: number; y1: number; x2: number; y2: number; color: string; k?: number; w?: number }> = ({
  x1,
  y1,
  x2,
  y2,
  color,
  k = 1,
  w = 14,
}) => {
  const { ink } = usePalette();
  if (k <= 0.01) return null;
  const ex = x1 + (x2 - x1) * k;
  const ey = y1 + (y2 - y1) * k;
  const a = Math.atan2(ey - y1, ex - x1);
  const hl = w * 2.4;
  const p = (ang: number) => `${ex + Math.cos(ang) * hl * -1},${ey + Math.sin(ang) * hl * -1}`;
  const head = `M${p(a - 0.5)} L${ex},${ey} L${p(a + 0.5)} Z`;
  const bx = ex - Math.cos(a) * hl * 0.7;
  const by = ey - Math.sin(a) * hl * 0.7;
  return (
    <g>
      {Math.hypot(bx - x1, by - y1) > 1 && <Strip d={polylinePath([[x1, y1], [bx, by]])} w={w} color={color} />}
      <path d={head} transform={`translate(${SH_DX},${SH_DY})`} fill={paperShadow(ink)} />
      <path d={head} fill={color} stroke={ink} strokeWidth={6} strokeLinejoin="round" />
    </g>
  );
};

/** Rough rendered width (px) of a bold Inter pill, used to keep it inside the content box. */
export function pillWidth(text: string, size: number): number {
  return text.length * size * 0.6 + 68;
}

/**
 * HTML label pill (crisp text), centred on (x, y) and clamped into the content box, popped by k.
 * Solid offset shadow only. `text` is always a React text node (LLM text, T-03-15).
 */
export const Pill: React.FC<{ x: number; y: number; text: string; k: number; color?: string; bg?: string; size?: number; rot?: number }> = ({
  x,
  y,
  text,
  k,
  color,
  bg,
  size = 46,
  rot = 0,
}) => {
  const pal = usePalette();
  if (k <= 0.001) return null;
  const c = clampCenter(x, y, pillWidth(text, size), size * 1.15 + 32);
  return (
    <div
      style={{
        position: 'absolute',
        left: c.x,
        top: c.y,
        transform: `translate(-50%, -50%) rotate(${rot}deg) scale(${k})`,
        background: bg ?? pal.paper,
        border: `6px solid ${pal.ink}`,
        borderRadius: 999,
        padding: '10px 28px',
        fontFamily: FONT_FAMILY,
        fontWeight: 900,
        fontSize: size,
        color: color ?? pal.ink,
        whiteSpace: 'nowrap',
        maxWidth: CONTENT_BOX.x1 - CONTENT_BOX.x0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        boxShadow: `${SH_DX}px ${SH_DY}px 0 ${paperShadow(pal.ink)}`,
      }}
    >
      {text}
    </div>
  );
};

/** Sine-wave polyline path from x0 to x1. */
export function wavePath(x0: number, x1: number, y: number, lambda: number, amp: number, phase: number): string {
  const n = Math.max(2, Math.round((x1 - x0) / 8));
  let d = '';
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    const yy = y + Math.sin(((x - x0) / lambda) * Math.PI * 2 - phase) * amp;
    d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${yy.toFixed(1)} `;
  }
  return d;
}
