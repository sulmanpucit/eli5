import type React from 'react';
import { useLayoutEffect } from 'react';
import { useCurrentFrame, useVideoConfig } from 'remotion';
import { ThreeCanvas } from '@remotion/three';
import { useThree } from '@react-three/fiber';
import type { PerspectiveCamera } from 'three';
import type { RenderBeat, StyleSeed } from '@eli5/core';
import { Lights } from '../three/Lights';
import { PipLite } from '../three/PipLite';
import { pop, type Vec3 } from '../timeline';
import { moodLook, pipMood } from './pipMood';

/** The mini canvas box (spike B: 360x440 at dpr 1, about 8% of the frame through SwiftShader). */
export const MINI_PIP = Object.freeze({ w: 360, h: 440 });
const MINI_CAM: Vec3 = [0, 0.8, 3.2];

/**
 * Where the mini-Pip box goes: bottom of the diagram area on the style's pipSide. Its right edge is
 * never past x 900 (the platform action rail starts there).
 */
export function miniPipBox(pipSide: StyleSeed['pipSide'], areaBottom: number): { left: number; top: number; w: number; h: number } {
  const left = pipSide === 'left' ? 40 : 900 - MINI_PIP.w;
  return { left, top: areaBottom - MINI_PIP.h, w: MINI_PIP.w, h: MINI_PIP.h };
}

const MiniCam: React.FC = () => {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  useLayoutEffect(() => {
    camera.position.set(...MINI_CAM);
    camera.fov = 30;
    camera.lookAt(0, 0.6, 0);
    camera.updateProjectionMatrix();
  }, [camera]);
  return null;
};

/**
 * D-02: 3D Pip on a 2D beat, small and reacting: he looks toward the diagram and his mood follows the
 * beat role (pipMood: curious, squint, spark on the emphasis word, nod, wave). Only 2D frames mount this canvas; a 3D beat never does (Pitfall 10).
 */
export const MiniPip: React.FC<{
  beat: RenderBeat;
  box: { left: number; top: number; w: number; h: number };
  lookSide: 'left' | 'right';
  /** VID-04: the video's Pip prop (style.seed.propId), so 2D beats match the 3D ones. */
  prop?: string;
}> = ({ beat, box, lookSide, prop }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const mood = pipMood(beat, t);
  const pipIn = pop(t, 0.05, 0.5);
  const look = moodLook([lookSide === 'right' ? 2.5 : -2.5, 2.4, 2], mood);
  return (
    <div style={{ position: 'absolute', left: box.left, top: box.top, width: box.w, height: box.h, transform: `translateY(${(1 - pipIn) * 120}px)` }}>
      <ThreeCanvas width={box.w} height={box.h} dpr={1} flat gl={{ antialias: true, alpha: true, preserveDrawingBuffer: true }}>
        <MiniCam />
        <Lights keyPos={[2.5, 4, 5]} />
        <PipLite t={t} position={[0, 0, 0]} lookAt={look} camPos={MINI_CAM} spark={mood.spark} squint={mood.squint} wave={mood.wave} maxAway={0.7} prop={prop} />
      </ThreeCanvas>
    </div>
  );
};
