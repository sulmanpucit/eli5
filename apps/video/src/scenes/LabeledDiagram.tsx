import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import type { RenderBeat, SceneProps, StyleSeed } from '@eli5/core';
import { FONT_FAMILY } from '../fonts';
import { Icon } from '../paper/Icon';
import { jitteredGrid, type Rect } from '../paper/layout';
import { SH_DX, SH_DY, paperShadow, usePalette } from '../paper/PaletteContext';
import { CONTENT_BOX, PCircle, Pill, Strip, clampCenter, pillWidth, polylinePath, wavePath } from '../paper/paper';
import { pop, ramp } from '../timeline';
import { MiniPip, miniPipBox } from './MiniPip';

/** Caption band per position (CaptionPage tops 270 / 1150, up to 3 lines): the diagram stays out of it. */
const CAPTION_BAND: Record<StyleSeed['captionPosition'], [number, number]> = { top: [240, 560], middle: [1120, 1450] };

/** The diagram's area: the key-content box minus the caption band (D-04: fill down to about y 1420). */
export function diagramArea(captionPosition: StyleSeed['captionPosition']): { y0: number; y1: number } {
  const [b0, b1] = CAPTION_BAND[captionPosition];
  return captionPosition === 'top' ? { y0: b1 + 20, y1: CONTENT_BOX.y1 } : { y0: CONTENT_BOX.y0, y1: b0 - 10 };
}

/** Beat-local seconds of diagram item i's spoken cue (from itemCuesMs, never a constant). */
export function itemCueS(beat: RenderBeat, i: number): number {
  return Math.max(0, ((beat.itemCuesMs[i] ?? beat.startMs) - beat.startMs) / 1000);
}

/** Beat-local seconds of the emphasis cue, or null. */
export function emphasisS(beat: RenderBeat): number | null {
  return beat.emphasisMs === null ? null : Math.max(0, (beat.emphasisMs - beat.startMs) / 1000);
}

/** The diagram area and the mini-Pip box for a style (shared by every 2D template). */
export function diagramFrame(seed: StyleSeed): { area: { y0: number; y1: number }; pip: { left: number; top: number; w: number; h: number } } {
  const area = diagramArea(seed.captionPosition);
  return { area, pip: miniPipBox(seed.pipSide, area.y1) };
}

/**
 * The horizontal range (x0-x1) a row spanning y0-y1 may use: the key-content box, minus the mini-Pip
 * box when the row overlaps it vertically. Keeps cards and bars off Pip.
 */
export function freeRange(y0: number, y1: number, pip: { left: number; top: number; w: number; h: number }): { x0: number; x1: number } {
  const B = CONTENT_BOX;
  if (y1 <= pip.top || y0 >= pip.top + pip.h) return { x0: B.x0, x1: B.x1 };
  return pip.left < 300 ? { x0: Math.max(B.x0, pip.left + pip.w + 10), x1: B.x1 } : { x0: B.x0, x1: Math.min(B.x1, pip.left - 10) };
}

const SUBJECT_ICON = 250;
const LABEL_SIZE = 46;

export interface ItemSlot {
  x: number;
  y: number;
}

/**
 * Layout A label positions around the subject for n items (2-4). The first two flank the subject above
 * it; the rest stack below it on the side away from Pip, so no label sits over the mini-Pip box.
 */
export function itemSlots(n: number, subject: { x: number; y: number }, pipSide: StyleSeed['pipSide'], area: { y0: number; y1: number }): ItemSlot[] {
  const far = pipSide === 'left' ? 770 : 310;
  const raw: Array<[number, number]> = [
    [250, subject.y - 290],
    [830, subject.y - 290],
    [far, subject.y + 250],
    [far, subject.y + 400],
  ];
  return raw.slice(0, n).map(([x, y]) => {
    const yy = Math.min(area.y1 - 40, Math.max(area.y0 + 40, y));
    return { x, y: yy };
  });
}

/**
 * Layout B: the subject sits on the side opposite Pip and the labels stack in a column on Pip's side,
 * above the mini-Pip box, each with a pointer across to the subject.
 */
export function stackedSlots(
  n: number,
  pipSide: StyleSeed['pipSide'],
  area: { y0: number; y1: number },
  pipTop: number,
): { subject: { x: number; y: number }; slots: ItemSlot[] } {
  const colX = pipSide === 'left' ? 250 : 710;
  const top = area.y0 + 70;
  const bottom = Math.max(top + 120, pipTop - 50);
  const step = n > 1 ? Math.min(170, (bottom - top) / (n - 1)) : 0;
  const slots = Array.from({ length: n }, (_, i) => ({ x: colX, y: top + i * step }));
  const midY = n > 0 ? (slots[0]!.y + slots[n - 1]!.y) / 2 : top;
  const subject = clampCenter(pipSide === 'left' ? 700 : 290, midY + 60, SUBJECT_ICON * 1.5, SUBJECT_ICON * 1.5);
  return { subject, slots };
}

