import React from 'react';
import { AbsoluteFill, Sequence, staticFile, useVideoConfig } from 'remotion';
import { Audio } from '@remotion/media';
import type { RenderProps } from '@eli5/core';
import { CaptionPage } from './captions/CaptionPage';
import { PaletteProvider } from './paper/PaletteContext';
import { PaperWipe, WIPE_HALF, wipeColor } from './scenes/PaperWipe';
import { sceneFor } from './scenes/registry';
import { SceneErrorBoundary } from './scenes/SceneErrorBoundary';

const toFrame = (ms: number, fps: number) => Math.round((ms / 1000) * fps);

/**
 * VID-02: the video is a timeline of beats. Layers: palette background, one timed Sequence per beat
 * (scene from the registry, local frame time), one PaperWipe per beat boundary (Pattern 10: the scene
 * hard-cuts while the paper covers the frame; never a crossfade of two WebGL scenes), captions, then the
 * narration at absolute time outside every Sequence. Deterministic: every value derives from props and
 * the current frame only.
 */
export const Eli5Short: React.FC<RenderProps> = ({ audioFile, captions, captionPaging, hiddenUntilMs, beats, style, icons, clips, threeDpr }) => {
  const { fps, durationInFrames } = useVideoConfig();
  return (
    <PaletteProvider palette={style.palette}>
      <AbsoluteFill style={{ backgroundColor: style.palette.bg }}>
        {beats.map((beat, i) => {
          const from = toFrame(beat.startMs, fps);
          const to = i === beats.length - 1 ? durationInFrames : toFrame(beat.endMs, fps);
          if (to <= from) return null;
          const Scene = sceneFor(beat.scene);
          const sceneProps = { beat, style, icons, clips, threeDpr };
          // A scene that throws shows the KeywordCard for its beat instead of failing the render.
          return (
            <Sequence key={beat.id} name={`${beat.id} ${beat.scene}`} from={from} durationInFrames={to - from}>
              <SceneErrorBoundary scene={sceneProps}>
                <Scene {...sceneProps} />
              </SceneErrorBoundary>
            </Sequence>
          );
        })}
        {beats.slice(1).map((beat, i) => {
          const at = toFrame(beat.startMs, fps);
          if (at - WIPE_HALF < 0 || at >= durationInFrames) return null;
          return (
            <Sequence key={`wipe-${beat.id}`} name={`wipe ${beat.id}`} from={at - WIPE_HALF} durationInFrames={WIPE_HALF * 2 + 1}>
              <PaperWipe color={wipeColor(style.palette, i)} index={i} />
            </Sequence>
          );
        })}
        <CaptionPage
          captions={captions}
          paging={captionPaging}
          palette={style.palette}
          position={style.seed.captionPosition}
          captionStyle={style.seed.captionStyle}
          hiddenUntilMs={hiddenUntilMs}
        />
        {audioFile !== null ? <Audio src={staticFile(audioFile)} /> : null}
      </AbsoluteFill>
    </PaletteProvider>
  );
};
