import React from 'react';
import { random } from 'remotion';
import type { Palette } from '@eli5/core';
import { mixHex, type Vec3 } from '../timeline';
import { Glow, Toon } from './Toon';

/**
 * VID-04 / D-03 / D-12: low-poly island decor by id (ids match DECOR_IDS in @eli5/core and the settings
 * in config/style.yaml). Toon/basic materials, flat translucent discs instead of shadow maps, a capped
 * number of pieces. Ground pieces take a position, scale and yaw; sky pieces (cloud, tinyStar) place
 * themselves and drift with time so no beat is a frozen frame.
 */

const WOOD = '#B8774A';

export interface PieceProps {
  p: Vec3;
  s: number;
  yaw: number;
  palette: Palette;
}

/** Flat translucent disc on the ground in place of a shadow map. */
export const ContactShadow: React.FC<{ p: Vec3; r: number; o?: number; ink: string }> = ({ p, r, o = 0.14, ink }) => (
  <mesh position={[p[0], 0.012, p[2]]} rotation={[-Math.PI / 2, 0, 0]} scale={[r, r, 1]}>
    <circleGeometry args={[1, 18]} />
    <Glow color={ink} opacity={o} />
  </mesh>
);

const Base: React.FC<PieceProps & { shadow: number; children: React.ReactNode }> = ({ p, s, yaw, palette, shadow, children }) => (
  <>
    <ContactShadow p={p} r={shadow * s} ink={palette.ink} />
    <group position={p} scale={s} rotation={[0, yaw, 0]}>
      {children}
    </group>
  </>
);

export const Tree: React.FC<PieceProps> = (props) => {
  const leaf = mixHex(props.palette.ground, props.palette.ink, 0.12);
  const leaf2 = mixHex(props.palette.ground, '#FFFFFF', 0.12);
  return (
    <Base {...props} shadow={0.45}>
      <mesh position={[0, 0.25, 0]}>
        <cylinderGeometry args={[0.07, 0.1, 0.5, 6]} />
        <Toon color={WOOD} />
      </mesh>
      <mesh position={[0, 0.75, 0]}>
        <sphereGeometry args={[0.38, 12, 9]} />
        <Toon color={leaf} />
      </mesh>
      <mesh position={[0.15, 1.02, 0.05]}>
        <sphereGeometry args={[0.24, 10, 8]} />
        <Toon color={leaf2} />
      </mesh>
    </Base>
  );
};

export const Palm: React.FC<PieceProps> = (props) => {
  const frond = mixHex('#3FAE5A', props.palette.ink, 0.1);
  return (
    <Base {...props} shadow={0.4}>
      {[0, 1, 2, 3].map((i) => (
        <mesh key={i} position={[i * 0.05, 0.16 + i * 0.3, 0]} rotation={[0, 0, -0.08 - i * 0.04]}>
          <cylinderGeometry args={[0.07 - i * 0.008, 0.085 - i * 0.008, 0.32, 6]} />
          <Toon color={i % 2 ? '#B98A57' : WOOD} />
        </mesh>
      ))}
      <group position={[0.2, 1.3, 0]}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <mesh key={i} rotation={[0, (i / 6) * Math.PI * 2, 0.55]} position={[0, 0, 0]}>
            <boxGeometry args={[0.9, 0.04, 0.2]} />
            <Toon color={i % 2 ? frond : mixHex(frond, '#FFFFFF', 0.15)} />
          </mesh>
        ))}
        {[-0.08, 0.08].map((x) => (
          <mesh key={x} position={[x, -0.1, 0.05]}>
            <sphereGeometry args={[0.08, 8, 6]} />
            <Toon color="#7A4A2A" />
          </mesh>
        ))}
      </group>
    </Base>
  );
};

export const BeachUmbrella: React.FC<PieceProps> = (props) => (
  <Base {...props} shadow={0.7}>
    <mesh position={[0, 0.6, 0]} rotation={[0, 0, 0.12]}>
      <cylinderGeometry args={[0.03, 0.03, 1.2, 6]} />
      <Toon color="#F4F1EA" />
    </mesh>
    <mesh position={[0.08, 1.22, 0]} rotation={[0, 0, 0.12]}>
      <coneGeometry args={[0.75, 0.34, 8]} />
      <Toon color={props.palette.accent1} />
    </mesh>
    <mesh position={[0.4, 0.02, 0.45]} rotation={[0, 0.3, 0]}>
      <boxGeometry args={[0.55, 0.03, 0.95]} />
      <Toon color={props.palette.accent2} />
    </mesh>
  </Base>
);

export const Shell: React.FC<PieceProps> = (props) => (
  <Base {...props} shadow={0.18}>
    <mesh position={[0, 0.05, 0]} scale={[1, 0.55, 0.85]}>
      <sphereGeometry args={[0.16, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2]} />
      <Toon color={mixHex(props.palette.paper, props.palette.accent1, 0.45)} />
    </mesh>
    <mesh position={[0.25, 0.04, 0.12]} rotation={[0, 0.6, 0]} scale={[0.7, 0.7, 0.7]}>
      <coneGeometry args={[0.1, 0.22, 7]} />
      <Toon color={mixHex(props.palette.paper, props.palette.accent3, 0.5)} />
    </mesh>
  </Base>
);

