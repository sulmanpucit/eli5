import React from 'react';

/**
 * Spike A lighting rig (WorldLite L521-526): hemisphere ambient, one strong warm key, one cool fill.
 * No shadows anywhere (D-03): contact-shadow discs stand in for shadow maps.
 */
export const Lights: React.FC<{ keyPos?: [number, number, number] }> = ({ keyPos = [2.5, 6, 9] }) => (
  <>
    <hemisphereLight args={['#FFF6E8', '#D9B48F', 1.25]} />
    <directionalLight position={keyPos} intensity={2.4} color="#FFF1D6" />
    <directionalLight position={[6, 3, -6]} intensity={0.45} color="#BFD8FF" />
  </>
);
