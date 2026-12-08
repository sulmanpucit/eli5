import React from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import type { Palette } from '@eli5/core';
import { SH_DX, paperShadow, usePalette } from '../paper/PaletteContext';

/** Frames before and after the boundary frame the wipe is on screen (about 12 frames in all). */
export const WIPE_HALF = 6;
/** Frames on either side of the boundary where the panel fully covers the frame (the hard cut). */
const HOLD = 1;
/** Width of the torn ink edge zone on each side of the panel (px). */
const EDGE = 140;

/** The wipe colour for boundary i (between beat i and beat i + 1): cycles the palette accents. */
export function wipeColor(palette: Palette, i: number): string {
  const c = [palette.accent1, palette.accent2, palette.accent3];
  return c[((i % c.length) + c.length) % c.length]!;
}

/** Torn (zigzag) vertical edge points from top to bottom at x, deterministic per boundary index. */
function tornEdge(x: number, dir: 1 | -1, idx: number): string {
  const pts: string[] = [];
  const steps = 16;
  for (let s = 0; s <= steps; s++) {
    const y = -40 + ((1920 + 80) * s) / steps;
    const jag = ((s + idx) % 2 === 0 ? 1 : 0.35) * 46 * dir;
    pts.push(`${(x + jag).toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(' ');
}

/**
 * Pattern 10: a palette-coloured cut-paper panel with torn ink edges that sweeps left to right across
 * the frame over ~12 frames centred on a beat boundary. Its Sequence starts WIPE_HALF frames before the
 * boundary; it fully covers the frame for the frames around the boundary, where the scene underneath
 * hard-cuts. Never a crossfade (that would mount two WebGL canvases at once). Pure function of the frame.
 */
export const PaperWipe: React.FC<{ color: string; index: number }> = ({ color, index }) => {
  const frame = useCurrentFrame();
  const pal = usePalette();
  const W = 1080 + EDGE * 2;
  // Panel left edge: off-screen left -> covering -> off-screen right.
  const x = interpolate(frame, [0, WIPE_HALF - HOLD, WIPE_HALF + HOLD, WIPE_HALF * 2 + 1], [-W - 40, -EDGE, -EDGE, 1080 + 40], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const left = x;
  const right = x + W;
  const poly = `${tornEdge(left, -1, index)} ${tornEdge(right, 1, index + 1).split(' ').reverse().join(' ')}`;
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <svg width={1080} height={1920} viewBox="0 0 1080 1920" style={{ position: 'absolute', inset: 0 }}>
        <polygon points={poly} transform={`translate(${SH_DX * 2},0)`} fill={paperShadow(pal.ink)} />
        <polygon points={poly} fill={color} stroke={pal.ink} strokeWidth={10} strokeLinejoin="round" />
      </svg>
    </AbsoluteFill>
  );
};