export const Snowman: React.FC<PieceProps> = (props) => (
  <Base {...props} shadow={0.42}>
    {(
      [
        [0.28, 0.32],
        [0.75, 0.24],
        [1.1, 0.17],
      ] as const
    ).map(([y, r], i) => (
      <mesh key={i} position={[0, y, 0]}>
        <sphereGeometry args={[r, 14, 10]} />
        <Toon color="#FAFCFF" />
      </mesh>
    ))}
    <mesh position={[0, 1.1, 0.2]} rotation={[Math.PI / 2, 0, 0]}>
      <coneGeometry args={[0.035, 0.18, 6]} />
      <Toon color="#FF8A3D" />
    </mesh>
    {[-0.06, 0.06].map((x) => (
      <mesh key={x} position={[x, 1.16, 0.16]}>
        <sphereGeometry args={[0.022, 6, 4]} />
        <Glow color={props.palette.ink} />
      </mesh>
    ))}
    <mesh position={[0, 0.92, 0]} rotation={[Math.PI / 2, 0, 0]}>
      <torusGeometry args={[0.2, 0.045, 6, 16]} />
      <Toon color={props.palette.accent1} />
    </mesh>
  </Base>
);

export const PineSnow: React.FC<PieceProps> = (props) => {
  const pine = mixHex('#2F7D5B', props.palette.ink, 0.12);
  return (
    <Base {...props} shadow={0.45}>
      <mesh position={[0, 0.15, 0]}>
        <cylinderGeometry args={[0.06, 0.08, 0.3, 6]} />
        <Toon color={WOOD} />
      </mesh>
      {(
        [
          [0.45, 0.5],
          [0.8, 0.38],
          [1.1, 0.26],
        ] as const
      ).map(([y, r], i) => (
        <group key={i}>
          <mesh position={[0, y, 0]}>
            <coneGeometry args={[r, 0.5, 8]} />
            <Toon color={pine} />
          </mesh>
          <mesh position={[0, y + 0.14, 0]}>
            <coneGeometry args={[r * 0.55, 0.22, 8]} />
            <Toon color="#F7FBFF" />
          </mesh>
        </group>
      ))}
    </Base>
  );
};

export const IceRock: React.FC<PieceProps> = (props) => (
  <Base {...props} shadow={0.4}>
    <mesh position={[0, 0.22, 0]} scale={[1, 0.8, 0.9]}>
      <icosahedronGeometry args={[0.34, 0]} />
      <Toon color={mixHex('#CDEFFF', props.palette.sky, 0.25)} />
    </mesh>
    <mesh position={[0.3, 0.12, 0.12]} rotation={[0.3, 0.5, 0]}>
      <octahedronGeometry args={[0.17, 0]} />
      <Toon color={mixHex('#E8F8FF', props.palette.sky, 0.15)} />
    </mesh>
  </Base>
);

export const Crater: React.FC<PieceProps> = (props) => {
  const rim = mixHex(props.palette.ground, props.palette.ink, 0.22);
  return (
    <group position={props.p} scale={props.s}>
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[1, 1, 0.5]}>
        <torusGeometry args={[0.42, 0.09, 6, 18]} />
        <Toon color={rim} />
      </mesh>
      <mesh position={[0, 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.38, 18]} />
        <Glow color={mixHex(rim, props.palette.ink, 0.35)} />
      </mesh>
    </group>
  );
};

export const RockSpire: React.FC<PieceProps> = (props) => {
  const rock = mixHex('#B9A7D9', props.palette.ink, 0.15);
  return (
    <Base {...props} shadow={0.38}>
      <mesh position={[0, 0.45, 0]} rotation={[0, 0, 0.06]}>
        <coneGeometry args={[0.3, 0.95, 6]} />
        <Toon color={rock} />
      </mesh>
      <mesh position={[0.28, 0.25, 0.08]} rotation={[0, 0.4, -0.15]}>
        <coneGeometry args={[0.16, 0.5, 5]} />
        <Toon color={mixHex(rock, '#FFFFFF', 0.15)} />
      </mesh>
    </Base>
  );
};

export interface SkyProps {
  t: number;
  palette: Palette;
}

/** Slow-drifting clouds around the island (idle motion, so no beat is a frozen frame). */
export const Clouds: React.FC<SkyProps> = ({ t, palette }) => {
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

/** Little twinkling stars behind the island (space settings). */
export const TinyStars: React.FC<SkyProps> = ({ t, palette }) => (
  <>
    {Array.from({ length: 9 }, (_, i) => {
      const x = (random(`star-x-${i}`) * 2 - 1) * 8;
      const y = 1.5 + random(`star-y-${i}`) * 7;
      const z = -6 - random(`star-z-${i}`) * 5;
      const tw = 0.75 + 0.25 * Math.sin(t * 2.2 + i * 1.7);
      return (
        <mesh key={i} position={[x, y, z]} rotation={[0, t * 0.6 + i, Math.PI / 4]} scale={(0.14 + random(`star-s-${i}`) * 0.12) * tw}>
          <octahedronGeometry args={[1, 0]} />
          <Glow color={i % 3 === 0 ? palette.accent3 : '#FFFFFF'} />
        </mesh>
      );
    })}
  </>
);

/** Ground decor ids -> pieces placed by the Island's seeded layout. */
export const GROUND_DECOR: Record<string, React.FC<PieceProps>> = {
  tree: Tree,
  palm: Palm,
  beachUmbrella: BeachUmbrella,
  shell: Shell,
  snowman: Snowman,
  pineSnow: PineSnow,
  iceRock: IceRock,
  crater: Crater,
  rockSpire: RockSpire,
};

/** Sky decor ids -> self-placing, time-driven pieces. */
export const SKY_DECOR: Record<string, React.FC<SkyProps>> = {
  cloud: Clouds,
  tinyStar: TinyStars,
};
