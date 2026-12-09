import type React from 'react';
import { useLayoutEffect } from 'react';
import { useThree } from '@react-three/fiber';
import { PerspectiveCamera, Vector3 } from 'three';
import type { StyleSeed } from '@eli5/core';
import { lerp, type Vec3 } from '../timeline';

export const FRAME_W = 1080;
export const FRAME_H = 1920;

export type CameraPreset = StyleSeed['cameraStyle'];

export interface CamState {
  pos: Vec3;
  target: Vec3;
  fov: number;
}

/**
 * Beat progress 0..1: mostly smoothstep, plus a 15% linear share so the camera still moves at the beat
 * end (a 3D beat never ends on a frozen camera, Pitfall 2).
 */
export const camProgress = (x: number) => {
  const c = Math.min(1, Math.max(0, x));
  return 0.85 * c * c * (3 - 2 * c) + 0.15 * c;
};

/** Looks a little below Pip's head so he sits in the upper-middle of the frame, above middle captions. */
const TARGET: Vec3 = [0.2, 0.25, 0.7];

/**
 * The camera as a pure function of beat-local time `t` and the beat length `durS` (no clock, no
 * useFrame), over the beat's own range. `orbit` sweeps slowly around the island; `pushIn` dollies
 * toward Pip; `overhead` starts high and eases down while drifting sideways. Every preset keeps the camera in front of Pip (+z) so his face stays readable.
 */
export function cameraAt(preset: CameraPreset, t: number, durS: number): CamState {
  const u = camProgress(t / Math.max(0.5, durS));
  switch (preset) {
    case 'pushIn': {
      const r = lerp(10.5, 7.5, u);
      const a = 0.12;
      return { pos: [Math.sin(a) * r, lerp(3.4, 2.6, u), Math.cos(a) * r], target: TARGET, fov: 46 };
    }
    case 'overhead': {
      const a = lerp(-0.18, 0.18, u);
      const r = 6.8;
      return { pos: [Math.sin(a) * r, lerp(6.8, 6.0, u), Math.cos(a) * r], target: [TARGET[0], TARGET[1] - 0.2, TARGET[2]], fov: 46 };
    }
    case 'orbit':
    default: {
      const a = lerp(-0.32, 0.32, u);
      const r = lerp(9, 8.2, u);
      return { pos: [Math.sin(a) * r, 3.0, Math.cos(a) * r], target: TARGET, fov: 46 };
    }
  }
}

/** Screen position (px, 1080x1920 frame) of a world point for a camera state. Pure math, no rendering. */
export function projectToScreen(cam: CamState, p: Vec3): { x: number; y: number } {
  const c = new PerspectiveCamera(cam.fov, FRAME_W / FRAME_H, 0.1, 200);
  c.position.set(...cam.pos);
  c.lookAt(new Vector3(...cam.target));
  c.updateMatrixWorld();
  c.updateProjectionMatrix();
  const v = new Vector3(...p).project(c);
  return { x: ((v.x + 1) / 2) * FRAME_W, y: ((1 - v.y) / 2) * FRAME_H };
}

/** Applies a camera state inside a ThreeCanvas (set in useLayoutEffect, as in spike A). */
export const CameraRig: React.FC<{ cam: CamState }> = ({ cam }) => {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  useLayoutEffect(() => {
    camera.position.set(...cam.pos);
    camera.fov = cam.fov;
    camera.near = 0.1;
    camera.far = 200;
    camera.lookAt(...cam.target);
    camera.updateProjectionMatrix();
  }, [camera, cam]);
  return null;
};
