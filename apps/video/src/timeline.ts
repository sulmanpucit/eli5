import { Easing, interpolate } from 'remotion';

/**
 * Animation helpers ported from the Phase 3 spike (proto3d/timeline.ts). Only the pure easing helpers
 * come across: every cue time now comes from the beat (props), never from a hard-coded table, and every
 * colour comes from the palette in props. Everything is a pure function of time (deterministic).
 */
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

/** 0 -> 1 between t0 and t0 + dur with a smooth in-out ease. */
export const ramp = (t: number, t0: number, dur = 0.5) =>
  interpolate(t, [t0, t0 + dur], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });

/** Toy-like pop: 0 -> overshoot -> 1. */
export const pop = (t: number, t0: number, dur = 0.45) =>
  interpolate(t, [t0, t0 + dur], [0, 1], { ...clamp, easing: Easing.out(Easing.back(2.2)) });

/** Visible window: pops in at t0, shrinks out at t1. */
export const life = (t: number, t0: number, t1: number, inDur = 0.45, outDur = 0.3) =>
  Math.min(pop(t, t0, inDur), 1 - ramp(t, t1, outDur));

export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

export type Vec3 = [number, number, number];
export const lerp3 = (a: Vec3, b: Vec3, k: number): Vec3 => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];

/** Hex colour lerp (#rrggbb). */
export function mixHex(a: string, b: string, k: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (p: number, s: number) => (p >> s) & 255;
  const m = (s: number) => Math.round(lerp(ch(pa, s), ch(pb, s), Math.min(1, Math.max(0, k))));
  return `#${((m(16) << 16) | (m(8) << 8) | m(0)).toString(16).padStart(6, '0')}`;
}
