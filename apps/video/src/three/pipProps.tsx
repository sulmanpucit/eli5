import React from 'react';
import { Glow, Toon } from './Toon';

/**
 * VID-04 / D-12: Pip's per-video head props, drawn in PipLite's head group (origin about the middle of
 * his head; eyes at y 0.04 z 0.34, crown about y 0.35, antenna rising from the crown). Low-poly toon
 * meshes only (D-03). Props never cover his eyes or the antenna spark, so his face and look stay fixed
 * (D-13); their colours are fixed per prop, not taken from the palette. Ids match PIP_PROP_IDS in
 * @eli5/core; 'none' or an unknown id draws nothing.
 */
const INK = '#2E2A4F';

const PartyHat: React.FC = () => (
  <group position={[-0.2, 0.36, 0.02]} rotation={[0, 0, 0.45]}>
    <mesh position={[0, 0.15, 0]}>
      <coneGeometry args={[0.13, 0.32, 10]} />
      <Toon color="#FF6FA8" />
    </mesh>
    <mesh position={[0, 0.06, 0]}>
      <torusGeometry args={[0.1, 0.022, 6, 14]} />
      <Toon color="#FFE066" />
    </mesh>
    <mesh position={[0, 0.33, 0]}>
      <sphereGeometry args={[0.05, 8, 6]} />
      <Toon color="#FFE066" />
    </mesh>
  </group>
);

/** Swim goggles pushed up on the forehead (eyes stay visible). */
const Goggles: React.FC = () => (
  <group position={[0, 0.2, 0]}>
    <mesh rotation={[Math.PI / 2, 0, 0]} scale={[1, 0.92, 1]}>
      <torusGeometry args={[0.34, 0.022, 6, 28]} />
      <Toon color="#2B7DE9" />
    </mesh>
    {[-0.13, 0.13].map((x) => (
      <group key={x} position={[x, 0.01, 0.3]}>
        <mesh>
          <torusGeometry args={[0.075, 0.024, 6, 14]} />
          <Toon color="#2B7DE9" />
        </mesh>
        <mesh>
          <circleGeometry args={[0.07, 14]} />
          <Glow color="#BDEBFF" opacity={0.8} />
        </mesh>
      </group>
    ))}
  </group>
);

/** A detective magnifier held up beside his head. */
const Magnifier: React.FC = () => (
  <group position={[0.44, -0.02, 0.18]} rotation={[0, -0.3, -0.35]}>
    <mesh>
      <torusGeometry args={[0.11, 0.025, 6, 16]} />
      <Toon color="#C08A3E" />
    </mesh>
    <mesh>
      <circleGeometry args={[0.1, 16]} />
      <Glow color="#DFF6FF" opacity={0.55} />
    </mesh>
    <mesh position={[0, -0.21, 0]}>
      <cylinderGeometry args={[0.025, 0.03, 0.2, 6]} />
      <Toon color="#7A4A2A" />
    </mesh>
  </group>
);

/** A knitted scarf round the neck with a tail hanging at the front. */
const Scarf: React.FC = () => (
  <group position={[0, -0.24, 0]}>
    <mesh rotation={[Math.PI / 2, 0, 0]} scale={[1, 0.9, 1]}>
      <torusGeometry args={[0.39, 0.07, 8, 24]} />
      <Toon color="#E63946" />
    </mesh>
    <mesh position={[0.2, -0.16, 0.3]} rotation={[0.2, 0, 0.15]}>
      <boxGeometry args={[0.12, 0.26, 0.05]} />
      <Toon color="#E63946" />
    </mesh>
    <mesh position={[0.21, -0.27, 0.31]} rotation={[0.2, 0, 0.15]}>
      <boxGeometry args={[0.13, 0.03, 0.055]} />
      <Toon color="#FFF1E6" />
    </mesh>
  </group>
);

const Headphones: React.FC = () => (
  <group position={[0, 0.02, 0]}>
    <mesh>
      <torusGeometry args={[0.39, 0.03, 6, 20, Math.PI]} />
      <Toon color={INK} />
    </mesh>
    {[-0.39, 0.39].map((x) => (
      <mesh key={x} position={[x, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.1, 0.1, 0.08, 12]} />
        <Toon color="#FF8A3D" />
      </mesh>
    ))}
  </group>
);

/** A woolly beanie on the crown, rolled brim above the eyes. */
const Beanie: React.FC = () => (
  <group position={[0, 0.21, -0.04]}>
    <mesh scale={[1, 0.85, 0.95]}>
      <sphereGeometry args={[0.36, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
      <Toon color="#3DA5D9" />
    </mesh>
    <mesh rotation={[Math.PI / 2, 0, 0]} scale={[1, 0.95, 1]}>
      <torusGeometry args={[0.35, 0.05, 6, 24]} />
      <Toon color="#2A7FB0" />
    </mesh>
  </group>
);

const Bowtie: React.FC = () => (
  <group position={[0, -0.3, 0.37]}>
    {[-1, 1].map((s) => (
      <mesh key={s} position={[s * 0.08, 0, 0]} rotation={[0, 0, (s * Math.PI) / 2]}>
        <coneGeometry args={[0.065, 0.14, 4]} />
        <Toon color="#3D5AFE" />
      </mesh>
    ))}
    <mesh>
      <sphereGeometry args={[0.035, 8, 6]} />
      <Toon color="#2A3DB8" />
    </mesh>
  </group>
);

/** Sunglasses perched up on his head (his eyes stay visible, D-13). */
const Sunglasses: React.FC = () => (
  <group position={[0, 0.3, 0.2]} rotation={[-1.0, 0, 0]}>
    {[-0.12, 0.12].map((x) => (
      <group key={x} position={[x, 0, 0]}>
        <mesh>
          <torusGeometry args={[0.075, 0.02, 6, 14]} />
          <Toon color="#FF5D8F" />
        </mesh>
        <mesh>
          <circleGeometry args={[0.068, 14]} />
          <Glow color="#3A2E5C" opacity={0.85} />
        </mesh>
      </group>
    ))}
    <mesh>
      <boxGeometry args={[0.1, 0.02, 0.02]} />
      <Toon color="#FF5D8F" />
    </mesh>
  </group>
);

export const PIP_PROPS: Record<string, React.FC> = {
  partyHat: PartyHat,
  goggles: Goggles,
  magnifier: Magnifier,
  scarf: Scarf,
  headphones: Headphones,
  beanie: Beanie,
  bowtie: Bowtie,
  sunglasses: Sunglasses,
};

export const PipProp: React.FC<{ id: string }> = ({ id }) => {
  const P = PIP_PROPS[id];
  return P ? <P /> : null;
};
