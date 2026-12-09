import React from 'react';
import { AbsoluteFill, Sequence, staticFile, useVideoConfig } from 'remotion';
import { Audio } from '@remotion/media';
import { cutawayShowMs, type Clip, type RenderBeat, type RenderProps } from '@eli5/core';
import { Cutaway } from './scenes/Cutaway';
import { CaptionPage } from './captions/CaptionPage';
import { PaletteProvider } from './paper/PaletteContext';
import { PaperWipe, WIPE_HALF, wipeColor } from './scenes/PaperWipe';
import { sceneFor } from './scenes/registry';
import { SceneErrorBoundary } from './scenes/SceneErrorBoundary';

const toFrame = (ms: number, fps: number) => Math.round((ms / 1000) * fps);

/**
 * VID-03 (assumption, RESEARCH Open Question 1): the cutaway card covers the first min(5 s, 60%) of its
 * beat (clip.showMs from the stock stage, else cutawayShowMs). Kept clear of the wipes at both ends so
 * the beat's own scene still gets on screen; 0 when the beat is too short for a card.
 */
export function cutawayFrames(beat: RenderBeat, clip: Clip, fps: number, beatFrames: number): number {
  const ms = clip.showMs ?? cutawayShowMs(beat.endMs - beat.startMs);
  const frames = Math.min(toFrame(ms, fps), beatFrames - WIPE_HALF * 2 - 1);
  return frames >= fps / 2 ? frames : 0;
}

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
          // VID-03: a beat with a cutaway clip shows the framed card first, then its own scene.
          const clip = clips[beat.id];
          const show = clip ? cutawayFrames(beat, clip, fps, to - from) : 0;
          // The scene's clock starts when it appears, so its cues stay relative to its own start.
          const sceneBeat = show > 0 ? { ...beat, startMs: beat.startMs + (show / fps) * 1000 } : beat;
          const sceneProps = { beat: sceneBeat, style, icons, clips, threeDpr };
          // A scene that throws shows the KeywordCard for its beat instead of failing the render.
          return (
            <React.Fragment key={beat.id}>
              {clip && show > 0 ? (
                <Sequence name={`${beat.id} cutaway`} from={from} durationInFrames={show}>
                  <Cutaway beat={beat} style={style} clip={clip} />
                </Sequence>
              ) : null}
              <Sequence name={`${beat.id} ${beat.scene}`} from={from + show} durationInFrames={to - from - show}>
                <SceneErrorBoundary scene={sceneProps}>
                  <Scene {...sceneProps} />
                </SceneErrorBoundary>
              </Sequence>
            </React.Fragment>
          );
        })}
        {beats.map((beat, i) => {
          // A paper wipe covers the hard cut from a cutaway card to the beat's own scene.
          const clip = clips[beat.id];
          if (!clip) return null;
          const from = toFrame(beat.startMs, fps);
          const to = i === beats.length - 1 ? durationInFrames : toFrame(beat.endMs, fps);
          const show = cutawayFrames(beat, clip, fps, to - from);
          if (show <= 0) return null;
          const at = from + show;
          return (
            <Sequence key={`cutwipe-${beat.id}`} name={`wipe ${beat.id} cutaway`} from={at - WIPE_HALF} durationInFrames={WIPE_HALF * 2 + 1}>
              <PaperWipe color={wipeColor(style.palette, i + 1)} index={i + 7} />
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
