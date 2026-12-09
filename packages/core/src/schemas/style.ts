import { z } from 'zod';
import { bt709Luma, contrastRatio } from '../style/contrast.js';

/**
 * VID-04 / RESEARCH Pattern 5: the per-video look. 03-07 picks and records a ResolvedStyle in
 * job_variations.style; until then (and whenever the record is missing or invalid) DEFAULT_STYLE is used.
 */
const Id = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/);
export const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'must be a #rrggbb colour');

export const CaptionStyleSchema = z.enum(['color', 'pill', 'underline', 'pop']);
export type CaptionStyle = z.infer<typeof CaptionStyleSchema>;

export const StyleSeedSchema = z.object({
  paletteId: Id,
  captionStyle: CaptionStyleSchema,
  captionPosition: z.enum(['top', 'middle']),
  settingId: Id,
  propId: Id,
  cameraStyle: z.enum(['orbit', 'pushIn', 'overhead']),
  pipSide: z.enum(['left', 'right']),
  diagramLayout: z.enum(['A', 'B']),
});
export type StyleSeed = z.infer<typeof StyleSeedSchema>;

export const PaletteSchema = z.object({
  id: Id,
  bg: HexColorSchema,
  bgAlt: HexColorSchema,
  sky: HexColorSchema,
  ground: HexColorSchema,
  ink: HexColorSchema,
  paper: HexColorSchema,
  accent1: HexColorSchema,
  accent2: HexColorSchema,
  accent3: HexColorSchema,
  captionText: HexColorSchema,
  captionStroke: HexColorSchema,
  captionHi: HexColorSchema,
  pillBg: HexColorSchema,
});
export type Palette = z.infer<typeof PaletteSchema>;

export const SettingSchema = z.object({
  id: Id,
  tags: z.array(z.string()),
  decor: z.array(z.string()),
});
export type Setting = z.infer<typeof SettingSchema>;

export const ResolvedStyleSchema = z.object({
  seed: StyleSeedSchema,
  palette: PaletteSchema,
  setting: SettingSchema,
});
export type ResolvedStyle = z.infer<typeof ResolvedStyleSchema>;

/** Pitfall 1: bg and sky must have at least this BT.709 luma so no palette trips blackdetect. */
export const MIN_BG_LUMA = 0.12;

/** D-16 contrast floors (WCAG 2.x ratios). Captions are 84 px bold ("large text"), hence 3.0 for the highlight. */
export const CONTRAST_RULES = Object.freeze({ text: 4.5, highlight: 3.0, backingVsScene: 3.0, ink: 4.5 });

/**
 * Island decor ids the video app can draw (apps/video/src/three/decor.tsx). A setting naming any other
 * id fails config load instead of silently rendering nothing.
 */
export const DECOR_IDS = [
  'tree',
  'cloud',
  'palm',
  'beachUmbrella',
  'shell',
  'snowman',
  'pineSnow',
  'iceRock',
  'crater',
  'rockSpire',
  'tinyStar',
] as const;

/** Pip head props the video app can draw (apps/video/src/three/pipProps.tsx); 'none' draws nothing. */
export const PIP_PROP_IDS = ['none', 'partyHat', 'goggles', 'magnifier', 'scarf', 'headphones', 'beanie', 'bowtie', 'sunglasses'] as const;

/**
 * D-12 / D-15: the style pools (config/style.yaml). The superRefine is the D-16 contrast rule plus the
 * Pitfall 1 luma floor, one issue per failing palette x caption style, with paths like
 * ['palettes', i, 'captionText'] so the ConfigError names the file and the palette.
 */