/**
 * VID-02 / D-04: the labeled_diagram template in 2D cut-paper. The subject's icon sits in the middle
 * (layout A) or opposite Pip (layout B); 2-4 label pills pop in on their spoken cues (`itemCuesMs`),
 * each with a pointer to the subject. All text comes from `beat.diagram.items[].label/value` as React
 * text nodes. A small 3D Pip watches from the pipSide corner (D-02). Pure function of the frame.
 */
export const LabeledDiagram: React.FC<SceneProps> = ({ beat, style, icons }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const { palette: p, seed } = style;
  const items = (beat.diagram?.items ?? []).slice(0, 4);
  const { area, pip: box } = diagramFrame(seed);
  const layoutB = seed.diagramLayout === 'B';

  const stacked = stackedSlots(items.length, seed.pipSide, area, box.top);
  // Layout A: subject in the upper middle of the area, nudged away from Pip's side.
  const subject = layoutB ? stacked.subject : clampCenter(seed.pipSide === 'left' ? 580 : 500, area.y0 + 400, SUBJECT_ICON * 1.5, SUBJECT_ICON * 1.5);
  const slots = layoutB ? stacked.slots : itemSlots(items.length, subject, seed.pipSide, area);
  const subjectIcon = beat.diagram?.subject ? icons[beat.diagram.subject] : undefined;
  const accents = [p.accent1, p.accent2, p.accent3];

  const subjK = pop(t, 0.1, 0.5);
  const bob = Math.sin(t * 1.6) * 8;

  return (
    <AbsoluteFill>
      <PaperBackdrop t={t} seed={beat.id} />
      <Flip t={t}>
        <svg width={1080} height={1920} viewBox="0 0 1080 1920" style={{ position: 'absolute', inset: 0 }}>
          {items.map((_, i) => {
            const slot = slots[i]!;
            const g = ramp(t, itemCueS(beat, i) - 0.1, 0.45);
            if (g <= 0) return null;
            // Pointer from the label toward the subject, stopping at the subject's edge.
            const dx = subject.x - slot.x;
            const dy = subject.y - slot.y;
            const len = Math.max(1, Math.hypot(dx, dy));
            const stop = Math.max(0, len - SUBJECT_ICON * 0.72);
            const ex = slot.x + (dx / len) * stop * g;
            const ey = slot.y + (dy / len) * stop * g;
            return <Strip key={`ptr-${i}`} d={polylinePath([[slot.x, slot.y], [ex, ey]])} w={12} color={accents[i % accents.length]!} />;
          })}
          {!subjectIcon && <PCircle cx={subject.x} cy={subject.y + bob} r={(SUBJECT_ICON / 2) * subjK} fill={p.accent3} />}
        </svg>
        {subjectIcon && subjK > 0.001 && (
          <div style={{ position: 'absolute', left: subject.x, top: subject.y + bob, transform: `translate(-50%, -50%) scale(${subjK})` }}>
            <Icon icon={subjectIcon} size={SUBJECT_ICON} />
          </div>
        )}
        {items.map((it, i) => {
          const slot = slots[i]!;
          const cue = itemCueS(beat, i);
          const kk = pop(t, cue, 0.45);
          const rot = i % 2 === 0 ? -3 : 3;
          // Layout A: the value sits under its label; layout B: on the pointer, half-way to the subject.
          const valuePos = layoutB
            ? { x: (slot.x + subject.x) / 2, y: (slot.y + subject.y) / 2 - 10 }
            : { x: slot.x + Math.min(200, pillWidth(it.label, LABEL_SIZE) / 2 - 20), y: slot.y + 78 };
          return (
            <React.Fragment key={`item-${i}`}>
              <Pill x={slot.x} y={slot.y} text={it.label} k={kk} size={LABEL_SIZE} rot={rot} />
              {it.value ? <Pill x={valuePos.x} y={valuePos.y} text={it.value} k={pop(t, cue + 0.25, 0.45)} size={40} bg={accents[i % accents.length]} rot={-rot} /> : null}
            </React.Fragment>
          );
        })}
      </Flip>
      <MiniPip beat={beat} box={box} lookSide={seed.pipSide === 'left' ? 'right' : 'left'} prop={seed.propId} />
    </AbsoluteFill>
  );
};

