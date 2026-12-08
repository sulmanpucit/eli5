import React from 'react';
import { DataTexture, NearestFilter, RedFormat } from 'three';

/**
 * Shared cheap materials for CPU (SwiftShader/SwANGLE) rendering, ported unchanged from the spike (D-03).
 * Toon shading = ambient + a 3-step lit band. It costs about the same as Lambert and far less than
 * MeshStandardMaterial (no GGX/PBR), and the stepped terminator reads as "lit" without shadow maps.
 */
export const TOON_GRADIENT = (() => {
  const tex = new DataTexture(new Uint8Array([110, 185, 255]), 3, 1, RedFormat);
  tex.minFilter = NearestFilter;
  tex.magFilter = NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
})();

export const Toon: React.FC<{ color: string; transparent?: boolean; opacity?: number; flatShading?: boolean }> = ({
  color,
  transparent,
  opacity,
  flatShading: _flat,
}) => (
  <meshToonMaterial
    color={color}
    gradientMap={TOON_GRADIENT}
    transparent={transparent}
    opacity={opacity ?? 1}
    depthWrite={transparent ? false : true}
  />
);

/** Unlit flat colour, for things that are light (beams, photons, sun). */
export const Glow: React.FC<{ color: string; opacity?: number }> = ({ color, opacity }) => (
  <meshBasicMaterial color={color} transparent={opacity !== undefined && opacity < 1} opacity={opacity ?? 1} depthWrite={opacity === undefined || opacity >= 1} />
);