export const StyleCatalogSchema = z
  .object({
    palettes: z.array(PaletteSchema).min(1),
    captionStyles: z.array(CaptionStyleSchema).min(1),
    captionPositions: z.array(StyleSeedSchema.shape.captionPosition).min(1),
    settings: z
      .array(SettingSchema.extend({ decor: z.array(z.enum(DECOR_IDS)).min(1) }))
      .min(1),
    props: z.array(z.object({ id: z.enum(PIP_PROP_IDS), tags: z.array(z.string()) })).min(1),
    cameraStyles: z.array(StyleSeedSchema.shape.cameraStyle).min(1),
  })
  .superRefine((cat, ctx) => {
    const unique = (key: 'palettes' | 'settings' | 'props', ids: string[]) => {
      ids.forEach((id, i) => {
        if (ids.indexOf(id) !== i) ctx.addIssue({ code: 'custom', path: [key, i, 'id'], message: `duplicate id ${id}` });
      });
    };
    unique('palettes', cat.palettes.map((p) => p.id));
    unique('settings', cat.settings.map((s) => s.id));
    unique('props', cat.props.map((p) => p.id));

    cat.palettes.forEach((p, i) => {
      const fail = (field: keyof Palette, message: string) => ctx.addIssue({ code: 'custom', path: ['palettes', i, field], message: `${p.id}: ${message}` });
      for (const field of ['bg', 'sky'] as const) {
        if (bt709Luma(p[field]) < MIN_BG_LUMA) fail(field, `${field} luma ${bt709Luma(p[field]).toFixed(3)} < ${MIN_BG_LUMA} (blackdetect)`);
      }
      if (contrastRatio(p.ink, p.paper) < CONTRAST_RULES.ink) fail('ink', `ink vs paper ${contrastRatio(p.ink, p.paper).toFixed(2)} < ${CONTRAST_RULES.ink}`);
      // Every caption style keeps the captionStroke outline on every word; pill adds pillBg behind the active word.
      const backings = new Set<'captionStroke' | 'pillBg'>(['captionStroke']);
      if (cat.captionStyles.includes('pill')) backings.add('pillBg');
      for (const b of backings) {
        const style = b === 'pillBg' ? 'pill' : 'outline';
        const textC = contrastRatio(p.captionText, p[b]);
        if (textC < CONTRAST_RULES.text) fail('captionText', `${style}: captionText vs ${b} ${textC.toFixed(2)} < ${CONTRAST_RULES.text}`);
        const hiC = contrastRatio(p.captionHi, p[b]);
        if (hiC < CONTRAST_RULES.highlight) fail('captionHi', `${style}: captionHi vs ${b} ${hiC.toFixed(2)} < ${CONTRAST_RULES.highlight}`);
        for (const scene of ['sky', 'bg'] as const) {
          const c = contrastRatio(p[b], p[scene]);
          if (c < CONTRAST_RULES.backingVsScene) fail(b, `${style}: ${b} vs ${scene} ${c.toFixed(2)} < ${CONTRAST_RULES.backingVsScene}`);
        }
      }
    });
  });
export type StyleCatalog = z.infer<typeof StyleCatalogSchema>;

/** A light meadow look: used until 03-07 records a picked style, and as the fallback for a bad record. */
export const DEFAULT_STYLE: ResolvedStyle = Object.freeze({
  seed: {
    paletteId: 'meadow',
    captionStyle: 'color',
    captionPosition: 'middle',
    settingId: 'meadow',
    propId: 'none',
    cameraStyle: 'orbit',
    pipSide: 'left',
    diagramLayout: 'A',
  },
  palette: {
    id: 'meadow',
    bg: '#CDEBC0',
    bgAlt: '#E9F5DC',
    sky: '#A9DDF3',
    ground: '#7CC46B',
    ink: '#23324A',
    paper: '#FFF9EC',
    accent1: '#FF8A3D',
    accent2: '#3DA5D9',
    accent3: '#F6C945',
    captionText: '#FFFFFF',
    captionStroke: '#1B2436',
    captionHi: '#FFD23F',
    pillBg: '#1B2436',
  },
  setting: { id: 'meadow', tags: ['grass', 'outdoors', 'nature'], decor: ['tree', 'cloud'] },
}) as ResolvedStyle;
