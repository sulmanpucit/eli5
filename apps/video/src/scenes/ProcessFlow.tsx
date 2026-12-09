import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import type { DiagramItem, SceneProps, StyleSeed } from '@eli5/core';
import { FONT_FAMILY } from '../fonts';
import { Icon } from '../paper/Icon';
import { clampToContentBox, partialPolyline, type Rect } from '../paper/layout';
import { SH_DX, SH_DY, paperShadow, usePalette } from '../paper/PaletteContext';
import { Strip, polylinePath } from '../paper/paper';
import { pop, ramp } from '../timeline';
import { Flip, PaperBackdrop, diagramFrame, emphasisS, freeRange, itemCueS } from './LabeledDiagram';
import { MiniPip } from './MiniPip';

const CARD = { w: 330, h: 150, icon: 84 };
const ROW_GAP = 40;

/**
 * Step card boxes (top-left) for n steps. Layout A is a vertical zigzag: each row alternates between
 * the left and right end of the range it may use (the key-content box minus the mini-Pip box). Layout
 * B is a snake: two cards per row, left to right, then down, then right to left. Every box is clamped
 * into the key-content box.
 */
export function stepBoxes(
  n: number,
  layout: StyleSeed['diagramLayout'],
  area: { y0: number; y1: number },
  pip: { left: number; top: number; w: number; h: number },
): Rect[] {
  if (n <= 0) return [];
  if (layout === 'B') {
    const rows = Math.ceil(n / 2);
    // Prefer the space above the mini-Pip; use the whole area when the rows do not fit there.
    const above = pip.top - 20 - area.y0;
    const h = Math.min(CARD.h, (Math.max(above, area.y1 - area.y0) - ROW_GAP * (rows - 1)) / rows);
    const useAbove = rows * h + (rows - 1) * ROW_GAP <= above;
    const span = useAbove ? above : area.y1 - area.y0;
    const gap = rows > 1 ? Math.min(150, (span - rows * h) / (rows - 1)) : 0;
    const top0 = area.y0 + (span - (rows * h + (rows - 1) * gap)) / 2;
    const out: Rect[] = [];
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / 2);
      const y = top0 + row * (h + gap);
      const r = freeRange(y, y + h, pip);
      const w = Math.min(CARD.w, (r.x1 - r.x0 - 40) / 2);
      const leftFirst = row % 2 === 0;
      const col = i % 2 === 0 ? (leftFirst ? 0 : 1) : leftFirst ? 1 : 0;
      const x = col === 0 ? r.x0 + 10 : r.x1 - 10 - w;
      out.push(clampToContentBox({ x, y, w, h }));
    }
    return out;
  }
  const span = area.y1 - area.y0;
  const h = Math.min(CARD.h, (span - ROW_GAP * (n - 1)) / n);
  const gap = n > 1 ? (span - n * h) / (n - 1) : 0;
  return Array.from({ length: n }, (_, i) => {
    const y = area.y0 + i * (h + gap);
    const r = freeRange(y, y + h, pip);
    const w = Math.min(CARD.w, r.x1 - r.x0 - 20);
    const x = i % 2 === 0 ? r.x0 + 10 : r.x1 - 10 - w;
    return clampToContentBox({ x, y, w, h });
  });
}

/** One-path elbow connector from card a to card b (round joins, no seams: D-04 beam fix). */
export function connectorPoints(a: Rect, b: Rect): Array<[number, number]> {
  const ax = a.x + a.w / 2;
  const bx = b.x + b.w / 2;
  if (Math.abs(a.y - b.y) < 4) {
    // Same row: straight across between the facing edges.
    const y = a.y + a.h / 2;
    return bx > ax ? [[a.x + a.w, y], [b.x, y]] : [[a.x, y], [b.x + b.w, y]];
  }
  const y0 = a.y + a.h;
  const y1 = b.y;
  if (Math.abs(ax - bx) < 4) return [[ax, y0], [bx, y1]];
  const mid = (y0 + y1) / 2;
  return [[ax, y0], [ax, mid], [bx, mid], [bx, y1]];
}

/**
 * VID-02: the process_flow template. 3-4 step cards in spoken order, each popping on its cue
 * (`itemCuesMs`), joined by one-path arrows that grow into the next card just before it appears.
 * Connectors are drawn under the cards (D-04 trail fix). Text is React text nodes from the diagram only.
 */
