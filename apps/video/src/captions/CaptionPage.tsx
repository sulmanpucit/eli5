import React, { useMemo } from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { activePage, toCaptionPages, type Caption, type CaptionPaging, type Palette, type StyleSeed } from '@eli5/core';
import { FONT_FAMILY } from '../fonts';

// VID-06: activePage and LAST_PAGE_HOLD_MS live in @eli5/core, and the paging comes from props
// (WR-10), so the QA coverage check uses exactly the rule this component draws with.

/**
 * D-03 / Pitfall 8 (spike Captions.tsx technique): a solid captionStroke outline drawn under the fill
 * with paint-order, instead of a soft text-shadow. No extra raster pass on a CPU renderer, and every
 * word has a backing that passes the contrast rule against both bg and the 3D sky.
 */
const STROKE_PX = 14;

/** Caption block top (px) per style.seed.captionPosition. */
const TOP: Record<StyleSeed['captionPosition'], number> = { top: 270, middle: 1150 };

export interface CaptionPageProps {
  captions: Caption[];
  paging: CaptionPaging;
  palette: Palette;
  position: StyleSeed['captionPosition'];
  /** Nothing is drawn before this time (WR-03: the title card carries the hook until then). */
  hiddenUntilMs: number;
}

/**
 * D-22 / VID-01: caption pages (paging from props) with the active word highlighted in captionHi.
 * Driven only by Caption[] word timings and the current frame (deterministic).
 */
export const CaptionPage: React.FC<CaptionPageProps> = ({ captions, paging, palette, position, hiddenUntilMs }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const ms = (frame / fps) * 1000;

  const pages = useMemo(() => toCaptionPages(captions, paging), [captions, paging]);
  if (ms < hiddenUntilMs) return null;
  const page = activePage(pages, ms);
  if (!page) return null;

  return (
    <AbsoluteFill>
      <div
        style={{
          position: 'absolute',
          top: TOP[position],
          left: 0,
          right: 0,
          padding: '0 120px',
          display: 'flex',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            maxWidth: 840,
            textAlign: 'center',
            fontFamily: FONT_FAMILY,
            fontWeight: 900,
            fontSize: 84,
            lineHeight: 1.15,
            whiteSpace: 'pre-wrap',
          }}
        >
          {page.tokens.map((t, i) => (
            <span
              key={`${page.startMs}-${i}`}
              style={{
                // captionStyle 'color': the active word in captionHi, the rest in captionText.
                color: ms >= t.fromMs && ms < t.toMs ? palette.captionHi : palette.captionText,
                WebkitTextStroke: `${STROKE_PX}px ${palette.captionStroke}`,
                paintOrder: 'stroke fill',
              }}
            >
              {t.text}
            </span>
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
};
