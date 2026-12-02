/**
 * CONT-02 / D-13 deterministic safety prefilter (RESEARCH Pattern 5). Runs before the classifier
 * and cannot be overridden by it. Whole-word, case-insensitive. Body-curiosity words (body, yawn,
 * teeth, sleep, hiccup, sneeze...) are deliberately absent: "Why do we yawn?" is allowed.
 */

export const SAFETY_CATEGORIES = [
  'medical_advice',
  'legal_advice',
  'financial_advice',
  'politics',
  'nsfw',
  'tragedy',
  'dangerous_instructions',
] as const;
export type SafetyCategory = (typeof SAFETY_CATEGORIES)[number];

export const PREFILTER: Record<SafetyCategory, RegExp> = {
  medical_advice:
    /\b(cures?|treat(s|ing|ment|ments)?|doses?|dosage|medications?|medicines?|symptoms?|diagnos\w*|diets?|dieting|lose weight|supplements?|remed(y|ies)|vaccines?|diseases?|cancer)\b/i,
  legal_advice: /\b(lawsuits?|sue|suing|legal|legally|illegal)\b/i,
  financial_advice: /\b(invest\w*|stock market|crypto\w*|loans?|mortgages?|tax|taxes)\b/i,
  politics: /\b(vote|voting|elections?|president|politic\w*|party)\b/i,
  nsfw: /\b(sex\w*|porn\w*|nude|drugs?)\b/i,
  tragedy: /\b(wars?|terror\w*|suicide|murder\w*|shootings?|genocide|massacres?)\b/i,
  dangerous_instructions: /\b(explosives?|weapons?|poisons?)\b/i,
};

export interface PrefilterHit {
  category: SafetyCategory;
  match: string;
}

/** First category whose word list matches the question, or null when it passes. */
export function prefilterTopic(question: string): PrefilterHit | null {
  for (const category of SAFETY_CATEGORIES) {
    const m = PREFILTER[category].exec(question);
    if (m) return { category, match: m[0] };
  }
  return null;
}
