import React from 'react';
import { random } from 'remotion';
import type { RenderBeat } from '@eli5/core';
import { life, type Vec3 } from '../timeline';
import { Glow, Toon } from './Toon';

/**
 * D-13: Pip's own colours never change with the per-video palette (he is the channel's face).
 * Values are the spike's Pocket Sky Pip.
 */
export const PIP_COLORS = Object.freeze({
  body: '#4FC1B5',
  belly: '#D8F5EF',
  ink: '#2E2A4F',
  cheek: '#FF7A5C',
  spark: '#FFC94A',
  sparkIdle: '#FFE7A8',
});

/** Wrap an angle to [-PI, PI]. */
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export interface PipMood {
  spark: number;
  squint: number;
  wave: number;
}

/**
 * Pip's reaction for a beat at beat-local time `t` (s). Every beat sparks on its emphasis cue; a
 * wrong_guess beat squints, a close beat waves (RESEARCH Pattern 3). Cue times come from the beat only.
 */
export function pipMood(beat: Pick<RenderBeat, 'role' | 'startMs' | 'endMs' | 'emphasisMs'>, t: number): PipMood {
  const durS = Math.max(0.5, (beat.endMs - beat.startMs) / 1000);
  const cue = beat.emphasisMs === null ? null : (beat.emphasisMs - beat.startMs) / 1000;
  const spark = cue === null ? 0 : life(t, cue - 0.1, cue + 1.2, 0.2, 0.4);
  const squint = beat.role === 'wrong_guess' ? life(t, 0.3, Math.max(0.6, durS - 0.4), 0.25, 0.3) : 0;
  const wave = beat.role === 'close' ? life(t, Math.max(0, durS - 2.4), durS + 1, 0.25, 0.3) : beat.role === 'hook' ? life(t, 0.1, 1.4, 0.25, 0.3) : 0;
  return { spark, squint, wave };
}

/**
 * Pip with toon materials and low-poly primitives (CPU friendly), ported from spike A.
 * Pip turns toward what he is looking at, but never more than `maxAway` radians away from the camera,
 * so his face stays readable. Blinks are seeded with remotion `random` (deterministic). `children` is a
 * head slot for a per-video prop (hat, goggles) added by later plans.
 */
export const PipLite: React.FC<{
  t: number;
  position: Vec3;
  lookAt: Vec3;
  camPos: Vec3;
  spark: number;
  squint: number;
  wave: number;
  maxAway?: number;
  children?: React.ReactNode;
}> = ({ t, position, lookAt, camPos, spark, squint, wave, maxAway = 0.85, children }) => {
  const C = PIP_COLORS;
  const dx = lookAt[0] - position[0];
  const dz = lookAt[2] - position[2];
  const dy = lookAt[1] - (position[1] + 0.7);
  const yawLook = Math.atan2(dx, dz);
  const yawCam = Math.atan2(camPos[0] - position[0], camPos[2] - position[2]);
  const diff = Math.max(-maxAway, Math.min(maxAway, wrap(yawLook - yawCam)));
  const yaw = yawCam + diff;
  const pitch = -Math.atan2(dy, Math.hypot(dx, dz)) * 0.45;
  const bob = Math.sin(t * 2.6) * 0.03;

  let blink = 0;
  let acc = 0.8;
  for (let i = 0; i < 40 && acc < t + 1; i++) {
    if (t >= acc && t < acc + 0.13) blink = 1;
    acc += 2.5 + random(`pip-blink-${i}`) * 2;
  }
  const eyeY = Math.max(0.08, 1 - Math.max(blink, squint * 0.75));
  const armWave = Math.sin(t * 12) * 0.5 * wave;

  return (
    <group position={[position[0], position[1] + bob, position[2]]} rotation={[0, yaw, 0]}>
      <mesh position={[0, 0.48, 0]} scale={[1, 1.12, 0.92]}>
        <sphereGeometry args={[0.44, 22, 16]} />
        <Toon color={C.body} />
      </mesh>
      <mesh position={[0, 0.36, 0.3]} scale={[0.75, 0.75, 0.35]}>
        <sphereGeometry args={[0.3, 16, 10]} />
        <Toon color={C.belly} />
      </mesh>
      {[-0.18, 0.18].map((x) => (
        <mesh key={x} position={[x, 0.06, 0.08]} scale={[1, 0.55, 1.3]}>
          <sphereGeometry args={[0.12, 10, 8]} />
          <Toon color={C.ink} />
        </mesh>
      ))}
      <group rotation={[pitch, 0, 0]} position={[0, 0.62, 0]}>
        {[-0.15, 0.15].map((x) => (
          <group key={x} position={[x, 0.04, 0.34]} scale={[1, eyeY, 1]}>
            <mesh>
              <sphereGeometry args={[0.105, 14, 10]} />
              <Glow color="#ffffff" />
            </mesh>
            <mesh position={[0, 0.0, 0.07]}>
              <sphereGeometry args={[0.052, 10, 8]} />
              <Glow color={C.ink} />
            </mesh>
            <mesh position={[0.02, 0.025, 0.11]}>
              <sphereGeometry args={[0.016, 6, 4]} />
              <Glow color="#ffffff" />
            </mesh>
          </group>
        ))}
        <mesh position={[0, -0.13, 0.37]} rotation={[0.25, 0, Math.PI]}>
          <torusGeometry args={[0.07, 0.02, 6, 12, Math.PI]} />
          <Glow color={C.ink} />
        </mesh>
        {[-0.25, 0.25].map((x) => (
          <mesh key={x} position={[x, -0.07, 0.3]} scale={[1, 0.6, 0.4]}>
            <sphereGeometry args={[0.05, 8, 6]} />
            <Glow color={C.cheek} opacity={0.6} />
          </mesh>
        ))}
        <mesh position={[0.05, 0.42, -0.02]} rotation={[0, 0, -0.25]}>
          <cylinderGeometry args={[0.018, 0.018, 0.34, 6]} />
          <Glow color={C.ink} />
        </mesh>
        <mesh position={[0.1, 0.6, -0.02]} rotation={[0, t * 2, Math.PI / 4]} scale={0.09 * (1 + spark * 0.8)}>
          <octahedronGeometry args={[1, 0]} />
          <Toon color={spark > 0.05 ? C.spark : C.sparkIdle} flatShading />
        </mesh>
        {spark > 0.05 && (
          <mesh position={[0.1, 0.6, -0.02]} scale={0.22 * spark}>
            <sphereGeometry args={[1, 10, 8]} />
            <Glow color={C.spark} opacity={0.35} />
          </mesh>
        )}
        {children}
      </group>
      <mesh position={[-0.46, 0.45, 0.02]} rotation={[0, 0, 0.5]}>
        <capsuleGeometry args={[0.07, 0.2, 4, 8]} />
        <Toon color={C.body} />
      </mesh>
      <group position={[0.42, 0.52, 0.02]} rotation={[0, 0, -0.5 - wave * 1.8 + armWave]}>
        <mesh position={[0, -0.14, 0]}>
          <capsuleGeometry args={[0.07, 0.2, 4, 8]} />
          <Toon color={C.body} />
        </mesh>
      </group>
      {/* fake contact shadow (no shadow maps, D-03) */}
      <mesh position={[0, 0.012, 0.02]} rotation={[-Math.PI / 2, 0, 0]} scale={[0.5, 0.42, 1]}>
        <circleGeometry args={[1, 20]} />
        <Glow color={C.ink} opacity={0.16} />
      </mesh>
    </group>
  );
};
