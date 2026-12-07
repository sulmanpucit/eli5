import type { Caption } from '../schemas/caption.js';

export interface CaptionToken {
  /** Token text; keeps its leading space (every token after the first in a caption stream starts with ' '). */
  text: string;
  fromMs: number;
  toMs: number;
}

export interface CaptionPage {
  startMs: number;
  endMs: number;
  tokens: CaptionToken[];
}

export interface CaptionPagingOptions {
  /**
   * 'window' (default): the 3-5 word window + fix-up pass below.
   * 'sentence' (D-22): pages break at sentence ends, at , ; : once the page has 3+ words, at maxWords,
   * or once a token starts windowMs (default 1400) after the page's first token. Every token lands on
   * exactly one page; a page may be shorter than minWords at a sentence end.
   */
  mode?: 'window' | 'sentence';
  /** A new page starts once a token begins this many ms after the page's first token. */
  windowMs?: number;
  minWords?: number;
  maxWords?: number;
}

/**
 * D-14 / VID-01: group word captions into on-screen pages of minWords..maxWords tokens (default 3-5).
 *
 * Pure and deterministic (no Remotion import), so it is unit-tested in core and used by apps/video.
 * 1. Window pass: start a new page when a token starts >= windowMs after the current page's first
 *    token, or when the page already holds maxWords tokens.
 * 2. Fix-up pass: a page with fewer than minWords tokens merges into its neighbour when the combined
 *    count fits in maxWords; otherwise it borrows tokens from the neighbour's adjacent edge until it
 *    reaches minWords (the neighbour keeps at least minWords). A short first page is fixed against the
 *    following page; every other short page against the previous one.
 * 3. If there are fewer than minWords tokens in total, everything goes on one page.
 *
 * The 3-5 guarantee holds whenever maxWords >= 2 * minWords - 1 (true for the defaults 3 and 5).
 *
 * Do not replace this with @remotion/captions createTikTokStyleCaptions and an 800 ms combine window:
 * at ~400 ms/word that yields about 2 words per page, which violates D-14.
 */
export function toCaptionPages(captions: readonly Caption[], opts: CaptionPagingOptions = {}): CaptionPage[] {
  if (opts.mode === 'sentence') return sentencePages(captions, opts);
  const windowMs = opts.windowMs ?? 1600;
  const minWords = opts.minWords ?? 3;
  const maxWords = opts.maxWords ?? 5;
  if (minWords < 1 || maxWords < minWords) {
    throw new RangeError(`invalid caption paging options: minWords=${minWords} maxWords=${maxWords}`);
  }

  const tokens: CaptionToken[] = captions.map((c) => ({ text: c.text, fromMs: c.startMs, toMs: c.endMs }));
  if (tokens.length === 0) return [];
  if (tokens.length < minWords) return [toPage(tokens)];

  // (a) window pass
  const groups: CaptionToken[][] = [];
  let current: CaptionToken[] = [];
  for (const t of tokens) {
    const first = current[0];
    if (first && (t.fromMs - first.fromMs >= windowMs || current.length >= maxWords)) {
      groups.push(current);
      current = [];
    }
    current.push(t);
  }
  if (current.length > 0) groups.push(current);

  // (b) fix-up pass
  const out: CaptionToken[][] = [];
  for (const g of groups) {
    let page = g;
    const prev = out.at(-1);
    if (!prev) {
      out.push(page);
      continue;
    }
    if (prev.length < minWords) {
      // Short first page: fix it against this (following) page.
      if (prev.length + page.length <= maxWords) {
        prev.push(...page);
        continue;
      }
      const need = minWords - prev.length;
      prev.push(...page.slice(0, need));
      page = page.slice(need);
    } else if (page.length < minWords) {
      if (prev.length + page.length <= maxWords) {
        prev.push(...page);
        continue;
      }
      const need = Math.min(minWords - page.length, prev.length - minWords);
      if (need > 0) page = [...prev.splice(prev.length - need, need), ...page];
    }
    if (page.length > 0) out.push(page);
  }

  return out.map(toPage);
}

const SENTENCE_END = /[.?!]["'\u2019\u201d)\]]*$/;
const CLAUSE_END = /[,;:]["'\u2019\u201d)\]]*$/;

/** D-22: port of the prototype's paginate() (Pocket Sky Overlay). */
function sentencePages(captions: readonly Caption[], opts: CaptionPagingOptions): CaptionPage[] {
  const windowMs = opts.windowMs ?? 1400;
  const maxWords = opts.maxWords ?? 5;
  const clauseMin = Math.min(3, maxWords);
  const pages: CaptionPage[] = [];
  let cur: CaptionToken[] = [];
  const flush = (): void => {
    if (cur.length > 0) pages.push(toPage(cur));
    cur = [];
  };
  for (const c of captions) {
    const tok: CaptionToken = { text: c.text, fromMs: c.startMs, toMs: c.endMs };
    if (cur.length > 0 && (cur.length >= maxWords || tok.fromMs - cur[0]!.fromMs >= windowMs)) flush();
    cur.push(tok);
    const word = tok.text.trimEnd();
    if (SENTENCE_END.test(word) || (CLAUSE_END.test(word) && cur.length >= clauseMin)) flush();
  }
  flush();
  return pages;
}

function toPage(tokens: CaptionToken[]): CaptionPage {
  return { startMs: tokens[0]!.fromMs, endMs: tokens[tokens.length - 1]!.toMs, tokens };
}

/**
 * WR-03: while the title card shows the hook (the first beat's narration), the caption pages for the
 * same words are hidden so the hook is never drawn twice. The window ends when the card ends or when
 * the hook's words have been spoken, whichever comes first, so no later word is left uncaptioned
 * (a page still active at that moment is shown from then on).
 */
export function captionsHiddenUntilMs(hook: string, captions: readonly Caption[], titleCardMs: number): number {
  const words = hook.trim().split(/\s+/).filter(Boolean).length;
  if (words === 0 || captions.length === 0) return 0;
  const lastHookWord = captions[Math.min(words, captions.length) - 1]!;
  return Math.max(0, Math.min(titleCardMs, lastHookWord.endMs));
}

/** How long the title card shows the hook (apps/video TitleCard); shared so QA uses the renderer's value. */
export const TITLE_CARD_MS = 2000;

/** How long the last page lingers after its final word ends. */
export const LAST_PAGE_HOLD_MS = 400;

/**
 * VID-06: the renderer's visibility rule, shared with the QA coverage check. The active page is the last
 * page whose startMs <= nowMs, shown until the next page starts; the last page stays LAST_PAGE_HOLD_MS
 * after its final word ends. Returns the page index, or -1 when nothing is on screen.
 */
export function activePageIndex(pages: readonly CaptionPage[], nowMs: number): number {
  let idx = -1;
  for (let i = 0; i < pages.length; i++) {
    if (pages[i]!.startMs <= nowMs) idx = i;
    else break;
  }
  if (idx < 0) return -1;
  if (idx === pages.length - 1 && nowMs >= pages[idx]!.endMs + LAST_PAGE_HOLD_MS) return -1;
  return idx;
}

/** The page on screen at nowMs (see activePageIndex), or null. */
export function activePage(pages: readonly CaptionPage[], nowMs: number): CaptionPage | null {
  const idx = activePageIndex(pages, nowMs);
  return idx < 0 ? null : pages[idx]!;
}

/** D-22: the paging the renderer uses (CaptionPage); QA pages captions with the same options. */
export const RENDER_CAPTION_PAGING: Readonly<CaptionPagingOptions> = Object.freeze({ mode: 'sentence' });
