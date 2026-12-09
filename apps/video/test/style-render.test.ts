import { describe, expect, it } from 'vitest';
import { DECOR_IDS, PIP_PROP_IDS } from '@eli5/core';
import { cameraAt } from '../src/three/CameraRig';
import { GROUND_DECOR, SKY_DECOR } from '../src/three/decor';
import { ISLAND_R, MAX_GROUND_DECOR, PIP_POS, layoutDecor } from '../src/three/Island';
import { PIP_PROPS } from '../src/three/pipProps';

describe('style pools have a renderer for every id (VID-04, no silently dropped decor or prop)', () => {
  it('every DECOR_ID is a ground or sky piece, and nothing else is registered', () => {
    const drawn = [...Object.keys(GROUND_DECOR), ...Object.keys(SKY_DECOR)].sort();
    expect(drawn).toEqual([...DECOR_IDS].sort());
  });

  it('every PIP_PROP_ID except none has a mesh', () => {
    expect(Object.keys(PIP_PROPS).sort()).toEqual(PIP_PROP_IDS.filter((p) => p !== 'none').sort());
  });
});

describe('layoutDecor (D-03: seeded, behind/beside Pip, capped)', () => {
  const beach = { id: 'beach', tags: [], decor: ['palm', 'beachUmbrella', 'shell', 'cloud'] };

  it('is deterministic, capped, and only places ground ids', () => {
    const a = layoutDecor(beach, 'beachNoon');
    expect(layoutDecor(beach, 'beachNoon')).toEqual(a);
    expect(a.length).toBe(MAX_GROUND_DECOR);
    expect(new Set(a.map((d) => d.id))).toEqual(new Set(['palm', 'beachUmbrella', 'shell']));
  });

  it('keeps every piece on the island, clear of Pip and off the camera side', () => {
    for (const pal of ['a', 'b', 'c', 'd']) {
      for (const d of layoutDecor(beach, pal)) {
        expect(Math.hypot(d.p[0], d.p[2])).toBeLessThan(ISLAND_R - 0.3);
        expect(Math.hypot(d.p[0] - PIP_POS[0], d.p[2] - PIP_POS[2])).toBeGreaterThan(1.5);
        expect(d.p[2]).toBeLessThan(PIP_POS[2]);
      }
    }
  });

  it('draws nothing on the ground for a sky-only setting', () => {
    expect(layoutDecor({ id: 'x', tags: [], decor: ['cloud'] }, 'p')).toEqual([]);
  });
});

describe('camera presets (never frozen at the beat end)', () => {
  it.each(['orbit', 'pushIn', 'overhead'] as const)('%s still moves in the last 0.2 s of a beat', (preset) => {
    const a = cameraAt(preset, 5.8, 6);
    const b = cameraAt(preset, 6.0, 6);
    expect(Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1], a.pos[2] - b.pos[2])).toBeGreaterThan(0.005);
  });
});
