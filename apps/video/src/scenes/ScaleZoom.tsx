import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import type { SceneProps } from '@eli5/core';
import { Icon } from '../paper/Icon';
import { clampToContentBox, jitteredGrid } from '../paper/layout';
import { usePalette } from '../paper/PaletteContext';
import { PCircle, Pill } from '../paper/paper';
import { pop, ramp } from '../timeline';
import { Flip, PaperBackdrop, diagramFrame, emphasisS, freeRange, itemCueS } from './LabeledDiagram';
import { MiniPip } from './MiniPip';

/** Each level is this fraction of its parent's radius. */
const CHILD = 0.3;
/** Where a child sits inside its parent (fraction of the parent radius), alternating direction. */
const OFFSET = 0.42;

/** World centres and radii of n nested levels (level 0 at the origin with radius 1). Pure. */
export function levelGeometry(n: number): Array<{ x: number; y: number; r: number }> {
  const out = [{ x: 0, y: 0, r: 1 }];
  for (let i = 1; i < n; i++) {
    const par = out[i - 1]!;
    const a = i % 2 === 1 ? -0.6 : 2.4;
    out.push({ x: par.x + Math.cos(a) * par.r * OFFSET, y: par.y + Math.sin(a) * par.r * OFFSET, r: par.r * CHILD });
  }
  return out;
}

/**
 * 2D camera at continuous zoom z (0 = level 0 fills the frame, 1 = level 1 does, ...): the focus point
 * moves between level centres while the scale grows by 1/CHILD per level (constant feel per level).
 */
export function zoomCamera(levels: Array<{ x: number; y: number; r: number }>, z: number): { fx: number; fy: number; scale: number } {
  const i = Math.min(levels.length - 1, Math.max(0, Math.floor(z)));
  const j = Math.min(levels.length - 1, i + 1);
  const f = Math.min(1, Math.max(0, z - i));
  const a = levels[i]!;
  const b = levels[j]!;
  return { fx: a.x + (b.x - a.x) * f, fy: a.y + (b.y - a.y) * f, scale: Math.pow(1 / CHILD, z) };
}

/**
 * VID-02: the scale_zoom template. 2-4 nested levels, big to small, as cut-paper discs. The 2D camera
 * starts on the outer level and zooms into the next level at each spoken cue (`itemCuesMs`); every
 * level has its label (and value) pill and its icon (item cast, or the diagram subject for level 0).
 * Labels are clamped into the key-content box. Pure function of the frame.
 */
