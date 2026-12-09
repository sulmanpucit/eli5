import React from 'react';
import { AbsoluteFill, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Video } from '@remotion/media';
import type { Clip, RenderBeat, ResolvedStyle } from '@eli5/core';
import { FONT_FAMILY } from '../fonts';
import { CONTENT_BOX } from '../paper/paper';
import { SH_DX, SH_DY, paperShadow } from '../paper/PaletteContext';
import { diagramArea } from './LabeledDiagram';
import { MINI_PIP, MiniPip, miniPipBox } from './MiniPip';

/**
 * VID-03 / D-07 (visual-direction.md §13 RealityCutaway): real stock footage shown in a framed card on
 * the 2D paper background (no 3D canvas under it): a phone, a browser-like window or a polaroid, with an
 * ink outline and a hard offset shadow, the beat's label in a pill and the mini-Pip watching. The clip is
 * our own transcoded file in the job's public dir (clips/<beatId>.mp4, never a URL; T-03-30/T-03-32),
 * muted, shown from its first frame. Everything derives from props and the frame (deterministic).
 */

/** Frame decoration around the clip (px at display scale 1): top, right, bottom, left. */
const FRAME_PAD: Record<Clip['frame'], [number, number, number, number]> = {
  phone: [70, 24, 70, 24],
  window: [64, 14, 14, 14],
  polaroid: [28, 28, 120, 28],
};

const RADIUS: Record<Clip['frame'], number> = { phone: 64, window: 26, polaroid: 8 };

/** Slow-drifting paper dots behind the card (idle motion, so the frame never freezes). */
const Dots: React.FC<{ style: ResolvedStyle; t: number }> = ({ style, t }) => {
  const p = style.palette;
  const dots = [
    { x: 140, y: 380, r: 190, c: p.bgAlt, sp: 0.17 },
    { x: 960, y: 760, r: 160, c: p.accent3, sp: 0.21 },
    { x: 200, y: 1480, r: 230, c: p.bgAlt, sp: 0.12 },
    { x: 900, y: 1660, r: 140, c: p.accent2, sp: 0.19 },
  ];
  return (
    <AbsoluteFill>
      {dots.map((d, i) => (
        <div
          key={i}
          style={{
            position: 'absolute',
            left: d.x - d.r + Math.sin(t * d.sp * Math.PI * 2 + i) * 36,
            top: d.y - d.r + Math.cos(t * d.sp * Math.PI * 2 + i) * 28,
            width: d.r * 2,
            height: d.r * 2,
            borderRadius: '50%',
            background: d.c,
            opacity: 0.4,
          }}
        />
      ))}
    </AbsoluteFill>
  );
};

/** Room above the card for the label pill, and how much of the mini-Pip box a wide card leaves free below it. */
const LABEL_ROOM = 70;
const PIP_ROOM = MINI_PIP.h / 2;

/**
 * Card placement inside the content box and the diagram area. A narrow card (phone) stands beside
 * Pip on the side away from him; a wide card (window, polaroid) sits at the top of the area, shrunk so
 * Pip below only peeks at its corner instead of covering the footage.
 */
export function cutawayCardLayout(
  outerW: number,
  outerH: number,
  area: { y0: number; y1: number },
  pipSide: 'left' | 'right',
): { left: number; top: number; cardW: number; cardH: number; scale: number } {
  const B = CONTENT_BOX;
  const maxW = B.x1 - B.x0 - 40;
  const maxH = area.y1 - area.y0 - LABEL_ROOM - 20;
  const full = Math.min(1, maxW / outerW, maxH / outerH);
  if (outerW * full + MINI_PIP.w * 0.75 <= B.x1 - B.x0) {
    const cardW = outerW * full;
    const cardH = outerH * full;
    const left = pipSide === 'left' ? B.x1 - cardW - 20 : B.x0 + 20;
    return { left, top: area.y0 + LABEL_ROOM + (maxH - cardH) / 2, cardW, cardH, scale: full };
  }
  const scale = Math.min(1, maxW / outerW, (maxH - PIP_ROOM) / outerH);
  const cardW = outerW * scale;
  const cardH = outerH * scale;
  const cx = (B.x0 + B.x1) / 2 + (pipSide === 'left' ? 60 : -60);
  const left = Math.max(B.x0, Math.min(B.x1 - cardW, cx - cardW / 2));
  return { left, top: area.y0 + LABEL_ROOM, cardW, cardH, scale };
}