/** Spike-B paper-flip entrance: rotate -4deg -> 0, scale 0.9 -> 1, over the first 0.4 s of the beat. */
export const Flip: React.FC<{ t: number; children: React.ReactNode }> = ({ t, children }) => {
  const k = pop(t, 0, 0.4);
  return (
    <AbsoluteFill style={{ transform: `rotate(${(1 - k) * -4}deg) scale(${0.9 + 0.1 * k})`, opacity: Math.min(1, k * 2.5) }}>{children}</AbsoluteFill>
  );
};

/**
 * Soft paper backdrop for 2D beats: a bgAlt sheet, slow-drifting palette dots (idle motion) and a
 * wavy paper ground band with a jittered-grid confetti field, so the bottom third is never empty
 * (D-04 fix). Pure function of t and the seed.
 */
export const PaperBackdrop: React.FC<{ t: number; seed: string }> = ({ t, seed }) => {
  const p = usePalette();
  const dots = [
    { x: 150, y: 330, r: 120, c: p.bgAlt, sp: 0.21 },
    { x: 960, y: 700, r: 150, c: p.accent3, sp: 0.17 },
    { x: 900, y: 1560, r: 180, c: p.bgAlt, sp: 0.13 },
    { x: 160, y: 1700, r: 140, c: p.accent2, sp: 0.19 },
  ];
  const ground: Rect = { x: 40, y: 1560, w: 1000, h: 320 };
  const confetti = jitteredGrid(`${seed}-confetti`, ground, 14);
  const colors = [p.accent1, p.accent2, p.accent3];
  const hill = `${wavePath(-20, 1100, 1530, 540, 26, t * 0.6)} L1100,1940 L-20,1940 Z`;
  return (
    <AbsoluteFill style={{ backgroundColor: p.bg }}>
      {dots.map((b, i) => (
        <div
          key={i}
          style={{
            position: 'absolute',
            left: b.x - b.r + Math.sin(t * b.sp * Math.PI * 2 + i) * 30,
            top: b.y - b.r + Math.cos(t * b.sp * Math.PI * 2 + i) * 24,
            width: b.r * 2,
            height: b.r * 2,
            borderRadius: '50%',
            background: b.c,
            opacity: 0.4,
          }}
        />
      ))}
      <svg width={1080} height={1920} viewBox="0 0 1080 1920" style={{ position: 'absolute', inset: 0 }}>
        <path d={hill} transform={`translate(${SH_DX},${-SH_DY})`} fill={paperShadow(p.ink)} />
        <path d={hill} fill={p.bgAlt} stroke={p.ink} strokeWidth={6} strokeLinejoin="round" />
        {confetti.map((c, i) => (
          <circle
            key={i}
            cx={c.x}
            cy={c.y + Math.sin(t * 1.3 + i) * 6}
            r={9 + (i % 3) * 4}
            fill={colors[i % colors.length]}
            stroke={p.ink}
            strokeWidth={4}
            opacity={0.85}
          />
        ))}
      </svg>
    </AbsoluteFill>
  );
};

/**
 * A wrapping text tag (label or value) clamped to a width, for templates whose labels share a row.
 * Text is always a React text node (T-03-41).
 */
export const Tag: React.FC<{ x: number; y: number; text: string; k: number; maxW: number; size?: number; bg?: string; rot?: number }> = ({
  x,
  y,
  text,
  k,
  maxW,
  size = 38,
  bg,
  rot = 0,
}) => {
  const pal = usePalette();
  if (k <= 0.001) return null;
  const w = Math.min(maxW, pillWidth(text, size));
  const c = clampCenter(x, y, w, size * 2.4);
  return (
    <div
      style={{
        position: 'absolute',
        left: c.x,
        top: c.y,
        transform: `translate(-50%, -50%) rotate(${rot}deg) scale(${k})`,
        maxWidth: maxW,
        width: 'max-content',
        background: bg ?? pal.paper,
        border: `6px solid ${pal.ink}`,
        borderRadius: 26,
        padding: '6px 18px',
        fontFamily: FONT_FAMILY,
        fontWeight: 900,
        fontSize: size,
        lineHeight: 1.05,
        color: pal.ink,
        textAlign: 'center',
        overflowWrap: 'anywhere',
        boxShadow: `${SH_DX}px ${SH_DY}px 0 ${paperShadow(pal.ink)}`,
      }}
    >
      {text}
    </div>
  );
};
