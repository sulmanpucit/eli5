import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import type { SceneProps, StyleSeed } from '@eli5/core';
import { Icon } from '../paper/Icon';
import { usePalette } from '../paper/PaletteContext';
import { CONTENT_BOX, PCircle, Pill, Strip, clampCenter, pillWidth, polylinePath } from '../paper/paper';
import { pop, ramp } from '../timeline';
import { MiniPip, miniPipBox } from './MiniPip';

/** Caption band per position (CaptionPage tops 270 / 1150, up to 3 lines): the diagram stays out of it. */
const CAPTION_BAND: Record<StyleSeed['captionPosition'], [number, number]> = { top: [240, 560], middle: [1120, 1450] };

/** The diagram's area: the key-content box minus the caption band (D-04: fill down to about y 1420). */
export function diagramArea(captionPosition: StyleSeed['captionPosition']): { y0: number; y1: number } {
  const [b0, b1] = CAPTION_BAND[captionPosition];
  return captionPosition === 'top' ? { y0: b1 + 20, y1: CONTENT_BOX.y1 } : { y0: CONTENT_BOX.y0, y1: b0 - 10 };
}

const SUBJECT_ICON = 250;
const LABEL_SIZE = 46;

export interface ItemSlot {
  x: number;
  y: number;
}

/**
 * Label positions around the subject for n items (2-4). The first two flank the subject above it; the
 * rest stack below it on the side away from Pip, so no label sits over the mini-Pip box.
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
 * VID-02 / D-04: the labeled_diagram template in 2D cut-paper. The subject's icon sits in the middle;
 * 2-4 label pills pop in on their spoken cues (`itemCuesMs`), each with a pointer to the subject.
 * All text comes from `beat.diagram.items[].label/value` as React text nodes. A small 3D Pip watches
 * from the pipSide corner and sparks on the emphasis cue (D-02). Pure function of the frame.
 */
export const LabeledDiagram: React.FC<SceneProps> = ({ beat, style, icons }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const { palette: p, seed } = style;
  const items = (beat.diagram?.items ?? []).slice(0, 4);
  const area = diagramArea(seed.captionPosition);
  const box = miniPipBox(seed.pipSide, area.y1);

  // Subject in the upper middle of the diagram area, nudged away from Pip's side.
  const subject = clampCenter(seed.pipSide === 'left' ? 580 : 500, area.y0 + 400, SUBJECT_ICON * 1.5, SUBJECT_ICON * 1.5);
  const subjectIcon = beat.diagram?.subject ? icons[beat.diagram.subject] : undefined;
  const slots = itemSlots(items.length, subject, seed.pipSide, area);
  const accents = [p.accent1, p.accent2, p.accent3];

  // Paper-flip entrance (spike B): rotate -4 -> 0, scale 0.9 -> 1.
  const k = pop(t, 0, 0.4);
  const subjK = pop(t, 0.1, 0.5);
  const bob = Math.sin(t * 1.6) * 8;

  return (
    <AbsoluteFill>
      <PaperBackdrop t={t} />
      <AbsoluteFill style={{ transform: `rotate(${(1 - k) * -4}deg) scale(${0.9 + 0.1 * k})`, opacity: Math.min(1, k * 2.5) }}>
        <svg width={1080} height={1920} viewBox="0 0 1080 1920" style={{ position: 'absolute', inset: 0 }}>
          {items.map((it, i) => {
            const slot = slots[i]!;
            const cue = (beat.itemCuesMs[i] ?? beat.startMs) - beat.startMs;
            const g = ramp(t, cue / 1000 - 0.1, 0.45);
            if (g <= 0) return null;
            // Pointer from the label toward the subject, stopping at the subject's edge.
            const dx = subject.x - slot.x;
            const dy = subject.y - slot.y;
            const len = Math.hypot(dx, dy);
            const stop = Math.max(0, len - SUBJECT_ICON * 0.72);
            const ex = slot.x + (dx / len) * stop * g;
            const ey = slot.y + (dy / len) * stop * g;
            return <Strip key={`ptr-${i}`} d={polylinePath([[slot.x, slot.y], [ex, ey]])} w={12} color={accents[i % accents.length]!} />;
          })}
          {!subjectIcon && <PCircle cx={subject.x} cy={subject.y + bob} r={(SUBJECT_ICON / 2) * subjK} fill={p.accent3} />}
        </svg>
        {subjectIcon && subjK > 0.001 && (
          <div
            style={{
              position: 'absolute',
              left: subject.x,
              top: subject.y + bob,
              transform: `translate(-50%, -50%) scale(${subjK})`,
            }}
          >
            <Icon icon={subjectIcon} size={SUBJECT_ICON} />
          </div>
        )}
        {items.map((it, i) => {
          const slot = slots[i]!;
          const cue = ((beat.itemCuesMs[i] ?? beat.startMs) - beat.startMs) / 1000;
          const kk = pop(t, cue, 0.45);
          const rot = i % 2 === 0 ? -3 : 3;
          const valueX = slot.x + Math.min(200, pillWidth(it.label, LABEL_SIZE) / 2 - 20);
          return (
            <React.Fragment key={`item-${i}`}>
              <Pill x={slot.x} y={slot.y} text={it.label} k={kk} size={LABEL_SIZE} rot={rot} />
              {it.value ? <Pill x={valueX} y={slot.y + 78} text={it.value} k={pop(t, cue + 0.25, 0.45)} size={40} bg={accents[i % accents.length]} rot={-rot} /> : null}
            </React.Fragment>
          );
        })}
      </AbsoluteFill>
      <MiniPip beat={beat} box={box} lookSide={seed.pipSide === 'left' ? 'right' : 'left'} />
    </AbsoluteFill>
  );
};

/** Soft paper backdrop for 2D beats: a bgAlt sheet and slow-drifting palette dots (idle motion). */
const PaperBackdrop: React.FC<{ t: number }> = ({ t }) => {
  const p = usePalette();
  const dots = [
    { x: 150, y: 330, r: 120, c: p.bgAlt, sp: 0.21 },
    { x: 960, y: 700, r: 150, c: p.accent3, sp: 0.17 },
    { x: 900, y: 1560, r: 180, c: p.bgAlt, sp: 0.13 },
    { x: 160, y: 1700, r: 140, c: p.accent2, sp: 0.19 },
  ];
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
    </AbsoluteFill>
  );
};
