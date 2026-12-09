import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { SceneProps } from '@eli5/core';
import { FONT_FAMILY } from '../fonts';
import { TITLE_CARD_MS, TitleCard, titleFontSize } from '../TitleCard';
import { diagramArea } from './LabeledDiagram';
import { MiniPip, miniPipBox } from './MiniPip';

/**
 * The fallback scene: the beat's emphasis word on a paper card. Every scene type uses it until 03-04 and
 * 03-06 register the real scenes; later it is the ErrorBoundary fallback. It always moves a little
 * (bob + tilt + drifting blobs), so no beat is ever a frozen frame for the QA freeze check (Pitfall 2).
 * All motion comes from useCurrentFrame() (deterministic); text is React text nodes only (T-03-12).
 */
export const KeywordCard: React.FC<SceneProps> = (props) => <KeywordCardBody {...props} cardTop={360} cardHeight={760} />;

/**
 * D-02: a 2D beat that has no template yet (process_flow, comparison, scale_zoom until 03-06) still has
 * Pip: the card sits in the upper part of the diagram area and the mini-Pip watches from the pipSide
 * corner below it. Not used as the error fallback, so a WebGL failure never reaches the fallback.
 */
export const KeywordCardWithPip: React.FC<SceneProps> = (props) => {
  const { seed } = props.style;
  const area = diagramArea(seed.captionPosition);
  const box = miniPipBox(seed.pipSide, area.y1);
  const cardTop = seed.captionPosition === 'top' ? area.y0 : area.y0 + 20;
  const cardHeight = Math.max(320, box.top - cardTop - 10);
  return (
    <AbsoluteFill>
      <KeywordCardBody {...props} cardTop={cardTop} cardHeight={cardHeight} />
      <MiniPip beat={props.beat} box={box} lookSide={seed.pipSide === 'left' ? 'right' : 'left'} prop={seed.propId} />
    </AbsoluteFill>
  );
};

const KeywordCardBody: React.FC<SceneProps & { cardTop: number; cardHeight: number }> = ({ beat, style, cardTop, cardHeight }) => {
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
      {titleFirst ? <TitleCard hook={beat.narration} color={p.ink} shadow={p.paper} /> : null}
      {ms >= cardFromMs ? (
        <AbsoluteFill style={{ top: cardTop, height: cardHeight, justifyContent: 'center', alignItems: 'center' }}>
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
