import React from 'react';
import type { Icon as IconData } from '@eli5/core';
import { SH_DX, SH_DY, paperShadow, usePalette } from './PaletteContext';

/**
 * A cast icon as a cut-paper sticker: an ink-outlined paper disc with a hard offset shadow, and the
 * Fluent Emoji Flat body on top with an ink outline (the body is drawn once with a wide ink stroke,
 * then again without, so only the outer half of the stroke shows).
 *
 * T-03-15: this is the ONLY dangerouslySetInnerHTML in the app. It takes only `icons[castId].body`,
 * an SVG string from the Fluent Emoji Flat icon package that the pipeline looked up by a
 * regex-validated icon name. LLM text (labels, values, emphasis) is never passed here.
 */
export const Icon: React.FC<{ icon: IconData; size: number; backing?: boolean; outline?: number }> = ({ icon, size, backing = true, outline = 5 }) => {
  const pal = usePalette();
  const pad = backing ? size * 0.2 : outline * 2;
  const box = size + pad * 2;
  // Icon units per px: `outline` is the visible outline width in px (half of the stroke shows).
  const unit = icon.width / size;
  const r = box / 2 - 8;
  return (
    <svg width={box + SH_DX} height={box + SH_DY} viewBox={`0 0 ${box + SH_DX} ${box + SH_DY}`} style={{ overflow: 'visible', display: 'block' }}>
      {backing && (
        <>
          <circle cx={box / 2 + SH_DX} cy={box / 2 + SH_DY} r={r} fill={paperShadow(pal.ink)} />
          <circle cx={box / 2} cy={box / 2} r={r} fill={pal.paper} stroke={pal.ink} strokeWidth={6} />
        </>
      )}
      <g transform={`translate(${pad},${pad}) scale(${size / icon.width},${size / icon.height})`}>
        <g stroke={pal.ink} strokeWidth={outline * 2 * unit} strokeLinejoin="round" strokeLinecap="round" dangerouslySetInnerHTML={{ __html: icon.body }} />
        <g dangerouslySetInnerHTML={{ __html: icon.body }} />
      </g>
    </svg>
  );
};
