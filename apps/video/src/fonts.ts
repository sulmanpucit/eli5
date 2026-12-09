import { loadFont } from '@remotion/fonts';
import { staticFile } from 'remotion';

/**
 * Pitfall 8: fonts are bundled locally (SIL OFL Inter 4.1 in public/fonts) and loaded through
 * staticFile, never from the network. loadFont wraps delayRender/continueRender itself, so
 * frames are not captured until the faces are ready.
 */
export const FONT_FAMILY = 'Inter';

let loaded: Promise<void> | null = null;

export function loadFonts(): Promise<void> {
  loaded ??= Promise.all([
    loadFont({ family: FONT_FAMILY, url: staticFile('fonts/Inter-Black.woff2'), weight: '900' }),
    loadFont({ family: FONT_FAMILY, url: staticFile('fonts/Inter-Bold.woff2'), weight: '700' }),
  ]).then(() => undefined);
  return loaded;
}

/**
 * Extra word spacing (px) for text drawn with a centered WebkitTextStroke of `strokePx`. Half the
 * stroke spills past each glyph edge, so two neighbouring words lose a whole stroke width of their
 * space and read as one ("throughall"). Adding back about that much keeps a visible gap. Shared by
 * the captions, the title card and the cover (03-08 first fixed it on the cover as 0.14em at size/6).
 */
export function strokeWordSpacing(strokePx: number): number {
  return Math.round(strokePx * 0.85);
}
