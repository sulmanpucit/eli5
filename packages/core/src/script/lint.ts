import { z } from 'zod';
import type { JargonConfig } from '../schemas/jargon.js';
import { DIAGRAM_SCENES, countWords, scriptToNarration, type BeatRole, type Script } from '../schemas/script.js';
import { readability, readabilityWords, splitSentences } from './readability.js';
import type { WordTargets } from './targets.js';

/**
 * D-06 / script-audit.md §3.1 + §4: pure script lint run before every fact-check. Error-severity
 * issues send the script back to the writer (bounded); warnings are logged only.
 */
export const LINT_CODES = [
  'banned_word',
  'kid_directed',
  'cta',
  'sentence_too_long',
  'avg_sentence',
  'fk_grade',
  'long_words',
  'words_total',
  'beat_words',
  'beat_count',
  'hook_first_sentence',
  'hook_question',
  'structure',
  'reveal',
  'beat_ids',
  'cast_missing',
  'scene_variety',
  'emphasis_missing',
  'labels',
  'forbidden_chars',
  'narration_chars',
  'meta_commentary',
] as const;

export const LintIssueSchema = z.object({
  code: z.enum(LINT_CODES),
  beatId: z.string().nullable(),
  message: z.string(),
  say: z.string().optional(),
  severity: z.enum(['error', 'warning']),
});
export type LintIssue = z.infer<typeof LintIssueSchema>;
export type LintCode = LintIssue['code'];

/** Stored artifact of a lint.* stage. */
export const LintResultSchema = z.object({
  issues: z.array(LintIssueSchema),
  passed: z.boolean(),
});
export type LintResult = z.infer<typeof LintResultSchema>;

export interface LintOptions {
  /** Role sequence of the chosen structure (config/variation.yaml). */
  structure: readonly BeatRole[];
  targets: WordTargets;
  jargon: JargonConfig;
}

/** script-audit §4.2 gates. The prompt asks for 15-word sentences; the gate leaves headroom at 20. */
export const LINT_LIMITS = {
  minBeats: 6,
  maxBeats: 9,
  beatWords: [8, 45] as const,
  hookWords: [8, 14] as const,
  hookFirstSentenceWords: 8,
  maxSentenceWords: 20,
  maxAvgSentenceWords: 12,
  maxFkGrade: 4.5,
  maxPctLongWords: 4,
  maxLabels: 4,
  maxLabelWords: 3,
  minSceneTypes: 3,
  minDiagramScenes: 2,
  /** RESEARCH Pitfall 1: fal eleven-v4 text maxLength. */
  maxNarrationChars: 5000,
} as const;

const INFLECTIONS = '(?:s|es|ed|ing|ic|ical)?';

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Whole word/phrase, case-insensitive; inner whitespace matches any run of whitespace. */
function phraseRe(phrase: string, suffix = ''): RegExp {
  const body = phrase.trim().split(/\s+/).map(escapeRe).join('\\s+');
  return new RegExp(`(?<![A-Za-z0-9])${body}${suffix}(?![A-Za-z0-9])`, 'i');
}

/** Eleven v4 reads [..] as audio tags and /../ as IPA; <> is markup (RESEARCH Pitfall 1). */
const FORBIDDEN_CHARS = /[[\]/<>]/;
/** Digits with units the viewer cannot picture (script-audit §4.4). */
const DIGIT_UNITS = /\d+(?:[.,]\d+)?\s?(?:nm|km\/h|kph|mph|km|kg|mg|ml|°|%|kelvin)(?![A-Za-z])/i;
/** RESEARCH Pitfall 4: narration that talks about drafts or reviewers, or carries asides. */
const META_PATTERNS: Array<{ re: RegExp; what: string }> = [
  { re: /[()]/, what: 'parentheses' },
  { re: /\bprevious (?:draft|version|script)\b/i, what: '"previous draft"' },
  { re: /\bearlier (?:draft|version|script)\b/i, what: '"earlier version"' },
  { re: /\bnot an? [^.!?]{0,40}\banalogy\b/i, what: '"not a ... analogy"' },
  { re: /\b(?:fact-?check(?:er)?|reviewer)\b/i, what: 'mention of the reviewer' },
];

