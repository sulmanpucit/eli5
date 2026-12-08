import React from 'react';
import { AbsoluteFill, Sequence, staticFile, useVideoConfig } from 'remotion';
import { Audio } from '@remotion/media';
import type { RenderProps } from '@eli5/core';
import { CaptionPage } from './captions/CaptionPage';
import { PaletteProvider } from './paper/PaletteContext';
import { sceneFor } from './scenes/registry';
import { SceneErrorBoundary } from './scenes/SceneErrorBoundary';

const toFrame = (ms: number, fps: number) => Math.round((ms / 1000) * fps);

/**
 * VID-02: the video is a timeline of beats. Layers: palette background, one timed Sequence per beat
 * (scene from the registry, local frame time), captions, then the narration at absolute time outside
 * every Sequence. Deterministic: every value derives from props and the current frame only.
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
        <CaptionPage
          captions={captions}
          paging={captionPaging}
          palette={style.palette}
          position={style.seed.captionPosition}
          hiddenUntilMs={hiddenUntilMs}
        />
        {audioFile !== null ? <Audio src={staticFile(audioFile)} /> : null}
      </AbsoluteFill>
    </PaletteProvider>
  );
};
