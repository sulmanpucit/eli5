import { describe, expect, it } from 'vitest';
import type { Clip, RenderBeat } from '@eli5/core';
import { cutawayFrames } from '../src/Eli5Short';
import { CONTENT_BOX } from '../src/paper/paper';
import { cutawayCardLayout } from '../src/scenes/Cutaway';
import { diagramArea } from '../src/scenes/LabeledDiagram';
import { miniPipBox } from '../src/scenes/MiniPip';

const OUTER = { phone: [588, 1100], window: [748, 618], polaroid: [776, 868] } as const;

describe('cutawayCardLayout (VID-03)', () => {
  for (const pos of ['top', 'middle'] as const) {
    for (const side of ['left', 'right'] as const) {
      for (const frame of ['phone', 'window', 'polaroid'] as const) {
        it(`${frame} card stays inside the content box and the diagram area (${pos} captions, Pip ${side})`, () => {
          const area = diagramArea(pos);
          const [w, h] = OUTER[frame];
          const l = cutawayCardLayout(w, h, area, side);
          expect(l.left).toBeGreaterThanOrEqual(CONTENT_BOX.x0);
          expect(l.left + l.cardW).toBeLessThanOrEqual(CONTENT_BOX.x1);
          expect(l.top - 70).toBeGreaterThanOrEqual(area.y0);
          expect(l.top + l.cardH).toBeLessThanOrEqual(area.y1);
          // Pip only peeks: the overlap with his box is under a quarter of the card.
          const pip = miniPipBox(side, area.y1);
          const ox = Math.max(0, Math.min(l.left + l.cardW, pip.left + pip.w) - Math.max(l.left, pip.left));
          const oy = Math.max(0, Math.min(l.top + l.cardH, pip.top + pip.h) - Math.max(l.top, pip.top));
          expect((ox * oy) / (l.cardW * l.cardH)).toBeLessThan(0.25);
        });
      }
    }
  }
});

describe('cutawayFrames (min(5 s, 60%) assumption)', () => {
  const beat = { startMs: 10_000, endMs: 20_000 } as RenderBeat;
  const clip: Clip = { file: 'clips/b5.mp4', width: 720, height: 540, frame: 'window', label: 'Real ocean' };

  it('uses the stock stage showMs, else min(5 s, 60%) of the beat', () => {
    expect(cutawayFrames(beat, { ...clip, showMs: 4000 }, 30, 300)).toBe(120);
    expect(cutawayFrames(beat, clip, 30, 300)).toBe(150);
    expect(cutawayFrames({ startMs: 0, endMs: 4000 } as RenderBeat, clip, 30, 120)).toBe(72);
  });

  it('leaves room for the wipe and the beat scene, and drops a card under half a second', () => {
    expect(cutawayFrames(beat, { ...clip, showMs: 5000 }, 30, 140)).toBe(140 - 13);
    expect(cutawayFrames({ startMs: 0, endMs: 600 } as RenderBeat, clip, 30, 18)).toBe(0);
  });
});
