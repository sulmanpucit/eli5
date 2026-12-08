import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { SceneProps } from '@eli5/core';
import { FONT_FAMILY } from '../fonts';
import { TITLE_CARD_MS, TitleCard, titleFontSize } from '../TitleCard';

/**
 * The fallback scene: the beat's emphasis word on a paper card. Every scene type uses it until 03-04 and
 * 03-06 register the real scenes; later it is the ErrorBoundary fallback. It always moves a little
 * (bob + tilt + drifting blobs), so no beat is ever a frozen frame for the QA freeze check (Pitfall 2).
 * All motion comes from useCurrentFrame() (deterministic); text is React text nodes only (T-03-12).
 */
export const KeywordCard: React.FC<SceneProps> = ({ beat, style }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const ms = (frame / fps) * 1000;
  const p = style.palette;

  // A title_card beat shows the hook question first (WR-03: its captions are hidden meanwhile).
  const titleFirst = beat.scene === 'title_card';
  const cardFromMs = titleFirst ? TITLE_CARD_MS : 0;
  const cardFrame = Math.max(0, frame - Math.round((cardFromMs / 1000) * fps));
  const pop = spring({ frame: cardFrame, fps, config: { damping: 14, stiffness: 120 } });

  // Pulse when the emphasis word is spoken (beat-local time).
  const cueMs = beat.emphasisMs === null ? null : beat.emphasisMs - beat.startMs;
  const pulse = cueMs === null ? 0 : interpolate(ms - cueMs, [0, 150, 450], [0, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const t = frame / fps;
  const bob = Math.sin(t * Math.PI * 0.8) * 14;
  const tilt = Math.sin(t * Math.PI * 0.5) * 1.5 - 1;
  const text = beat.emphasis.trim() || beat.narration.split(/\s+/).slice(0, 3).join(' ');

  return (
    <AbsoluteFill>
      <Blobs palette={p} t={t} />
      {titleFirst ? <TitleCard hook={beat.narration} color={p.ink} shadow="rgba(255,255,255,0.6)" /> : null}
      {ms >= cardFromMs ? (
        <AbsoluteFill style={{ top: 360, height: 760, justifyContent: 'center', alignItems: 'center' }}>
          <div
            style={{
              transform: `translateY(${bob}px) rotate(${tilt}deg) scale(${pop * (1 + 0.08 * pulse)})`,
              maxWidth: 820,
              padding: '56px 72px',
              borderRadius: 36,
              background: p.paper,
              border: `8px solid ${p.ink}`,
              boxShadow: `14px 16px 0 ${p.accent1}`,
              fontFamily: FONT_FAMILY,
              fontWeight: 900,
              fontSize: titleFontSize(text) + 8,
              lineHeight: 1.08,
              color: p.ink,
              textAlign: 'center',
            }}
          >
            {text}
          </div>
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};

/** Slow-drifting palette blobs behind the card (idle motion everywhere). */
const Blobs: React.FC<{ palette: SceneProps['style']['palette']; t: number }> = ({ palette, t }) => {
  const blobs = [
    { x: 160, y: 300, r: 220, c: palette.bgAlt, sp: 0.21 },
    { x: 900, y: 620, r: 180, c: palette.accent3, sp: 0.17 },
    { x: 220, y: 1500, r: 260, c: palette.bgAlt, sp: 0.13 },
    { x: 860, y: 1650, r: 150, c: palette.accent2, sp: 0.19 },
  ];
  return (
    <AbsoluteFill>
      {blobs.map((b, i) => (
        <div
          key={i}
          style={{
            position: 'absolute',
            left: b.x - b.r + Math.sin(t * b.sp * Math.PI * 2 + i) * 40,
            top: b.y - b.r + Math.cos(t * b.sp * Math.PI * 2 + i) * 30,
            width: b.r * 2,
            height: b.r * 2,
            borderRadius: '50%',
            background: b.c,
            opacity: 0.45,
          }}
        />
      ))}
    </AbsoluteFill>
  );
};
