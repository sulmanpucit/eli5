import React from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { TITLE_CARD_MS } from '@eli5/core';
import { FONT_FAMILY, strokeWordSpacing } from './fonts';

// Shared with the QA coverage check (VID-06); re-exported for existing imports.
export { TITLE_CARD_MS };
const FADE_MS = 300;
const STROKE_PX = 16;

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

/**
 * D-03 / D-13: the question shown for the first ~2 s of its Sequence, centered in the upper half,
 * fading in and out. The text is a React text node (LLM text is never injected as HTML).
 */
/** `shadow` is the outline colour drawn under the text (a stroke, not a blur). */
export const TitleCard: React.FC<{ hook: string; color: string; shadow: string }> = ({ hook, color, shadow }) => {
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
          fontFamily: FONT_FAMILY,
          fontWeight: 900,
          fontSize: titleFontSize(hook),
          lineHeight: 1.1,
          color,
          textAlign: 'center',
          // D-03: a solid stroke under the fill instead of a blurred shadow (no blur pass on CPU).
          WebkitTextStroke: `${STROKE_PX}px ${shadow}`,
          paintOrder: 'stroke fill',
          // The centered stroke eats into the spaces; add it back so words stay apart.
          wordSpacing: strokeWordSpacing(STROKE_PX),
        }}
      >
        {hook}
      </div>
    </AbsoluteFill>
  );
};
