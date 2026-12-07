import React from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { TITLE_CARD_MS, type Theme } from '@eli5/core';

// Shared with the QA coverage check (VID-06); re-exported for existing imports.
export { TITLE_CARD_MS };
const FADE_MS = 300;

/**
 * WR-03: the hook beat may be up to 14 words / two sentences; step the size down so it stays inside the
 * 50%-height box (about 860 px wide) instead of overflowing.
 */
export function titleFontSize(text: string): number {
  const n = text.length;
  if (n <= 30) return 96;
  if (n <= 50) return 84;
  if (n <= 70) return 72;
  return 60;
}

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
          fontSize: titleFontSize(hook),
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
