import React from 'react';
import type { Palette, Setting } from '@eli5/core';
import { mixHex, type Vec3 } from '../timeline';
import { Glow, Toon } from './Toon';

/**
 * Pip's floating island, generalized from spike A's WorldLite (D-03 rules: toon/basic materials,
 * low-poly, no shadow maps). The ground colour comes from the palette and the decor from
 * `setting.decor` ids; unknown ids are skipped so later plans can add decor by id (palm, rock, ...).
 */
export const ISLAND_R = 4.2;
/** Where Pip stands on the island (front, slightly right of centre). */
export const PIP_POS: Vec3 = [0.4, 0, 1.2];
export const PIP_HEAD: Vec3 = [PIP_POS[0], 0.95, PIP_POS[2]];

/** Earth tones for the island body (not part of the palette contract; tinted toward the palette ink). */
const SOIL = '#E3A56D';
const SOIL_DARK = '#C98552';
const WOOD = '#B8774A';

/** Flat translucent disc on the ground in place of a shadow map. */
export const ContactShadow: React.FC<{ p: Vec3; r: number; o?: number; ink: string }> = ({ p, r, o = 0.14, ink }) => (
  <mesh position={[p[0], 0.012, p[2]]} rotation={[-Math.PI / 2, 0, 0]} scale={[r, r, 1]}>
    <circleGeometry args={[1, 18]} />
    <Glow color={ink} opacity={o} />
  </mesh>
);

export const Tree: React.FC<{ p: Vec3; s?: number; color: string; ink: string }> = ({ p, s = 1, color, ink }) => (
  <group position={p} scale={s}>
    <mesh position={[0, 0.25, 0]}>
      <cylinderGeometry args={[0.07, 0.1, 0.5, 6]} />
      <Toon color={WOOD} />
    </mesh>
    <mesh position={[0, 0.75, 0]}>
      <sphereGeometry args={[0.38, 12, 9]} />
      <Toon color={color} />
    </mesh>
    <mesh position={[0.15, 1.02, 0.05]}>
      <sphereGeometry args={[0.24, 10, 8]} />
      <Toon color={color} />
    </mesh>
    <mesh position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[0.45, 0.45, 1]}>
      <circleGeometry args={[1, 14]} />
      <Glow color={ink} opacity={0.13} />
    </mesh>
  </group>
);

export const Cloud: React.FC<{ p: Vec3; s: number; color?: string }> = ({ p, s, color = '#FFFFFF' }) => (
  <group position={p} scale={s}>
    {(
      [
        [0, 0, 0, 1],
        [0.9, -0.15, 0.1, 0.75],
        [-0.9, -0.2, 0, 0.7],
        [0.35, 0.45, -0.1, 0.65],
      ] as const
    ).map(([x, y, z, r], i) => (
      <mesh key={i} position={[x, y, z]}>
        <sphereGeometry args={[r, 12, 8]} />
        <Toon color={color} />
      </mesh>
    ))}
  </group>
);

interface DecorProps {
  t: number;
  palette: Palette;
}

/** Trees placed behind and beside Pip (never in front of his face). */
const Trees: React.FC<DecorProps> = ({ palette }) => {
  const leaf = mixHex(palette.ground, palette.ink, 0.12);
  const leaf2 = mixHex(palette.ground, '#FFFFFF', 0.12);
  return (
    <>
      <Tree p={[-2.7, 0, -1.6]} s={1.2} color={leaf} ink={palette.ink} />
      <Tree p={[-1.0, 0, -2.8]} s={0.9} color={leaf2} ink={palette.ink} />
      <Tree p={[2.6, 0, -1.9]} s={1.05} color={leaf} ink={palette.ink} />
      <Tree p={[3.3, 0, 0.0]} s={0.7} color={leaf2} ink={palette.ink} />
    </>
  );
};

/** Slow-drifting clouds around the island (idle motion, so no beat is a frozen frame). */
const Clouds: React.FC<DecorProps> = ({ t, palette }) => {
  const c = mixHex('#FFFFFF', palette.sky, 0.08);
  return (
    <>
      <Cloud p={[-7 + Math.sin(t * 0.25) * 0.8, 4.5, -8]} s={1.3} color={c} />
      <Cloud p={[6.5 + Math.sin(t * 0.2 + 1) * 0.8, 7.0, -10]} s={1.6} color={c} />
      <Cloud p={[-6.5 + Math.sin(t * 0.18 + 2) * 0.5, -2.5, -6]} s={1.1} color={c} />
      <Cloud p={[6.5 + Math.sin(t * 0.22 + 3) * 0.5, -3.5, -4]} s={1.0} color={c} />
    </>
  );
};

/** Decor id -> component. Later plans register more ids (palm, rock, snowman, crater, ...). */
export const DECOR: Record<string, React.FC<DecorProps>> = {
  tree: Trees,
  cloud: Clouds,
};

export const Island: React.FC<{ setting: Setting; palette: Palette; t: number }> = ({ setting, palette, t }) => {
  const grass = palette.ground;
  const soil = mixHex(SOIL, palette.ink, 0.08);
  const soilDark = mixHex(SOIL_DARK, palette.ink, 0.1);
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
      {setting.decor.map((id) => {
        const D = DECOR[id];
        return D ? <D key={id} t={t} palette={palette} /> : null;
      })}
    </group>
  );
};
