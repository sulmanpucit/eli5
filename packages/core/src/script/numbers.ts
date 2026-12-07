/**
 * D-04: number normalizer for the diagram_value lint rule. Pure, no node imports.
 * Reads digits ("1,000", "2.5", "3 million") and English number words ("twenty-one", "a hundred",
 * "half", "twice") and returns the numbers a text says.
 */

const UNITS: Readonly<Record<string, number>> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

const TENS: Readonly<Record<string, number>> = {
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const SCALES: Readonly<Record<string, number>> = {
  thousand: 1_000,
  million: 1_000_000,
  billion: 1_000_000_000,
};

/** Standalone words that stand for a number on their own. */
const SPECIAL: Readonly<Record<string, number>> = {
  half: 0.5,
  twice: 2,
  double: 2,
  triple: 3,
};

type Kind = 'start' | 'a' | 'unit' | 'tens' | 'hundred' | 'scale';

const isDigits = (t: string): boolean => /^\d/.test(t);
const isUnit = (t: string): boolean => t in UNITS;
const isTens = (t: string): boolean => t in TENS || t === 'twenty';
const isScale = (t: string): boolean => t in SCALES || t === 'hundred';

function tokenize(text: string): string[] {
  const noCommas = text.toLowerCase().replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
  return noCommas.match(/\d+(?:\.\d+)?|[a-z]+/g) ?? [];
}

/** Every number the text says, as digits or words. "five times" -> {5}; "3 million" -> {3000000}. */
export function numbersInText(text: string): Set<number> {
  const out = new Set<number>();
  const toks = tokenize(text);
  let i = 0;
  while (i < toks.length) {
    const t = toks[i]!;
    if (t in SPECIAL) {
      out.add(SPECIAL[t]!);
      i++;
      continue;
    }
    const aStart = (t === 'a' || t === 'an') && toks[i + 1] !== undefined && isScale(toks[i + 1]!);
    if (!aStart && !isDigits(t) && !isUnit(t) && !isTens(t)) {
      i++;
      continue;
    }

    let total = 0;
    let cur = 0;
    let last: Kind = 'start';
    if (aStart) {
      cur = 1;
      last = 'a';
      i++;
    }
    for (; i < toks.length; i++) {
      const w = toks[i]!;
      if (isDigits(w)) {
        if (last !== 'start') break;
        cur = Number(w);
        last = 'unit';
      } else if (w === 'twenty' || w in TENS) {
        if (last !== 'start' && last !== 'hundred' && last !== 'scale') break;
        cur += w === 'twenty' ? 20 : TENS[w]!;
        last = 'tens';
      } else if (isUnit(w)) {
        const v = UNITS[w]!;
        const afterTens = last === 'tens' && v >= 1 && v <= 9 && cur % 10 === 0;
        if (last !== 'start' && last !== 'hundred' && last !== 'scale' && !afterTens) break;
        cur += v;
        last = 'unit';
      } else if (w === 'hundred') {
        if (last !== 'unit' && last !== 'tens' && last !== 'a') break;
        cur *= 100;
        last = 'hundred';
      } else if (w in SCALES) {
        if (last !== 'unit' && last !== 'tens' && last !== 'hundred' && last !== 'a') break;
        total += cur * SCALES[w]!;
        cur = 0;
        last = 'scale';
      } else if (w === 'and' && (last === 'hundred' || last === 'scale') && toks[i + 1] !== undefined) {
        const n = toks[i + 1]!;
        if (!isUnit(n) && !isTens(n)) break;
      } else {
        break;
      }
    }
    out.add(total + cur);
  }
  return out;
}

/**
 * D-04: true when every number in a diagram value is said in the narration. A value with no number
 * (e.g. "lots") is true.
 */
export function valueNumbersSpoken(value: string, narration: string): boolean {
  const wanted = numbersInText(value);
  if (wanted.size === 0) return true;
  const said = numbersInText(narration);
  for (const n of wanted) if (!said.has(n)) return false;
  return true;
}