export function lintScript(script: Script, opts: LintOptions): LintIssue[] {
  const issues: LintIssue[] = [];
  const err = (code: LintCode, beatId: string | null, message: string, say?: string): void => {
    issues.push({ code, beatId, message, severity: 'error', ...(say !== undefined ? { say } : {}) });
  };
  const warn = (code: LintCode, beatId: string | null, message: string): void => {
    issues.push({ code, beatId, message, severity: 'warning' });
  };
  const L = LINT_LIMITS;
  const beats = script.beats;

  // --- Structure (§3.1) ---
  if (beats.length < L.minBeats || beats.length > L.maxBeats) {
    err('beat_count', null, `script has ${beats.length} beats; write ${L.minBeats} to ${L.maxBeats}`);
  }
  if (beats[0]?.role !== 'hook') err('structure', beats[0]?.id ?? null, 'the first beat must have role hook');
  if (beats.at(-1)?.role !== 'close') err('structure', beats.at(-1)?.id ?? null, 'the last beat must have role close');

  const collapsed: BeatRole[] = [];
  for (const b of beats) if (collapsed.at(-1) !== b.role) collapsed.push(b.role);
  if (collapsed.join(',') !== opts.structure.join(',')) {
    err(
      'structure',
      null,
      `beat roles ${collapsed.join(' -> ')} do not follow the chosen structure ${opts.structure.join(' -> ')}`,
    );
  }

  const reveals = beats.map((b, i) => ({ b, i })).filter(({ b }) => b.role === 'reveal');
  if (reveals.length !== 1) {
    err('reveal', null, `write exactly one reveal beat (found ${reveals.length})`);
  } else {
    const at = reveals[0]!.i;
    if (!beats.slice(0, at).some((b) => b.role === 'picture' || b.role === 'wrong_guess')) {
      err('reveal', reveals[0]!.b.id, 'the reveal must come after a picture or wrong_guess beat');
    }
  }

  const ids = beats.map((b) => b.id);
  const dupIds = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupIds.length > 0) err('beat_ids', dupIds[0]!, `beat ids must be unique (duplicate ${[...new Set(dupIds)].join(', ')})`);

  const castIds = new Set(script.cast.map((c) => c.id));
  for (const b of beats) {
    for (const id of b.visual.cast) {
      if (!castIds.has(id)) err('cast_missing', b.id, `visual cast id "${id}" is not defined in the top-level cast`);
    }
    if (!b.narration.toLowerCase().includes(b.visual.emphasis.trim().toLowerCase()) || b.visual.emphasis.trim() === '') {
      err('emphasis_missing', b.id, `emphasis "${b.visual.emphasis}" must be copied exactly from this beat's narration`);
    }
    if (b.visual.labels.length > L.maxLabels) {
      err('labels', b.id, `${b.visual.labels.length} labels; use at most ${L.maxLabels}`);
    }
    for (const label of b.visual.labels) {
      if (countWords(label) > L.maxLabelWords || countWords(label) === 0) {
        err('labels', b.id, `label "${label}" must be 1 to ${L.maxLabelWords} words`);
      }
    }
  }

  const scenes = beats.map((b) => b.visual.scene);
  const distinct = new Set(scenes);
  if (distinct.size < L.minSceneTypes) {
    err('scene_variety', null, `use at least ${L.minSceneTypes} different scene types (found ${distinct.size})`);
  }
  const diagrams = new Set(scenes.filter((s) => DIAGRAM_SCENES.includes(s)));
  if (diagrams.size < L.minDiagramScenes) {
    err(
      'scene_variety',
      null,
      `use at least ${L.minDiagramScenes} different diagram scenes (${DIAGRAM_SCENES.join(', ')}); found ${diagrams.size}`,
    );
  }
  for (let i = 2; i < scenes.length; i++) {
    if (scenes[i] === scenes[i - 1] && scenes[i] === scenes[i - 2]) {
      err('scene_variety', beats[i]!.id, `scene type ${scenes[i]} is used 3 beats in a row`);
      break;
    }
  }

  // --- Length (§4.1, WR-06: counted in code) ---
  const narration = scriptToNarration(script);
  const total = countWords(narration);
  const t = opts.targets;
  if (total < t.hardMin || total > t.hardMax) {
    const dir = total < t.hardMin ? `add about ${t.min - total}` : `cut about ${total - t.max}`;
    err('words_total', null, `script has ${total} spoken words; aim for ${t.min} to ${t.max} (${dir} words)`);
  } else if (total < t.min || total > t.max) {
    warn('words_total', null, `script has ${total} spoken words; the target is ${t.min} to ${t.max}`);
  }
  for (const [i, b] of beats.entries()) {
    const n = countWords(b.narration);
    const [lo, hi] = i === 0 && b.role === 'hook' ? L.hookWords : L.beatWords;
    if (n < lo || n > hi) err('beat_words', b.id, `${b.role} beat has ${n} words; write ${lo} to ${hi}`);
  }
  if (narration.length > L.maxNarrationChars) {
    err('narration_chars', null, `narration is ${narration.length} characters; the voice limit is ${L.maxNarrationChars}`);
  }

  // --- Hook (§4.4) ---
  const hook = beats[0];
  if (hook && hook.role === 'hook') {
    const first = splitSentences(hook.narration)[0] ?? '';
    const firstWords = readabilityWords(first).length;
    if (firstWords > L.hookFirstSentenceWords) {
      err('hook_first_sentence', hook.id, `the hook's first sentence has ${firstWords} words; use ${L.hookFirstSentenceWords} or fewer`);
    }
    const questionOptional = opts.structure[1] === 'wrong_guess';
    if (!questionOptional && !hook.narration.includes('?')) {
      err('hook_question', hook.id, 'the hook must ask the question (include a "?")');
    }
  }

  // --- Readability (§4.2) ---
  const stats = readability(narration, { longWordAllowlist: opts.jargon.longWordAllowlist });
  for (const b of beats) {
    for (const s of splitSentences(b.narration)) {
      const n = readabilityWords(s).length;
      if (n > L.maxSentenceWords) {
        err('sentence_too_long', b.id, `sentence has ${n} words (max ${L.maxSentenceWords}): "${s.trim()}"`);
      }
    }
  }
  if (stats.avgSentenceWords > L.maxAvgSentenceWords) {
    err('avg_sentence', null, `average sentence is ${stats.avgSentenceWords.toFixed(1)} words; keep it ${L.maxAvgSentenceWords} or under`);
  }
  if (stats.fkGrade > L.maxFkGrade) {
    err('fk_grade', null, `reading grade is ${stats.fkGrade.toFixed(1)}; keep it ${L.maxFkGrade} or under with shorter words and sentences`);
  }
  if (stats.pctLongWords > L.maxPctLongWords) {
    err(
      'long_words',
      null,
      `${stats.pctLongWords.toFixed(1)}% of words have 3+ syllables (max ${L.maxPctLongWords}%): ${stats.longWords.join(', ')}`,
    );
  }

  // --- Words and characters (§4.3, §4.4, Pitfalls 1 and 4) ---
  const banned = dedupeBy(opts.jargon.banned, (b) => b.word.toLowerCase());
  for (const b of beats) {
    const text = b.narration;
    for (const entry of banned) {
      const m = phraseRe(entry.word, INFLECTIONS).exec(text);
      if (m) err('banned_word', b.id, `banned word "${m[0]}"; say ${entry.say} instead`, entry.say);
    }
    for (const phrase of opts.jargon.kidDirected) {
      const m = phraseRe(phrase).exec(text);
      if (m) err('kid_directed', b.id, `"${m[0]}" talks to the viewer as a child; remove it`);
    }
    for (const phrase of opts.jargon.cta) {
      const m = phraseRe(phrase).exec(text);
      if (m) err('cta', b.id, `"${m[0]}" is a call to action; no CTA of any kind`);
    }
    const fc = FORBIDDEN_CHARS.exec(text);
    if (fc) err('forbidden_chars', b.id, `narration contains "${fc[0]}"; no brackets, slashes or angle brackets`);
    const du = DIGIT_UNITS.exec(text);
    if (du) err('forbidden_chars', b.id, `"${du[0]}" uses a unit the viewer can't picture; say it in words with a comparison`);
    for (const { re, what } of META_PATTERNS) {
      if (re.test(text)) err('meta_commentary', b.id, `narration contains ${what}; speak only to the viewer, no asides or notes`);
    }
  }

  return issues;
}

function dedupeBy<T>(items: readonly T[], key: (t: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((i) => {
    const k = key(i);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Lint passes when there is no error-severity issue (warnings are logged only). */
export function lintPasses(issues: readonly LintIssue[]): boolean {
  return issues.every((i) => i.severity !== 'error');
}

/** Writer feedback: one line per issue, `- [code] beat b3: message (say: ...)`. */
export function lintFeedback(issues: readonly LintIssue[]): string {
  return issues
    .map((i) => {
      const where = i.beatId ? ` beat ${i.beatId}` : ' script';
      const say = i.say && !i.message.includes(i.say) ? ` (say: ${i.say})` : '';
      return `- [${i.code}]${where}: ${i.message}${say}`;
    })
    .join('\n');
}