export const Cutaway: React.FC<{ beat: RenderBeat; style: ResolvedStyle; clip: Clip }> = ({ beat, style, clip }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const p = style.palette;
  const { seed } = style;

  const area = diagramArea(seed.captionPosition);
  const pip = miniPipBox(seed.pipSide, area.y1);
  const [pt, pr, pb, pl] = FRAME_PAD[clip.frame];
  const outerW = clip.width + pl + pr;
  const outerH = clip.height + pt + pb;
  const { left, top, cardW, cardH, scale } = cutawayCardLayout(outerW, outerH, area, seed.pipSide);

  const pop = spring({ frame, fps, config: { damping: 13, stiffness: 120 } });
  const tilt = (seed.pipSide === 'left' ? 1 : -1) * (1.5 + Math.sin(t * Math.PI * 0.6) * 0.8);
  const bob = Math.sin(t * Math.PI * 0.7) * 8;
  const labelPop = spring({ frame: Math.max(0, frame - Math.round(fps * 0.25)), fps, config: { damping: 12, stiffness: 140 } });

  const frameBg = clip.frame === 'phone' ? p.ink : p.paper;
  const s = (n: number) => n * scale;

  return (
    <AbsoluteFill style={{ backgroundColor: p.bg }}>
      <Dots style={style} t={t} />
      <div
        style={{
          position: 'absolute',
          left,
          top,
          width: cardW,
          height: cardH,
          transform: `translateY(${bob}px) rotate(${tilt}deg) scale(${pop})`,
          transformOrigin: '50% 60%',
        }}
      >
        <div
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: s(RADIUS[clip.frame]),
            background: frameBg,
            border: `6px solid ${p.ink}`,
            boxShadow: `${SH_DX}px ${SH_DY}px 0 ${paperShadow(p.ink)}`,
          }}
        />
        {clip.frame === 'window' ? (
          <div style={{ position: 'absolute', left: s(28), top: s(20), display: 'flex', gap: s(14) }}>
            {[p.accent1, p.accent2, p.accent3].map((c, i) => (
              <div key={i} style={{ width: s(24), height: s(24), borderRadius: '50%', background: c, border: `4px solid ${p.ink}` }} />
            ))}
          </div>
        ) : null}
        {clip.frame === 'phone' ? (
          <>
            <div style={{ position: 'absolute', left: cardW / 2 - s(70), top: s(26), width: s(140), height: s(22), borderRadius: 999, background: p.paper, opacity: 0.35 }} />
            <div style={{ position: 'absolute', left: cardW / 2 - s(90), bottom: s(26), width: s(180), height: s(14), borderRadius: 999, background: p.paper, opacity: 0.35 }} />
          </>
        ) : null}
        <div
          style={{
            position: 'absolute',
            left: s(pl),
            top: s(pt),
            width: s(clip.width),
            height: s(clip.height),
            overflow: 'hidden',
            borderRadius: clip.frame === 'phone' ? s(28) : s(8),
            border: `4px solid ${p.ink}`,
            background: p.ink,
          }}
        >
          <Video src={staticFile(clip.file)} muted objectFit="cover" style={{ width: '100%', height: '100%' }} />
        </div>
        {clip.frame === 'polaroid' ? (
          <div
            style={{
              position: 'absolute',
              left: s(pl),
              width: s(clip.width),
              top: s(pt + clip.height) + 4,
              height: s(pb) - 4,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontFamily: FONT_FAMILY,
              fontWeight: 900,
              fontSize: s(52),
              color: p.ink,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
            }}
          >
            {clip.label}
          </div>
        ) : null}
      </div>
      {clip.frame !== 'polaroid' && labelPop > 0.001 ? (
        <div
          style={{
            position: 'absolute',
            left: Math.max(CONTENT_BOX.x0, Math.min(CONTENT_BOX.x1 - 420, left + 10)),
            top: top - 58,
            transform: `rotate(-4deg) scale(${labelPop})`,
            transformOrigin: '0% 50%',
            background: p.captionHi,
            border: `6px solid ${p.ink}`,
            borderRadius: 999,
            padding: '8px 26px',
            fontFamily: FONT_FAMILY,
            fontWeight: 900,
            fontSize: 44,
            color: p.ink,
            whiteSpace: 'nowrap',
            maxWidth: CONTENT_BOX.x1 - CONTENT_BOX.x0 - 20,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            boxShadow: `${SH_DX}px ${SH_DY}px 0 ${paperShadow(p.ink)}`,
          }}
        >
          {clip.label}
        </div>
      ) : null}
      <MiniPip beat={beat} box={pip} lookSide={seed.pipSide === 'left' ? 'right' : 'left'} prop={seed.propId} />
    </AbsoluteFill>
  );
};
