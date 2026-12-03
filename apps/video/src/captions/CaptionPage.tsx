import React, { useMemo } from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { toCaptionPages, type Caption, type CaptionPage as Page, type Theme } from '@eli5/core';

/** How long the last page lingers after its final word ends. */
const LAST_PAGE_HOLD_MS = 400;

/** The active page is the last page whose startMs <= ms, shown until the next page starts. */
function activePage(pages: readonly Page[], ms: number): Page | null {
  let idx = -1;
  for (let i = 0; i < pages.length; i++) {
    if (pages[i]!.startMs <= ms) idx = i;
    else break;
  }
  if (idx < 0) return null;
  const page = pages[idx]!;
  if (idx === pages.length - 1 && ms >= page.endMs + LAST_PAGE_HOLD_MS) return null;
  return page;
}

const OUTLINE =
  '0 0 2px #000, 3px 3px 0 rgba(0,0,0,0.85), -3px 3px 0 rgba(0,0,0,0.85), 3px -3px 0 rgba(0,0,0,0.85), -3px -3px 0 rgba(0,0,0,0.85), 0 8px 24px rgba(0,0,0,0.5)';

/**
 * D-22 / VID-01: sentence pages (toCaptionPages sentence mode: sentence ends, clauses, 5 words, 1.4 s) with the active word highlighted.
 * Driven only by Caption[] word timings and the current frame (deterministic). Nothing is drawn before
 * hiddenUntilMs (WR-03: the title card carries the hook until then).
 */
export const CaptionPage: React.FC<{ captions: Caption[]; theme: Theme; hiddenUntilMs?: number }> = ({ captions, theme, hiddenUntilMs = 0 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const ms = (frame / fps) * 1000;

  const pages = useMemo(() => toCaptionPages(captions, { mode: 'sentence' }), [captions]);
  // WR-03: the title card is showing the same hook words; do not draw them twice.
  if (ms < hiddenUntilMs) return null;
  const page = activePage(pages, ms);
  if (!page) return null;

  return (
    <AbsoluteFill>
      <div
        style={{
          position: 'absolute',
          top: 1150,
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
            fontFamily: theme.fontFamily,
            fontWeight: 900,
            fontSize: 84,
            lineHeight: 1.15,
            whiteSpace: 'pre-wrap',
            textShadow: OUTLINE,
          }}
        >
          {page.tokens.map((t, i) => (
            <span
              key={`${page.startMs}-${i}`}
              style={{ color: ms >= t.fromMs && ms < t.toMs ? theme.accent : theme.text }}
            >
              {t.text}
            </span>
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
};
