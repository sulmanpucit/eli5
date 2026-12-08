import { z } from 'zod';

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

/** BT.709 luma of a #rrggbb colour on gamma-encoded channels (0..1). */
export function bt709Luma(hex: string): number {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`not a #rrggbb colour: ${hex}`);
  const [r, g, b] = [m[1]!, m[2]!, m[3]!].map((h) => parseInt(h, 16) / 255) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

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