export const ProcessFlow: React.FC<SceneProps> = ({ beat, style, icons }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const { palette: p, seed } = style;
  const steps = (beat.diagram?.items ?? []).slice(0, 5);
  const { area, pip } = diagramFrame(seed);
  const boxes = stepBoxes(steps.length, seed.diagramLayout, area, pip);
  const accents = [p.accent1, p.accent2, p.accent3];
  const cues = steps.map((_, i) => itemCueS(beat, i));
  const emph = emphasisS(beat);
  // The newest step is "active" (lifted, accent border).
  let active = -1;
  for (let i = 0; i < cues.length; i++) if (t >= cues[i]!) active = i;

  return (
    <AbsoluteFill>
      <PaperBackdrop t={t} seed={beat.id} />
      <Flip t={t}>
        <svg width={1080} height={1920} viewBox="0 0 1080 1920" style={{ position: 'absolute', inset: 0 }}>
          {boxes.slice(1).map((b, j) => {
            const a = boxes[j]!;
            const start = Math.max(cues[j]! + 0.2, cues[j + 1]! - 0.45);
            const k = ramp(t, start, Math.max(0.2, cues[j + 1]! - start));
            if (k <= 0.01) return null;
            const pts = partialPolyline(connectorPoints(a, b), k);
            return <Connector key={`c-${j}`} pts={pts} color={accents[j % accents.length]!} head={k > 0.98} />;
          })}
        </svg>
        {steps.map((s, i) => (
          <StepCard
            key={`s-${i}`}
            box={boxes[i]!}
            n={i + 1}
            step={s}
            icon={s.cast ? icons[s.cast] : undefined}
            k={pop(t, cues[i]!, 0.45)}
            active={i === active}
            spark={emph !== null && i === active ? Math.max(0, 1 - Math.abs(t - emph - 0.2) / 0.5) : 0}
            accent={accents[i % accents.length]!}
            t={t}
          />
        ))}
      </Flip>
      <MiniPip beat={beat} box={pip} lookSide={seed.pipSide === 'left' ? 'right' : 'left'} prop={seed.propId} />
    </AbsoluteFill>
  );
};

/** Connector strip plus an arrow head on the last segment once it has fully grown. */
const Connector: React.FC<{ pts: Array<[number, number]>; color: string; head: boolean }> = ({ pts, color, head }) => {
  const { ink } = usePalette();
  if (pts.length < 2) return null;
  const [ex, ey] = pts[pts.length - 1]!;
  const [px, py] = pts[pts.length - 2]!;
  const a = Math.atan2(ey - py, ex - px);
  const hl = 30;
  const tip = (ang: number) => `${ex - Math.cos(ang) * hl},${ey - Math.sin(ang) * hl}`;
  const d = `M${tip(a - 0.55)} L${ex},${ey} L${tip(a + 0.55)} Z`;
  return (
    <g>
      <Strip d={polylinePath(pts)} w={12} color={color} />
      {head && (
        <>
          <path d={d} transform={`translate(${SH_DX},${SH_DY})`} fill={paperShadow(ink)} />
          <path d={d} fill={color} stroke={ink} strokeWidth={6} strokeLinejoin="round" />
        </>
      )}
    </g>
  );
};

const StepCard: React.FC<{
  box: Rect;
  n: number;
  step: DiagramItem;
  icon: SceneProps['icons'][string] | undefined;
  k: number;
  active: boolean;
  spark: number;
  accent: string;
  t: number;
}> = ({ box, n, step, icon, k, active, spark, accent, t }) => {
  const pal = usePalette();
  if (k <= 0.001) return null;
  const lift = active ? Math.sin(t * 2.2) * 5 - 6 : 0;
  const size = step.label.length <= 10 ? 44 : step.label.length <= 18 ? 38 : 32;
  const iconSize = Math.min(CARD.icon, box.h - 50);
  return (
    <div
      style={{
        position: 'absolute',
        left: box.x,
        top: box.y + lift,
        width: box.w,
        height: box.h,
        transform: `rotate(${n % 2 === 0 ? 2 : -2}deg) scale(${k * (1 + 0.06 * spark)})`,
        background: pal.paper,
        border: `6px solid ${active ? accent : pal.ink}`,
        outline: active ? `4px solid ${pal.ink}` : 'none',
        borderRadius: 30,
        boxShadow: `${SH_DX}px ${SH_DY}px 0 ${paperShadow(pal.ink)}`,
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '0 18px 0 52px',
        boxSizing: 'border-box',
        fontFamily: FONT_FAMILY,
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: -22,
          top: -22,
          width: 62,
          height: 62,
          borderRadius: '50%',
          background: accent,
          border: `6px solid ${pal.ink}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontWeight: 900,
          fontSize: 34,
          color: pal.ink,
        }}
      >
        {n}
      </div>
      {icon ? (
        <div style={{ flex: '0 0 auto', marginLeft: -30 }}>
          <Icon icon={icon} size={iconSize * 0.72} />
        </div>
      ) : null}
      <div style={{ flex: '1 1 auto', minWidth: 0, fontWeight: 900, fontSize: size, lineHeight: 1.05, color: pal.ink, overflowWrap: 'anywhere' }}>
        {step.label}
        {step.value ? <div style={{ fontSize: size * 0.72, color: accent, WebkitTextStroke: `2px ${pal.ink}`, marginTop: 4 }}>{step.value}</div> : null}
      </div>
    </div>
  );
};
