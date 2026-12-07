import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ScriptSchema,
  lintFeedback,
  lintPasses,
  lintScript,
  targetWordRange,
  type BeatRole,
  type LintIssue,
  type Script,
} from '../src/index.js';
import { CATALOG, JARGON } from './fixtures/jargon.js';

const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const sky = ScriptSchema.parse(read('sky-blue-script.json'));
const targets = targetWordRange({ targetSec: [70, 78], wordsPerSec: 2.8 }, 1.06);
const A = CATALOG.structures['A-classic'] as readonly BeatRole[];
const opts = { structure: A, targets, jargon: JARGON };

const errors = (issues: LintIssue[]): LintIssue[] => issues.filter((i) => i.severity === 'error');
const codes = (issues: LintIssue[]): string[] => errors(issues).map((i) => i.code);

/** Phase 1 shape (hook + kind beats + loopBackClose) converted to role beats for the golden tests. */
function fromPhase1(p1: { hook: string; beats: Array<{ narration: string }>; loopBackClose: string; analogy: string }): Script {
  const middle = p1.beats.map((b, i) => ({ narration: b.narration, role: (i === 0 ? 'picture' : i === 1 ? 'reveal' : 'wow') as BeatRole }));
  const all = [{ narration: p1.hook, role: 'hook' as BeatRole }, ...middle, { narration: p1.loopBackClose, role: 'close' as BeatRole }];
  return ScriptSchema.parse({
    angle: 'phase 1',
    summary: 'phase 1',
    analogy: { everydayThing: p1.analogy, explains: 'x' },
    cast: [],
    beats: all.map((b, i) => ({
      id: `b${i + 1}`,
      role: b.role,
      narration: b.narration,
      visual: {
        scene: 'labeled_diagram',
        description: 'd',
        cast: [],
        motion: 'appear',
        labels: [],
        emphasis: b.narration.split(' ')[0],
        diagram: { subject: null, items: [{ label: 'a', value: null, cast: null }, { label: 'b', value: null, cast: null }] },
      },
      cutaway: null,
    })),
  });
}

/** Copy of the sky-blue script with one beat's narration replaced. */
function withNarration(beatIndex: number, narration: string): Script {
  const s = structuredClone(sky);
  s.beats[beatIndex]!.narration = narration;
  s.beats[beatIndex]!.visual.emphasis = narration.split(' ')[0]!;
  return s;
}

const B4 = 'Sunlight flying through all those tiny bits gets bounced around. But here is the weird part.';

describe('targetWordRange (D-08)', () => {
  it('derives 208-232 words at factor 1.06 with a 5% hard gate', () => {
    expect(targets).toEqual({ min: 208, max: 232, hardMin: Math.ceil(208 * 0.95), hardMax: Math.floor(232 * 1.05) });
  });
});

describe('lintScript golden tests', () => {
  it('passes the approved sky-blue script with no errors (structure A-classic, factor 1.06)', () => {
    const issues = lintScript(sky, opts);
    expect(errors(issues)).toEqual([]);
    expect(lintPasses(issues)).toBe(true);
  });

  it.each(['phase1-script.t1.json', 'phase1-script.t1.rev1.json'])('fails the Phase 1 script %s', (name) => {
    const issues = lintScript(fromPhase1(read(name) as Parameters<typeof fromPhase1>[0]), opts);
    expect(lintPasses(issues)).toBe(false);
    const c = codes(issues);
    expect(c.some((x) => ['banned_word', 'fk_grade', 'sentence_too_long'].includes(x))).toBe(true);
  });
});

