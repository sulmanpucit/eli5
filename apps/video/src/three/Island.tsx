import React from 'react';
import { random } from 'remotion';
import type { Palette, Setting } from '@eli5/core';
import { mixHex, type Vec3 } from '../timeline';
import { GROUND_DECOR, SKY_DECOR } from './decor';
import { Toon } from './Toon';

/**
 * Pip's floating island, generalized from spike A's WorldLite (D-03 rules: toon/basic materials,
 * low-poly, no shadow maps). VID-04: the ground is the palette ground tinted toward the setting (sand,
 * snow, moon rock) and the decor comes from `setting.decor` ids (three/decor.tsx), laid out with a
 * seeded jitter behind and beside Pip, never in front of his face or near the camera.
 */
export const ISLAND_R = 4.2;
/** Where Pip stands on the island (front, slightly right of centre). */
export const PIP_POS: Vec3 = [0.4, 0, 1.2];
export const PIP_HEAD: Vec3 = [PIP_POS[0], 0.95, PIP_POS[2]];

/** Earth tones for the island body (not part of the palette contract; tinted toward the palette ink). */
const SOIL = '#E3A56D';
const SOIL_DARK = '#C98552';

/** Setting ground tint (mixed into the palette ground); a setting not listed keeps the palette ground. */
const SETTING_GROUND: Record<string, { color: string; k: number; soil?: string }> = {
  beach: { color: '#F3DCA4', k: 0.8 },
  snow: { color: '#F5F9FF', k: 0.85, soil: '#B8C7DA' },
  spaceRock: { color: '#B6ACCB', k: 0.8, soil: '#8E83A8' },
};

/**
 * Ground decor slots (x, z) in preference order: behind and beside Pip (he stands at x 0.4, z 1.2 and
 * the camera is at +z), all at least 1.6 from Pip and inside the island rim.
 */
const SLOTS: ReadonlyArray<readonly [number, number, number]> = [
  [-2.7, -1.6, 1.15],
  [2.6, -1.9, 1.05],
  [-1.0, -2.8, 0.9],
  [3.3, 0.0, 0.75],
  [-3.3, 0.5, 0.8],
  [1.0, -3.0, 0.85],
];
/** D-03: at most this many ground pieces, so the canvas stays cheap on a CPU renderer. */
export const MAX_GROUND_DECOR = SLOTS.length;
const JITTER = 0.3;

export interface PlacedDecor {
  id: string;
  p: Vec3;
  s: number;
  yaw: number;
}

/**
 * Seeded layout: ground decor ids fill the slots round-robin (tree, palm, shell, tree, ...), each with a
 * small jitter in position, scale and yaw from remotion `random` keyed on the setting and palette, so the
 * same style always draws the same island. Pure.
 */
export function layoutDecor(setting: Setting, paletteId: string): PlacedDecor[] {
  const ground = setting.decor.filter((id) => GROUND_DECOR[id] !== undefined);
  if (ground.length === 0) return [];
  return SLOTS.map(([x, z, s], i) => {
    const id = ground[i % ground.length]!;
    const key = `decor-${setting.id}-${paletteId}-${i}`;
    const jx = (random(`${key}-x`) * 2 - 1) * JITTER;
    const jz = (random(`${key}-z`) * 2 - 1) * JITTER;
    return { id, p: [x + jx, 0, z + jz] as Vec3, s: s * (0.88 + random(`${key}-s`) * 0.24), yaw: random(`${key}-r`) * Math.PI * 2 };
  });
}

export const Island: React.FC<{ setting: Setting; palette: Palette; t: number }> = ({ setting, palette, t }) => {
  const tint = SETTING_GROUND[setting.id];
  const grass = tint ? mixHex(palette.ground, tint.color, tint.k) : palette.ground;
  const soilBase = tint?.soil ?? SOIL;
  const soil = mixHex(soilBase, palette.ink, 0.08);
  const soilDark = mixHex(tint?.soil ? mixHex(soilBase, palette.ink, 0.2) : SOIL_DARK, palette.ink, 0.1);
  const placed = layoutDecor(setting, palette.id);
  // Decor shades derive from the setting's ground (grey moon rock, sand, snow), not the raw palette grass.
  const decorPalette = grass === palette.ground ? palette : { ...palette, ground: grass };
  return (
    <group>
      <mesh position={[0, -0.18, 0]}>
        <cylinderGeometry args={[ISLAND_R + 0.15, ISLAND_R + 0.05, 0.36, 40]} />
        <Toon color={grass} />
      </mesh>
      <mesh position={[0, -1.6, 0]} rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[ISLAND_R + 0.05, 2.5, 32, 1]} />
        <Toon color={soil} />
      </mesh>
      <mesh position={[0, -0.42, 0]}>
        <cylinderGeometry args={[ISLAND_R + 0.1, ISLAND_R + 0.05, 0.16, 40]} />
        <Toon color={soilDark} />
      </mesh>
      {[
        [-3.2, 0.05, 1.0, 0.22],
        [1.9, 0.05, -1.2, 0.16],
        [-1.2, 0.04, 2.6, 0.12],
      ].map(([x, y, z, r], i) => (
        <mesh key={i} position={[x!, y!, z!]} scale={[1, 0.6, 1]}>
          <dodecahedronGeometry args={[r!, 0]} />
          <Toon color="#C9C3D9" flatShading />
        </mesh>
      ))}
      {placed.map((d, i) => {
        const D = GROUND_DECOR[d.id]!;
        return <D key={`${d.id}-${i}`} p={d.p} s={d.s} yaw={d.yaw} palette={decorPalette} />;
      })}
      {setting.decor.map((id) => {
        const S = SKY_DECOR[id];
        return S ? <S key={id} t={t} palette={palette} /> : null;
      })}
    </group>
  );
};
