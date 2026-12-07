import type { Variation, VariationCatalog } from '../schemas/variation.js';

/** How many recent jobs a combination may not repeat within (CONT-06). */
export const VARIATION_HISTORY = 5;

/** 32-bit string hash (cyrb53 folded to 32 bits); no node:crypto so core stays portable. */
export function hashSeed(seed: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h1 ^ h2) >>> 0;
}

/** mulberry32: small deterministic PRNG returning [0, 1). */
export function mulberry32(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * D-08 nudge: how many cutaway beats the writer should aim for (0, 1 or 2), seeded by job id so a
 * resume asks for the same number. Lint only enforces the max of 2, so a missed target costs nothing.
 */
export function cutawayTarget(jobId: string): 0 | 1 | 2 {
  return (hashSeed(jobId) % 3) as 0 | 1 | 2;
}

const key = (v: Variation): string => `${v.structure}|${v.hookStyle}|${v.analogyWorld}`;

/** True when the hook style is restricted to other structures (e.g. wrong_answer only with B-myth-first). */
export function isCompatible(catalog: VariationCatalog, v: Pick<Variation, 'structure' | 'hookStyle'>): boolean {
  const rules = catalog.incompatible.filter((r) => r.hookStyle === v.hookStyle);
  return rules.length === 0 || rules.some((r) => r.onlyWith === v.structure);
}

/**
 * CONT-06 / D-07: pick structure x hook style x analogy world for a video.
 * Candidates exclude: combos used in the last 5 jobs, combos sharing both structure and hook style with
 * the previous job (history[0], newest first) and incompatible pairs. Chosen with a PRNG seeded from
 * `seed`, so a resume or test gets the same pick. If the filters empty the set, the previous-job rule
 * is dropped first, then the last-5 rule; an incompatible pair is never returned.
 */
export function pickVariation(catalog: VariationCatalog, history: readonly Variation[], seed: string): Variation {
  const all: Variation[] = [];
  for (const structure of Object.keys(catalog.structures)) {
    for (const hookStyle of catalog.hookStyles) {
      if (!isCompatible(catalog, { structure, hookStyle })) continue;
      for (const analogyWorld of catalog.analogyWorlds) all.push({ structure, hookStyle, analogyWorld });
    }
  }
  if (all.length === 0) throw new Error('variation catalog has no compatible combination');

  const recent = new Set(history.slice(0, VARIATION_HISTORY).map(key));
  const prev = history[0];
  const notRecent = (v: Variation): boolean => !recent.has(key(v));
  const notLikePrev = (v: Variation): boolean => !prev || v.structure !== prev.structure || v.hookStyle !== prev.hookStyle;

  let candidates = all.filter((v) => notRecent(v) && notLikePrev(v));
  if (candidates.length === 0) candidates = all.filter(notRecent);
  if (candidates.length === 0) candidates = all;

  const rand = mulberry32(hashSeed(seed));
  return { ...candidates[Math.floor(rand() * candidates.length)]! };
}