describe('lintScript word rules (D-06)', () => {
  it('banned word, with the yaml say text in the message', () => {
    const issues = lintScript(withNarration(3, `${B4} Each molecule bounces light.`), opts);
    const hit = errors(issues).find((i) => i.code === 'banned_word');
    expect(hit).toBeDefined();
    expect(hit!.beatId).toBe('b4');
    expect(hit!.message).toContain('molecule');
    expect(hit!.message).toContain('tiny bits of air');
    expect(hit!.say).toContain('tiny bits of air');
  });

  it('matches banned inflections (scattered, molecules)', () => {
    expect(codes(lintScript(withNarration(3, `${B4} Light gets scattered all over.`), opts))).toContain('banned_word');
    expect(codes(lintScript(withNarration(3, `${B4} The molecules bump it a lot.`), opts))).toContain('banned_word');
  });

  it('kid-directed words', () => {
    expect(codes(lintScript(withNarration(3, `${B4} Listen up, kids, this part is fun.`), opts))).toContain('kid_directed');
  });

  it('calls to action', () => {
    expect(codes(lintScript(withNarration(7, 'Same air, same sunlight, just a longer trip. Subscribe and ask yourself,'), opts))).toContain('cta');
  });

  it('brackets and slashes are forbidden characters', () => {
    expect(codes(lintScript(withNarration(3, `${B4} [pause] They do not bounce the same.`), opts))).toContain('forbidden_chars');
    expect(codes(lintScript(withNarration(3, `${B4} Red and/or blue do not bounce the same.`), opts))).toContain('forbidden_chars');
  });

  it('digits with units are forbidden', () => {
    expect(codes(lintScript(withNarration(3, `${B4} Blue light is 450 nm long, red is not.`), opts))).toContain('forbidden_chars');
  });

  it('parentheses and draft talk are meta commentary', () => {
    expect(codes(lintScript(withNarration(3, `${B4} (This is the simple version.) Not every color.`), opts))).toContain('meta_commentary');
    expect(codes(lintScript(withNarration(3, `${B4} Unlike the previous draft, this is right.`), opts))).toContain('meta_commentary');
    expect(codes(lintScript(withNarration(3, `${B4} This is not a ball analogy at all, okay.`), opts))).toContain('meta_commentary');
  });

  it('a sentence over 20 words fails', () => {
    const long =
      'Sunlight flying through all those tiny bits of air gets bounced around and around and around in every single direction you can think of today.';
    const issues = lintScript(withNarration(3, long), opts);
    expect(codes(issues)).toContain('sentence_too_long');
    expect(errors(issues).find((i) => i.code === 'sentence_too_long')!.beatId).toBe('b4');
  });
});

describe('lintScript structure and visuals (script-audit §3.1)', () => {
  it('rejects a script whose roles do not follow the chosen structure', () => {
    expect(codes(lintScript(sky, { ...opts, structure: CATALOG.structures['B-myth-first'] as readonly BeatRole[] }))).toContain('structure');
  });

  it('requires 6-9 beats, hook first and close last', () => {
    const s = structuredClone(sky);
    s.beats = s.beats.slice(0, 5);
    const c = codes(lintScript(s, opts));
    expect(c).toContain('beat_count');
    expect(c).toContain('structure');
  });

  it('requires exactly one reveal after a picture or wrong_guess', () => {
    const s = structuredClone(sky);
    s.beats[5]!.role = 'reveal';
    expect(codes(lintScript(s, opts))).toContain('reveal');
  });

  it('emphasis must come from the beat narration; cast ids must exist; labels are limited', () => {
    const s = structuredClone(sky);
    s.beats[1]!.visual.emphasis = 'rainbow sparkle';
    s.beats[2]!.visual.cast = ['ghost'];
    s.beats[3]!.visual.labels = ['a', 'b', 'c', 'd', 'e'];
    s.beats[4]!.visual.labels = ['far too many words here'];
    const c = codes(lintScript(s, opts));
    expect(c).toContain('emphasis_missing');
    expect(c).toContain('cast_missing');
    expect(c.filter((x) => x === 'labels')).toHaveLength(2);
  });

  it('needs 3 scene types, 2 diagram scenes and no scene type 3 times in a row', () => {
    const s = structuredClone(sky);
    for (const b of s.beats) b.visual.scene = 'title_card';
    expect(codes(lintScript(s, opts)).filter((x) => x === 'scene_variety').length).toBeGreaterThanOrEqual(3);
  });

  it('hook first sentence at most 8 words and a question mark', () => {
    const s = withNarration(0, 'The sky above you is a very bright blue color. Not green.');
    const c = codes(lintScript(s, opts));
    expect(c).toContain('hook_first_sentence');
    expect(c).toContain('hook_question');
  });

  it('total words outside the hard gate is an error; inside hard but outside soft is a warning', () => {
    const short = structuredClone(sky);
    short.beats[4]!.narration = 'Light moves in waves, kind of like ripples on a pond. Blue ones bounce more five times.';
    const shortIssues = lintScript(short, opts);
    const total = shortIssues.find((i) => i.code === 'words_total');
    expect(total).toBeDefined();

    const tight = lintScript(sky, { ...opts, targets: { min: 221, max: 240, hardMin: 210, hardMax: 250 } });
    expect(tight.find((i) => i.code === 'words_total')?.severity).toBe('warning');
    expect(lintPasses(tight)).toBe(true);

    const hard = lintScript(sky, { ...opts, targets: { min: 240, max: 260, hardMin: 230, hardMax: 270 } });
    expect(hard.find((i) => i.code === 'words_total')?.severity).toBe('error');
  });
});

