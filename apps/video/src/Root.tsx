import React from 'react';
import { Composition } from 'remotion';
import { RenderPropsSchema, ThemeSchema, type RenderProps } from '@eli5/core';
import { Eli5Short } from './Eli5Short';
import { loadFonts } from './fonts';

export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;

loadFonts();

const defaultProps: RenderProps = {
  hook: 'Why is the sky blue?',
  audioFile: null,
  captions: [],
  durationMs: 3000,
  theme: ThemeSchema.parse({}),
};

export const Root: React.FC = () => (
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
      durationInFrames: Math.max(1, Math.ceil((props.durationMs / 1000) * FPS)),
    })}
  />
);
