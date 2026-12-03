import React, { useMemo } from 'react';
import { AbsoluteFill, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { Audio } from '@remotion/media';
import { captionsHiddenUntilMs, type RenderProps } from '@eli5/core';
import { TITLE_CARD_MS, TitleCard } from './TitleCard';
import { CaptionPage } from './captions/CaptionPage';

/** D-13: slowly animated gradient, deterministic (angle derived from the frame only). */
const Background: React.FC<{ from: string; to: string }> = ({ from, to }) => {
  const frame = useCurrentFrame();
  const angle = interpolate(frame, [0, 900], [160, 220], { extrapolateRight: 'extend' });
  return <AbsoluteFill style={{ background: `linear-gradient(${angle}deg, ${from} 0%, ${to} 100%)` }} />;
};

export const Eli5Short: React.FC<RenderProps> = ({ hook, audioFile, captions, theme }) => {
  // WR-03: captions for the hook words wait until the title card (which shows them) is done.
  const hiddenUntilMs = useMemo(() => captionsHiddenUntilMs(hook, captions, TITLE_CARD_MS), [hook, captions]);
  return (
    <AbsoluteFill style={{ backgroundColor: theme.bgFrom }}>
      <Background from={theme.bgFrom} to={theme.bgTo} />
      <TitleCard hook={hook} theme={theme} />
      <CaptionPage captions={captions} theme={theme} hiddenUntilMs={hiddenUntilMs} />
      {audioFile !== null ? <Audio src={staticFile(audioFile)} /> : null}
    </AbsoluteFill>
  );
};
