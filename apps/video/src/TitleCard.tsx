import React from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import type { Theme } from '@eli5/core';

export const TITLE_CARD_MS = 2000;
const FADE_MS = 300;

/** D-03 / D-13: the question shown for the first ~2s, centered in the upper half, fading in and out. */
export const TitleCard: React.FC<{ hook: string; theme: Theme }> = ({ hook, theme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const ms = (frame / fps) * 1000;
  if (ms >= TITLE_CARD_MS) return null;

  const opacity = interpolate(ms, [0, FADE_MS, TITLE_CARD_MS - FADE_MS, TITLE_CARD_MS], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const translateY = interpolate(ms, [0, FADE_MS], [24, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  return (
    <AbsoluteFill style={{ height: '50%', justifyContent: 'center', alignItems: 'center', padding: '0 110px' }}>
      <div
        style={{
          opacity,
          transform: `translateY(${translateY}px)`,
          fontFamily: theme.fontFamily,
          fontWeight: 900,
          fontSize: 96,
          lineHeight: 1.1,
          color: theme.text,
          textAlign: 'center',
          textShadow: '0 6px 24px rgba(0,0,0,0.45)',
        }}
      >
        {hook}
      </div>
    </AbsoluteFill>
  );
};