describe('lintFeedback', () => {
  it('one line per issue with code, beat and say', () => {
    const text = lintFeedback([
      { code: 'banned_word', beatId: 'b3', message: 'banned word "molecule"', say: '"tiny bits"', severity: 'error' },
      { code: 'words_total', beatId: null, message: 'too short', severity: 'warning' },
    ]);
    expect(text).toBe('- [banned_word] beat b3: banned word "molecule" (say: "tiny bits")\n- [words_total] script: too short');
  });
});

describe('lintScript diagrams (VID-02, D-04)', () => {
  it('a diagram scene without diagram, or a non-diagram scene with one, is diagram_missing', () => {
    const s = structuredClone(sky);
    s.beats[3]!.visual.diagram = null; // b4 labeled_diagram
    s.beats[0]!.visual.diagram = { subject: null, items: [{ label: 'x', value: null, cast: null }] }; // b1 title_card
    const hits = errors(lintScript(s, opts)).filter((i) => i.code === 'diagram_missing');
    expect(hits.map((i) => i.beatId).sort()).toEqual(['b1', 'b4']);
  });

  it('wrong item counts per type and long labels are diagram_shape', () => {
    const item = (label: string) => ({ label, value: null, cast: null });
    const cases: Array<[number, string[]]> = [
      [1, ['a', 'b']], // b2 process_flow with 2
      [4, ['a', 'b', 'c', 'd']], // b5 comparison with 4
      [3, ['a', 'b', 'c', 'd', 'e']], // b4 labeled_diagram with 5
      [2, ['a', 'too many words here']], // b3 scale_zoom label of 4 words
    ];
    for (const [i, labels] of cases) {
      const s = structuredClone(sky);
      s.beats[i]!.visual.diagram!.items = labels.map(item);
      const hit = errors(lintScript(s, opts)).find((x) => x.code === 'diagram_shape');
      expect(hit, `beat index ${i}`).toBeDefined();
      expect(hit!.beatId).toBe(s.beats[i]!.id);
    }
  });

  it('a diagram beat with visual.labels is diagram_shape', () => {
    const s = structuredClone(sky);
    s.beats[3]!.visual.labels = ['Tiny air bits'];
    expect(codes(lintScript(s, opts))).toContain('diagram_shape');
  });

  it('a value not spoken in the beat is diagram_value, naming the spoken number', () => {
    const s = structuredClone(sky);
    s.beats[4]!.visual.diagram!.items[1]!.value = '3x'; // b5 says "five times"
    const hit = errors(lintScript(s, opts)).find((i) => i.code === 'diagram_value');
    expect(hit).toBeDefined();
    expect(hit!.beatId).toBe('b5');
    expect(hit!.message).toContain('3x');
    expect(hit!.message).toContain('5');
  });
});

describe('lintScript cutaways (D-07, D-08)', () => {
  const cut = { stockQuery: 'ocean waves beach', frame: 'window' as const, label: 'Real ocean' };

  it('more than 2 cutaways is cutaway_count', () => {
    const s = structuredClone(sky);
    for (const i of [3, 4, 5]) s.beats[i]!.cutaway = { ...cut };
    expect(codes(lintScript(s, opts))).toContain('cutaway_count');
  });

  it('a cutaway on beat 1 or a hook beat is cutaway_hook', () => {
    const s = structuredClone(sky);
    s.beats[0]!.cutaway = { ...cut };
    expect(codes(lintScript(s, opts))).toContain('cutaway_hook');
    const t = structuredClone(sky);
    t.beats[1]!.role = 'hook';
    t.beats[1]!.cutaway = { ...cut };
    const hit = errors(lintScript(t, opts)).find((i) => i.code === 'cutaway_hook');
    expect(hit?.beatId).toBe('b2');
  });

  it.each(['ocean', 'a b c d e', 'ocean<script>', `ocean ${'w'.repeat(60)}`])('stockQuery %s is cutaway_query', (q) => {
    const s = structuredClone(sky);
    s.beats[4]!.cutaway!.stockQuery = q;
    expect(codes(lintScript(s, opts))).toContain('cutaway_query');
  });
});

describe('lintScript cast emoji', () => {
  it.each(['', '🌊🌊', 'ab'])('emoji %j is cast_emoji', (e) => {
    const s = structuredClone(sky);
    s.cast[0]!.emoji = e;
    expect(codes(lintScript(s, opts))).toContain('cast_emoji');
  });

  it('a single emoji and a ZWJ sequence pass', () => {
    const scientist = String.fromCodePoint(0x1f469, 0x200d, 0x1f52c);
    for (const e of ['🧂', scientist]) {
      const s = structuredClone(sky);
      s.cast[0]!.emoji = e;
      expect(codes(lintScript(s, opts))).not.toContain('cast_emoji');
    }
  });
});
