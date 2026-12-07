import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  LAST_PAGE_HOLD_MS,
  RENDER_CAPTION_PAGING,
  TITLE_CARD_MS,
  activePage,
  activePageIndex,
  captionCoverage,
  captionsHiddenUntilMs,
  toCaptionPages,
  type Caption,
  type CaptionPage,
} from '../src/index.js';

interface Phase2Fixture {
  hook: string;
  narration: string;
  captions: Caption[];
}
const fx = JSON.parse(readFileSync(new URL('./fixtures/phase2-qa.json', import.meta.url), 'utf8')) as Phase2Fixture;
const hidden = captionsHiddenUntilMs(fx.hook, fx.captions, TITLE_CARD_MS);

/** The CaptionPage.tsx logic before it moved to core (kept verbatim for the equivalence sweep). */
function legacyActivePage(pages: readonly CaptionPage[], ms: number): CaptionPage | null {
  let idx = -1;
  for (let i = 0; i < pages.length; i++) {
    if (pages[i]!.startMs <= ms) idx = i;
    else break;
  }
  if (idx < 0) return null;
  const page = pages[idx]!;
  if (idx === pages.length - 1 && ms >= page.endMs + 400) return null;
  return page;
}

describe('activePage (shared renderer/QA visibility rule)', () => {
  it('matches the previous CaptionPage logic for a sweep over the Phase 2 captions', () => {
    expect(LAST_PAGE_HOLD_MS).toBe(400);
    const pages = toCaptionPages(fx.captions, RENDER_CAPTION_PAGING);
    const end = fx.captions.at(-1)!.endMs + 2000;
    for (let ms = -100; ms < end; ms += 1000 / 30) {
      expect(activePage(pages, ms)).toBe(legacyActivePage(pages, ms));
    }
    expect(activePageIndex(pages, end)).toBe(-1);
  });
});

describe('captionCoverage (VID-06 every-word coverage)', () => {
  it('passes the Phase 2 live job: 211/211 matched and visible', () => {
    const c = captionCoverage(fx.narration, fx.captions, RENDER_CAPTION_PAGING, hidden);
    expect(c).toEqual({ total: 211, matched: 211, visible: 211, missing: [] });
  });

  it('reports a missing index when one caption is removed', () => {
    const captions = fx.captions.filter((_, i) => i !== 100);
    const c = captionCoverage(fx.narration, captions, RENDER_CAPTION_PAGING, hidden);
    expect(c.missing).toContain(100);
    expect(c.matched).toBeLessThan(211);
  });

  it('reports a word whose text differs', () => {
    const captions = fx.captions.map((c, i) => (i === 42 ? { ...c, text: ' banana' } : c));
    const c = captionCoverage(fx.narration, captions, RENDER_CAPTION_PAGING, hidden);
    expect(c.missing).toEqual([42]);
    expect(c.matched).toBe(210);
  });

  it('reports a word that is not on screen while spoken', () => {
    const cap = (text: string, startMs: number): Caption => ({ text, startMs, endMs: startMs + 250, timestampMs: null, confidence: null });
    const narration = 'One two. Three four. Five six.';
    const good = [cap('One', 0), cap(' two.', 300), cap(' Three', 5000), cap(' four.', 5300), cap(' Five', 6000), cap(' six.', 6300)];
    expect(captionCoverage(narration, good, RENDER_CAPTION_PAGING, 0).missing).toEqual([]);
    // " four." starts (4000) before its page ("Three four.", from 5000) is shown: page 0 is on screen then.
    const bad = good.map((c, i) => (i === 3 ? cap(' four.', 4000) : c));
    const c = captionCoverage(narration, bad, RENDER_CAPTION_PAGING, 0);
    expect(c.missing).toEqual([3]);
    expect(c.matched).toBe(6);
    expect(c.visible).toBe(5);
  });

  it('counts words spoken while the title card shows the hook as visible', () => {
    const cap = (text: string, startMs: number): Caption => ({ text, startMs, endMs: startMs + 250, timestampMs: null, confidence: null });
    const caps = [cap('One', 0), cap(' two.', 300), cap(' Three', 5000), cap(' four.', 4000), cap(' Five', 6000), cap(' six.', 6300)];
    // Word 3 starts at 4000, inside a (hypothetical) 4500 ms hidden window: the title card covers it.
    expect(captionCoverage('One two. Three four. Five six.', caps, RENDER_CAPTION_PAGING, 4500).missing).toEqual([]);
  });
});
