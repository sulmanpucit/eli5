import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import type { SceneProps, StyleSeed } from '@eli5/core';
import { Icon } from '../paper/Icon';
import { barHeights, clampToContentBox, parseValueMagnitude, type Rect } from '../paper/layout';
import { usePalette } from '../paper/PaletteContext';
import { Paper, Strip, polylinePath } from '../paper/paper';
import { life, pop, ramp } from '../timeline';
import { Flip, PaperBackdrop, Tag, diagramFrame, emphasisS, freeRange, itemCueS } from './LabeledDiagram';
import { MiniPip } from './MiniPip';

/** Space reserved above the tallest bar (icon + value tag) and below the baseline (label tag). */
const HEAD_ROOM = 190;
const FOOT_ROOM = 120;

export interface BarSlot {
  /** The bar's full-height rect (top-left); the drawn height grows to it. */
  bar: Rect;
  /** Centre x of the bar column and its usable width for tags. */
  cx: number;
  colW: number;
}

/**
 * Bar columns for 2-3 sides on the side of the diagram area away from the mini-Pip, sharing one
 * baseline near the bottom of the area. Heights come from `barHeights` (parsed item values, D-04).
 */
export function barSlots(
  values: ReadonlyArray<string | null>,
  area: { y0: number; y1: number },
  pip: { left: number; top: number; w: number; h: number },
  layout: StyleSeed['diagramLayout'],
): { slots: BarSlot[]; proportional: boolean; largest: number | null; baseline: number } {
  const baseline = area.y1 - FOOT_ROOM;
  const maxH = Math.max(120, baseline - (area.y0 + HEAD_ROOM));
  const range = freeRange(area.y0, area.y1, pip);
  const n = Math.max(1, values.length);
  const colW = (range.x1 - range.x0) / n;
  // Layout A: chunky bars; layout B: slimmer bars with more air between them.
  const barW = Math.min(layout === 'B' ? 110 : 150, colW - 40);
  const { heights, proportional, largest } = barHeights(values, maxH);
  const slots = values.map((_, i) => {
    const cx = range.x0 + colW * (i + 0.5);
    const h = heights[i]!;
    const bar = clampToContentBox({ x: cx - barW / 2, y: baseline - h, w: barW, h });
    return { bar, cx, colW };
  });
  return { slots, proportional, largest, baseline };
}

/**
 * VID-02 / D-04: the comparison template. 2-3 sides as cut-paper bars on one baseline. Bar heights are
 * proportional to the amounts parsed from the item values (`parseValueMagnitude`), which lint already
 * matched to the narration; when a side has no amount, all bars are equal and the value tags carry the
 * comparison. Each side grows on its cue; the larger side sparks on the emphasis cue. The baseline and
 * any connector are drawn under the bars (D-04 trail fix). Text is React text nodes only.
 */
export const Comparison: React.FC<SceneProps> = ({ beat, style, icons }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const { palette: p, seed } = style;
  const sides = (beat.diagram?.items ?? []).slice(0, 3);
  const { area, pip } = diagramFrame(seed);
  const values = sides.map((s) => s.value);
  const { slots, largest, baseline } = barSlots(values, area, pip, seed.diagramLayout);
  const accents = [p.accent1, p.accent2, p.accent3];
  const emph = emphasisS(beat);
  const sparkAt = emph ?? (sides.length > 0 ? itemCueS(beat, sides.length - 1) + 0.6 : 0.6);
  const spark = largest === null ? 0 : life(t, sparkAt - 0.05, sparkAt + 1.4, 0.25, 0.4);
  const x0 = slots.length ? slots[0]!.bar.x - 40 : 0;
  const x1 = slots.length ? slots[slots.length - 1]!.bar.x + slots[slots.length - 1]!.bar.w + 40 : 0;
  const groundK = ramp(t, 0.1, 0.5);

  return (
    <AbsoluteFill>
      <PaperBackdrop t={t} seed={beat.id} />
      <Flip t={t}>
        <svg width={1080} height={1920} viewBox="0 0 1080 1920" style={{ position: 'absolute', inset: 0 }}>
          {/* Under the bars: baseline strip, then the spark burst behind the larger side. */}
          {slots.length > 0 && groundK > 0.01 && <Strip d={polylinePath([[x0, baseline + 6], [x0 + (x1 - x0) * groundK, baseline + 6]])} w={10} color={p.ink} shadow={false} />}
          {largest !== null && spark > 0.01 && slots[largest] && (
            <Burst cx={slots[largest]!.cx} cy={slots[largest]!.bar.y} r={90 + 50 * spark} k={spark} color={p.captionHi} t={t} />
          )}
          {slots.map((s, i) => {
            const g = ramp(t, itemCueS(beat, i) - 0.05, 0.6);
            if (g <= 0.005) return null;
            const h = s.bar.h * g;
            const y = s.bar.y + s.bar.h - h;
            const wob = i === largest ? Math.sin(t * 6) * 4 * spark : 0;
            return (
              <Paper
                key={`bar-${i}`}
                fill={accents[i % accents.length]!}
                shape={(f, st, w) => <rect x={s.bar.x + wob} y={y} width={s.bar.w} height={h} rx={18} fill={f} stroke={st} strokeWidth={w} />}
              />
            );
          })}
        </svg>
        {sides.map((side, i) => {
          const s = slots[i]!;
          const cue = itemCueS(beat, i);
          const g = ramp(t, cue - 0.05, 0.6);
          const topY = s.bar.y + s.bar.h - s.bar.h * g;
          const icon = side.cast ? icons[side.cast] : undefined;
          const tagW = Math.max(150, s.colW - 16);
          return (
            <React.Fragment key={`side-${i}`}>
              <Tag x={s.cx} y={baseline + 62} text={side.label} k={pop(t, cue, 0.45)} maxW={tagW} size={34} rot={i % 2 ? 2 : -2} />
              {side.value ? (
                <Tag x={s.cx} y={topY - 46} text={side.value} k={pop(t, cue + 0.45, 0.45)} maxW={tagW} size={36} bg={p.paper} rot={i % 2 ? -3 : 3} />
              ) : null}
              {icon && g > 0.05 ? (
                <div style={{ position: 'absolute', left: s.cx, top: topY - 140, transform: `translate(-50%, -50%) scale(${pop(t, cue + 0.3, 0.45)})` }}>
                  <Icon icon={icon} size={70} />
                </div>
              ) : null}
            </React.Fragment>
          );
        })}
      </Flip>
      <MiniPip beat={beat} box={pip} lookSide={seed.pipSide === 'left' ? 'right' : 'left'} prop={seed.propId} />
    </AbsoluteFill>
  );
};

/** Paper starburst behind the larger side (palette highlight, no blur). */
const Burst: React.FC<{ cx: number; cy: number; r: number; k: number; color: string; t: number }> = ({ cx, cy, r, k, color, t }) => {
  const { ink } = usePalette();
  const n = 10;
  const pts: string[] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2 + t * 0.8;
    const rr = i % 2 === 0 ? r : r * 0.55;
    pts.push(`${(cx + Math.cos(a) * rr).toFixed(1)},${(cy + Math.sin(a) * rr).toFixed(1)}`);
  }
  return <polygon points={pts.join(' ')} fill={color} stroke={ink} strokeWidth={6} strokeLinejoin="round" opacity={Math.min(1, k * 1.5)} />;
};

/** Re-exported for callers that only want the parsed amount of a side (keeps one parser, D-04). */
export { parseValueMagnitude };