export const ScaleZoom: React.FC<SceneProps> = ({ beat, style, icons }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const { palette: p, seed } = style;
  const items = (beat.diagram?.items ?? []).slice(0, 4);
  const n = Math.max(1, items.length);
  const { area, pip } = diagramFrame(seed);
  const levels = levelGeometry(n);
  const cues = items.map((_, i) => itemCueS(beat, i));
  const emph = emphasisS(beat);

  // Zoom into level i over the 0.8 s before its cue, plus a slow idle drift (never a frozen frame).
  let z = 0;
  for (let i = 1; i < n; i++) z += ramp(t, (cues[i] ?? 0) - 0.8, 0.8);
  const cur = Math.min(n - 1, Math.round(z));
  const breathe = 1 + 0.015 * Math.sin(t * 1.4);
  const cam = zoomCamera(levels, z);

  // Screen frame for the current level: in the area, on the side away from the mini-Pip.
  const r0 = Math.min(330, (area.y1 - area.y0) * 0.36);
  const range = freeRange(area.y0, area.y0 + 1, pip);
  const cx = seed.pipSide === 'left' ? Math.min(range.x1 - r0 - 10, 560) : Math.max(range.x0 + r0 + 10, 420);
  const cy = area.y0 + (area.y1 - area.y0) * 0.42;
  const S = r0 * cam.scale * breathe;
  const accents = [p.accent1, p.accent2, p.accent3, p.bgAlt];
  const screen = levels.map((l) => ({ x: cx + (l.x - cam.fx) * S, y: cy + (l.y - cam.fy) * S, r: l.r * S }));
  // Specks inside the current level (jittered grid: no clumps), drifting slightly.
  const specks = jitteredGrid(`${beat.id}-specks`, { x: -0.7, y: -0.7, w: 1.4, h: 1.4 }, 9);

  return (
    <AbsoluteFill>
      <PaperBackdrop t={t} seed={beat.id} />
      <Flip t={t}>
        <svg width={1080} height={1920} viewBox="0 0 1080 1920" style={{ position: 'absolute', inset: 0 }}>
          {screen.map((s, i) => {
            if (s.r > 2600 || s.r < 3) return null;
            const k = i === 0 ? pop(t, Math.min(0.1, cues[0] ?? 0), 0.5) : ramp(t, (cues[i] ?? 0) - 1.1, 0.4);
            return <PCircle key={`lvl-${i}`} cx={s.x} cy={s.y} r={s.r * k} fill={accents[i % accents.length]!} opacity={i === 0 ? 1 : Math.min(1, k * 1.5)} />;
          })}
          {screen[cur] &&
            specks.map((sp, i) => {
              const s = screen[cur]!;
              const child = screen[cur + 1];
              const x = s.x + sp.x * s.r + Math.sin(t * 1.2 + i) * 4;
              const y = s.y + sp.y * s.r + Math.cos(t * 1.1 + i) * 4;
              // Keep specks out of the next level's disc and out of the icon at the centre.
              if (child && Math.hypot(x - child.x, y - child.y) < child.r + 16) return null;
              if (Math.hypot(x - s.x, y - s.y) < s.r * 0.35) return null;
              if (Math.hypot(x - s.x, y - s.y) > s.r - 18) return null;
              return <circle key={`sp-${i}`} cx={x} cy={y} r={7} fill={p.paper} opacity={0.6} />;
            })}
        </svg>
        {items.map((it, i) => {
          const s = screen[i]!;
          const castId = it.cast ?? (i === 0 ? beat.diagram?.subject ?? null : null);
          const icon = castId ? icons[castId] : undefined;
          // Icon shown while its level is a readable size on screen.
          const iconSize = Math.min(180, s.r * 0.7);
          const iconK = i === 0 ? pop(t, 0.2, 0.5) : pop(t, cues[i]! - 0.2, 0.45);
          // Outer levels the camera has zoomed past drop their icon (it would float outside the frame of focus).
          const showIcon = icon && iconSize > 36 && s.r < 1400 && i >= Math.floor(z);
          const isCur = i === cur;
          const labelK = isCur ? pop(t, cues[i]!, 0.45) : 0;
          const lbl = clampToContentBox({ x: s.x - 200, y: s.y - Math.min(s.r, r0) - 70, w: 400, h: 90 });
          return (
            <React.Fragment key={`lv-${i}`}>
              {showIcon && icon ? (
                <div style={{ position: 'absolute', left: s.x, top: s.y, transform: `translate(-50%, -50%) scale(${iconK})` }}>
                  <Icon icon={icon} size={iconSize} />
                </div>
              ) : null}
              <Pill x={lbl.x + lbl.w / 2} y={lbl.y + lbl.h / 2} text={it.label} k={labelK} size={46} rot={i % 2 ? 3 : -3} />
              {it.value && isCur ? (
                <Pill
                  x={lbl.x + lbl.w / 2}
                  y={Math.min(area.y1 - 50, s.y + Math.min(s.r, r0) + 50)}
                  text={it.value}
                  k={pop(t, cues[i]! + 0.3, 0.45) * (emph !== null && t > emph ? 1 + 0.06 * Math.max(0, 1 - (t - emph) / 0.4) : 1)}
                  size={40}
                  bg={accents[(i + 1) % accents.length]}
                  rot={i % 2 ? -2 : 2}
                />
              ) : null}
            </React.Fragment>
          );
        })}
      </Flip>
      <MiniPip beat={beat} box={pip} lookSide={seed.pipSide === 'left' ? 'right' : 'left'} prop={seed.propId} />
    </AbsoluteFill>
  );
};
