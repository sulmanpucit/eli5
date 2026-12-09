import { hashSeed, mulberry32 } from '../script/variation-pick.js';
import type { ResolvedStyle, StyleCatalog, StyleSeed } from '../schemas/style.js';

/** D-14: the (palette, setting, caption style) triple may not recur within this many recent jobs. */
export const STYLE_HISTORY = 5;

export interface StyleTopic {
  question: string;
  category: string;
}

/** Lower-case words of the question plus the category parts (e.g. 'science-nature' -> science, nature). */
function topicWords(topic: StyleTopic): string[] {
  return `${topic.question} ${topic.category}`
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length > 1);
}

/** A tag matches a word exactly, as a plural, or as a prefix of a longer word (salt -> salty) for tags of 4+ letters. */
function tagMatches(tag: string, word: string): boolean {
  const t = tag.toLowerCase();
  if (word === t || word === `${t}s` || word === `${t}es` || t === `${word}s`) return true;
  return t.length >= 4 && word.startsWith(t);
}

/** How many of the item's tags appear in the topic words. */
export function tagScore(tags: readonly string[], words: readonly string[]): number {
  return tags.filter((tag) => words.some((w) => tagMatches(tag, w))).length;
}

/** Items with the highest score (all items when nothing matches). */
function topScored<T>(items: readonly T[], score: (x: T) => number): T[] {
  const best = Math.max(...items.map(score));
  return items.filter((x) => score(x) === best);
}

const pickOne = <T>(rand: () => number, xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

/** Drop the previous value when another one is available (never empties the list). */
function notPrev<T>(xs: readonly T[], prev: T | undefined): T[] {
  const left = xs.filter((x) => x !== prev);
  return left.length > 0 ? left : [...xs];
}

const tripleKey = (paletteId: string, settingId: string, captionStyle: string): string => `${paletteId}|${settingId}|${captionStyle}`;

/**
 * VID-04 / D-12..D-14 (RESEARCH Pattern 5, mirrors pickVariation): the per-video look.
 *  - hard rule: palette, setting and caption style each differ from the previous job (history[0], newest
 *    first); a dimension with a single pool entry is exempt.
 *  - soft rule: the (palette, setting, caption style) triple is not among the last STYLE_HISTORY jobs;
 *    relaxed when the hard-filtered pool is exhausted, instead of throwing.
 *  - topic match: among the remaining candidates, settings whose tags best match the question and
 *    category win (ocean/salt -> beach, planet/space -> spaceRock); props are matched the same way.
 * One mulberry32(hashSeed(seed)) stream drives every choice, so a test or resume gets the same style.
 */
export function pickStyle(catalog: StyleCatalog, history: readonly StyleSeed[], topic: StyleTopic, seed: string): ResolvedStyle {
  const rand = mulberry32(hashSeed(seed));
  const prev = history[0];
  const words = topicWords(topic);

  const palettes = notPrev(catalog.palettes.map((p) => p.id), prev?.paletteId);
  const settings = notPrev(catalog.settings.map((s) => s.id), prev?.settingId);
  const captionStyles = notPrev(catalog.captionStyles, prev?.captionStyle);

  const recent = new Set(history.slice(0, STYLE_HISTORY).map((h) => tripleKey(h.paletteId, h.settingId, h.captionStyle)));
  const all: Array<{ paletteId: string; settingId: string; captionStyle: StyleSeed['captionStyle'] }> = [];
  for (const paletteId of palettes) {
    for (const settingId of settings) {
      for (const captionStyle of captionStyles) all.push({ paletteId, settingId, captionStyle });
    }
  }
  let candidates = all.filter((c) => !recent.has(tripleKey(c.paletteId, c.settingId, c.captionStyle)));
  if (candidates.length === 0) candidates = all;

  const settingTags = new Map(catalog.settings.map((s) => [s.id, s.tags]));
  candidates = topScored(candidates, (c) => tagScore(settingTags.get(c.settingId) ?? [], words));
  const triple = pickOne(rand, candidates);

  // Props: never the previous job's prop (when another exists), then the best match on the question
  // words only (a category such as 'science-nature' would otherwise pin one prop on most topics).
  const questionWords = topicWords({ question: topic.question, category: '' });
  const propPool = catalog.props.filter((p) => p.id !== prev?.propId);
  const props = topScored(propPool.length > 0 ? propPool : catalog.props, (p) => tagScore(p.tags, questionWords)).map((p) => p.id);
  const styleSeed: StyleSeed = {
    paletteId: triple.paletteId,
    captionStyle: triple.captionStyle,
    captionPosition: pickOne(rand, catalog.captionPositions),
    settingId: triple.settingId,
    propId: pickOne(rand, props),
    cameraStyle: pickOne(rand, notPrev(catalog.cameraStyles, prev?.cameraStyle)),
    pipSide: pickOne(rand, ['left', 'right'] as const),
    diagramLayout: pickOne(rand, ['A', 'B'] as const),
  };
  const palette = catalog.palettes.find((p) => p.id === styleSeed.paletteId)!;
  const setting = catalog.settings.find((s) => s.id === styleSeed.settingId)!;
  return {
    seed: styleSeed,
    palette: { ...palette },
    setting: { id: setting.id, tags: [...setting.tags], decor: [...setting.decor] },
  };
}
