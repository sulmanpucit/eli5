import React, { useMemo } from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { activePage, toCaptionPages, type Caption, type CaptionPaging, type CaptionStyle, type Palette, type StyleSeed } from '@eli5/core';
import { FONT_FAMILY, strokeWordSpacing } from '../fonts';

// VID-06: activePage and LAST_PAGE_HOLD_MS live in @eli5/core, and the paging comes from props
// (WR-10), so the QA coverage check uses exactly the rule this component draws with.

/**
 * D-03 / Pitfall 8 (spike Captions.tsx technique): a solid captionStroke outline drawn under the fill
 * with paint-order, instead of a soft text-shadow. No extra raster pass on a CPU renderer, and every
 * word has a backing that passes the contrast rule against both bg and the 3D sky.
 */
export const STROKE_PX = 14;
export const FONT_PX = 84;

/** Caption block top (px) per style.seed.captionPosition. */
const TOP: Record<StyleSeed['captionPosition'], number> = { top: 270, middle: 1150 };

/** pop: the active word grows to this scale over POP_MS (transform only, so the line never reflows). */
export const POP_SCALE = 1.12;
const POP_MS = 90;

/**
 * pop: a scaled word spills (scale - 1) / 2 of its width past each side, which ran into the
 * neighbours on longer words ("don'tbounce"). Every pop word (active or not, so nothing reflows when
 * the highlight moves) gets POP_RESERVE_PX of side margin, so two neighbours are 2 * POP_RESERVE_PX
 * further apart than in the other styles, and the scale is capped per word so the spill on each side
 * is at most POP_SPILL_PX. The normal gap left after the stroke is about 18 px, so at least
 * 2 * 7 + 18 - 20 = 12 px stays visible next to the active word. Width is estimated from the character
 * count at 0.7em per character, an upper bound for Inter Black, so the cap errs on the safe side.
 */
export const POP_RESERVE_PX = 7;
export const POP_SPILL_PX = 20;

export function popScale(word: string): number {
  const estWidth = Math.max(1, word.length) * 0.7 * FONT_PX;
  return Math.min(POP_SCALE, 1 + (2 * POP_SPILL_PX) / estWidth);
}

export interface CaptionPageProps {
  captions: Caption[];
  paging: CaptionPaging;
  palette: Palette;
  position: StyleSeed['captionPosition'];
  /** D-13: how the active word is marked. Every word on the page is always drawn, whatever the style. */
  captionStyle?: CaptionStyle;
  /** Nothing is drawn before this time (WR-03: the title card carries the hook until then). */
  hiddenUntilMs: number;
}

/** Splits a caption token into its leading whitespace and the word (tokens carry the leading space). */
function splitLead(text: string): [string, string] {
  const m = /^(\s*)([\s\S]*)$/.exec(text)!;
  return [m[1]!, m[2]!];
}

/**
 * One word. The stroke backing is on every word in every style; the highlight differs:
 *  - 'color': the active word in captionHi.
 *  - 'pill': a pillBg rounded pill behind the active word (box-shadow spread, no layout change).
 *  - 'underline': a thick captionHi bar (with a stroke edge) under the active word.
 *  - 'pop': the active word in captionHi, scaled up about 1.12.
 */
const Word: React.FC<{ text: string; active: boolean; sinceMs: number; palette: Palette; captionStyle: CaptionStyle }> = ({
  text,
  active,
  sinceMs,
  palette,
  captionStyle,
}) => {
  const [lead, word] = splitLead(text);
  const base: React.CSSProperties = {
    color: palette.captionText,
    WebkitTextStroke: `${STROKE_PX}px ${palette.captionStroke}`,
    paintOrder: 'stroke fill',
  };
  let style: React.CSSProperties = base;
  let bar: React.ReactNode = null;
  if (captionStyle === 'color') {
    style = { ...base, color: active ? palette.captionHi : palette.captionText };
  } else if (captionStyle === 'pill') {
    style = active
      ? { ...base, background: palette.pillBg, borderRadius: 26, boxShadow: `0 0 0 12px ${palette.pillBg}` }
      : base;
  } else if (captionStyle === 'underline') {
    style = { ...base, position: 'relative' };
    if (active) {
      bar = (
        <span
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: -4,
            height: 16,
            borderRadius: 8,
            background: palette.captionHi,
            boxShadow: `0 0 0 5px ${palette.captionStroke}`,
          }}
        />
      );
    }
  } else if (captionStyle === 'pop') {
    const k = active ? Math.min(1, Math.max(0, sinceMs / POP_MS)) : 0;
    style = {
      ...base,
      display: 'inline-block',
      marginInline: POP_RESERVE_PX,
      color: active ? palette.captionHi : palette.captionText,
      transform: `scale(${1 + (popScale(word) - 1) * k})`,
      transformOrigin: '50% 60%',
    };
  }
  return (
    <>
      {lead}
      <span style={style}>
        {word}
        {bar}
      </span>
    </>
  );
};

/**
 * D-22 / VID-01 / VID-04: caption pages (paging from props) with the active word highlighted in the
 * style's captionStyle. Driven only by Caption[] word timings and the current frame (deterministic).
 */
export const CaptionPage: React.FC<CaptionPageProps> = ({ captions, paging, palette, position, captionStyle = 'color', hiddenUntilMs }) => {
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
            fontSize: FONT_PX,
            lineHeight: 1.15,
            whiteSpace: 'pre-wrap',
            // The centered stroke spills into the spaces; add it back so words (and the active
            // word's highlight) never touch their neighbours.
            wordSpacing: strokeWordSpacing(STROKE_PX),
          }}
        >
          {page.tokens.map((t, i) => (
            <Word
              key={`${page.startMs}-${i}`}
              text={t.text}
              active={ms >= t.fromMs && ms < t.toMs}
              sinceMs={ms - t.fromMs}
              palette={palette}
              captionStyle={captionStyle}
            />
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
};
