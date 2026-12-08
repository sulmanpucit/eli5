import React from 'react';
import { Composition } from 'remotion';
import { CoverPropsSchema, DEFAULT_STYLE, RenderPropsSchema, type Caption, type CoverProps, type RenderProps } from '@eli5/core';
import { Cover } from './Cover';
import { Eli5Short } from './Eli5Short';
import { loadFonts } from './fonts';

/** Studio default only; renders take fps from props (WR-10). */
export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;

loadFonts();

const WORDS = 'Why is the sky blue? Light bounces off tiny air bits.'.split(' ');
const captions: Caption[] = WORDS.map((w, i) => ({
  text: (i === 0 ? '' : ' ') + w,
  startMs: i * 350,
  endMs: i * 350 + 330,
  timestampMs: null,
  confidence: null,
}));
const beat = { cast: [], diagram: null, itemCuesMs: [], cutaway: null };

/** Studio sample: two beats (title card, then a diagram scene) in the default style. */
const defaultProps: RenderProps = {
  fps: FPS,
  durationMs: 5000,
  audioFile: null,
  captions,
  captionPaging: { mode: 'sentence', windowMs: 1400, minWords: 3, maxWords: 5 },
  hiddenUntilMs: 1730,
  beats: [
    { ...beat, id: 'b1', role: 'hook', scene: 'title_card', renderer: '3d', narration: WORDS.slice(0, 5).join(' '), startMs: 0, endMs: 1630, speechEndMs: 1730, firstWord: 0, lastWord: 4, emphasis: 'blue', emphasisMs: 1400 },
    { ...beat, id: 'b2', role: 'reveal', scene: 'process_flow', renderer: 'diagram2d', narration: WORDS.slice(5).join(' '), startMs: 1630, endMs: 5000, speechEndMs: 3830, firstWord: 5, lastWord: 10, emphasis: 'tiny air bits', emphasisMs: 2800 },
  ],
  style: DEFAULT_STYLE,
  icons: {},
  clips: {},
};

/** Studio sample for the cover card (VID-05). */
const coverDefaultProps: CoverProps = { question: 'Why is the sky blue?', keyWord: 'blue', style: DEFAULT_STYLE, pipPose: 'spark' };

export const Root: React.FC = () => (
  <>
    <Composition
      id="Eli5Short"
      component={Eli5Short}
      schema={RenderPropsSchema}
      width={WIDTH}
      height={HEIGHT}
      fps={FPS}
      durationInFrames={Math.ceil((defaultProps.durationMs / 1000) * FPS)}
      defaultProps={defaultProps}
      calculateMetadata={({ props }) => ({
        fps: props.fps,
        durationInFrames: Math.max(1, Math.ceil((props.durationMs / 1000) * props.fps)),
      })}
    />
    {/* VID-05 / D-19: the 1-frame cover card, rendered with renderStill from the same bundle. */}
    <Composition id="Cover" component={Cover} schema={CoverPropsSchema} durationInFrames={1} fps={FPS} width={WIDTH} height={HEIGHT} defaultProps={coverDefaultProps} />
  </>
);
