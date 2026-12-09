import { describe, expect, it } from 'vitest';
import { DEFAULT_STYLE, ResolvedStyleSchema, STYLE_HISTORY, StyleCatalogSchema, pickStyle, tagScore, type StyleSeed } from '../src/index.js';

const pal = (id: string) => ({ ...DEFAULT_STYLE.palette, id });
const CATALOG = StyleCatalogSchema.parse({
  palettes: ['meadowDay', 'beachNoon', 'snowMorning', 'sunsetCoral', 'mintLab', 'lavenderDusk'].map(pal),
  captionStyles: ['color', 'pill', 'underline', 'pop'],
  captionPositions: ['top', 'middle'],
  settings: [
    { id: 'meadow', tags: ['plants', 'animals', 'food', 'body'], decor: ['tree', 'cloud'] },
    { id: 'beach', tags: ['ocean', 'sea', 'salt', 'water', 'fish', 'waves', 'sand'], decor: ['palm', 'beachUmbrella', 'shell', 'cloud'] },
    { id: 'snow', tags: ['cold', 'ice', 'winter', 'snow', 'freeze'], decor: ['snowman', 'pineSnow', 'iceRock'] },
    { id: 'spaceRock', tags: ['space', 'planet', 'star', 'moon', 'sun', 'sky', 'gravity'], decor: ['crater', 'rockSpire', 'tinyStar'] },
  ],
  props: [
    { id: 'partyHat', tags: ['birthday'] },
    { id: 'goggles', tags: ['swim', 'ocean'] },
    { id: 'magnifier', tags: ['tiny'] },
    { id: 'scarf', tags: ['cold'] },
    { id: 'headphones', tags: ['sound'] },
    { id: 'beanie', tags: ['sleep'] },
    { id: 'bowtie', tags: ['history'] },
    { id: 'sunglasses', tags: ['sun'] },
  ],
  cameraStyles: ['orbit', 'pushIn', 'overhead'],
});

const NEUTRAL = { question: 'Why do we yawn?', category: 'everyday' };
const triple = (s: StyleSeed) => `${s.paletteId}|${s.settingId}|${s.captionStyle}`;

describe('pickStyle (VID-04, D-13, D-14)', () => {
  it('returns a valid ResolvedStyle whose palette and setting match the seed ids', () => {
    const s = pickStyle(CATALOG, [], NEUTRAL, 'j1');
    expect(ResolvedStyleSchema.safeParse(s).success).toBe(true);
    expect(s.palette.id).toBe(s.seed.paletteId);
    expect(s.setting.id).toBe(s.seed.settingId);
  });

  it('is deterministic for a seed and history', () => {
    const h = [pickStyle(CATALOG, [], NEUTRAL, 'a').seed];
    expect(pickStyle(CATALOG, h, NEUTRAL, 'b')).toEqual(pickStyle(CATALOG, h, NEUTRAL, 'b'));
  });

  it('50 sequential jobs: palette, setting and caption style never repeat back to back, no triple within 5', () => {
    const history: StyleSeed[] = [];
    const topics = [NEUTRAL, { question: 'Why is the ocean salty?', category: 'science-nature' }, { question: 'How do planets orbit?', category: 'science-nature' }];
    for (let i = 0; i < 50; i++) {
      const s = pickStyle(CATALOG, history, topics[i % 3]!, `j_${i}`).seed;
      const prev = history[0];
      if (prev) {
        expect(s.paletteId).not.toBe(prev.paletteId);
        expect(s.settingId).not.toBe(prev.settingId);
        expect(s.captionStyle).not.toBe(prev.captionStyle);
        expect(s.propId).not.toBe(prev.propId);
      }
      expect(history.slice(0, STYLE_HISTORY).map(triple)).not.toContain(triple(s));
      history.unshift(s);
    }
    // The pools are all used over 50 jobs.
    expect(new Set(history.map((h) => h.paletteId)).size).toBe(6);
    expect(new Set(history.map((h) => h.captionStyle)).size).toBe(4);
    expect(new Set(history.map((h) => h.cameraStyle)).size).toBe(3);
    expect(new Set(history.map((h) => h.propId)).size).toBeGreaterThanOrEqual(6);
  });

  it('matches the setting to the topic: ocean -> beach, planets -> spaceRock, ice -> snow', () => {
    expect(pickStyle(CATALOG, [], { question: 'Why is the ocean salty?', category: 'science' }, 's1').seed.settingId).toBe('beach');
    expect(pickStyle(CATALOG, [], { question: 'Why do planets spin?', category: 'science' }, 's2').seed.settingId).toBe('spaceRock');
    expect(pickStyle(CATALOG, [], { question: 'Why does ice float?', category: 'science' }, 's3').seed.settingId).toBe('snow');
    // Matched props too (ocean -> goggles).
    expect(pickStyle(CATALOG, [], { question: 'Why is the ocean salty?', category: 'science' }, 's1').seed.propId).toBe('goggles');
  });

  it('does not pick beach back to back even for an ocean topic (hard rule beats topic match)', () => {
    const prev = pickStyle(CATALOG, [], { question: 'Why is the ocean salty?', category: 'science' }, 's1').seed;
    expect(pickStyle(CATALOG, [prev], { question: 'Why is the sea blue?', category: 'science' }, 's2').seed.settingId).not.toBe('beach');
  });

  it('relaxes the 5-job triple rule when the pool is exhausted instead of throwing', () => {
    const tiny = StyleCatalogSchema.parse({ ...CATALOG, palettes: [pal('only')], settings: [CATALOG.settings[0]], captionStyles: ['color'] });
    const h: StyleSeed[] = [];
    for (let i = 0; i < 6; i++) h.unshift(pickStyle(tiny, h, NEUTRAL, `t${i}`).seed);
    expect(h.every((s) => s.paletteId === 'only' && s.settingId === 'meadow')).toBe(true);
  });

  it('spreads looks across seeds', () => {
    const seen = new Set(Array.from({ length: 40 }, (_, i) => triple(pickStyle(CATALOG, [], NEUTRAL, `seed-${i}`).seed)));
    expect(seen.size).toBeGreaterThan(15);
  });

  it('tagScore matches plurals and 4+ letter prefixes', () => {
    expect(tagScore(['salt'], ['salty'])).toBe(1);
    expect(tagScore(['planet'], ['planets'])).toBe(1);
    expect(tagScore(['sun'], ['sunday'])).toBe(0);
  });
});
