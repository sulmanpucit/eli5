import { z } from 'zod';

/**
 * D-06 (script-audit.md §3.1): the beat script. The hook and the loop-back close are beats (roles),
 * because each one is also a scene. Numeric and length rules live in lintScript() (code), not in the
 * JSON schema, because structured-output support for minItems/maxLength is partial.
 */
export const BeatRoleSchema = z.enum(['hook', 'picture', 'question', 'wrong_guess', 'reveal', 'wow', 'callback', 'close']);
export type BeatRole = z.infer<typeof BeatRoleSchema>;

/** VID-02 needs the four diagram scene types; the rest are framing scenes. */
export const SceneTypeSchema = z.enum([
  'title_card',
  'analogy_scene',
  'labeled_diagram',
  'process_flow',
  'comparison',
  'scale_zoom',
  'character_moment',
]);
export type SceneType = z.infer<typeof SceneTypeSchema>;

export const DIAGRAM_SCENES: readonly SceneType[] = ['labeled_diagram', 'process_flow', 'comparison', 'scale_zoom'];

export const MotionSchema = z.enum([
  'appear',
  'swap',
  'split',
  'merge',
  'bounce',
  'travel',
  'zoom_in',
  'zoom_out',
  'compare',
  'converge',
  'grow',
  'shrink',
  'count_up',
  'loop',
]);
export type Motion = z.infer<typeof MotionSchema>;

const CastId = z.string().regex(/^[a-z][a-zA-Z0-9]{1,23}$/);

export const CastMemberSchema = z.object({
  id: CastId.describe('camelCase id reused by beats, e.g. "blueWave"'),
  label: z.string().describe('Short name, 1-3 words'),
  look: z.string().describe('One line: how it should be drawn, flat explainer style'),
  emoji: z.string().describe('ONE emoji that best pictures it, e.g. "🧂"'),
});
export type CastMember = z.infer<typeof CastMemberSchema>;

/** VID-02 / D-04: one part, step, side or level of a diagram scene. */
export const DiagramItemSchema = z.object({
  label: z.string().describe('1-3 words drawn on the diagram'),
  value: z
    .string()
    .nullable()
    .describe('An amount this beat says aloud, written the way it is said, e.g. "five times" -> "5x", "2 spoons"; null if none'),
  cast: CastId.nullable().describe('Cast id drawn for this item, or null'),
});
export type DiagramItem = z.infer<typeof DiagramItemSchema>;

/** VID-02: structured data for the four diagram scenes (counts are checked by lintScript). */
export const DiagramSchema = z.object({
  subject: CastId.nullable().describe('labeled_diagram: the thing labeled; scale_zoom: the biggest level; else null'),
  items: z
    .array(DiagramItemSchema)
    .describe('labeled_diagram: 2-4 parts; process_flow: 3-4 steps in order; comparison: 2-3 sides; scale_zoom: 2-4 levels, big to small'),
});
export type Diagram = z.infer<typeof DiagramSchema>;

/** VID-03 / D-07: a real-world stock footage cutaway shown inside a frame. */
export const CutawaySchema = z.object({
  stockQuery: z.string().describe('2-4 plain words naming something filmable, letters and digits only, e.g. "ocean waves beach"'),
  frame: z.enum(['phone', 'window', 'polaroid']).describe('The frame the real footage is shown in'),
  label: z.string().describe('1-3 word card label, e.g. "Real ocean"'),
});
export type Cutaway = z.infer<typeof CutawaySchema>;

export const VisualSchema = z.object({
  scene: SceneTypeSchema.describe('Scene type for this beat'),
  description: z.string().describe('1-2 sentences: what is on screen, what moves, where it ends'),
  cast: z.array(CastId).describe('Cast ids visible in this scene'),
  motion: MotionSchema.describe('The main movement in this scene'),
  labels: z
    .array(z.string())
    .describe('Non-diagram scenes only: up to 4 short labels, 1-3 words each, or an empty list. Diagram scenes put labels in diagram.items and leave this empty'),
  emphasis: z.string().describe('Exact word or phrase from this beat narration; the key animation fires on it'),
  diagram: DiagramSchema.nullable().describe(
    'Required for labeled_diagram, process_flow, comparison and scale_zoom scenes; null for every other scene',
  ),
});
export type Visual = z.infer<typeof VisualSchema>;

/** D-09: no onScreenText. Diagram labels only; full captions of every spoken word come from the voice timings. */
export const BeatSchema = z.object({
  id: z.string().regex(/^b\d{1,2}$/).describe('Beat id: b1, b2, ... in order'),
  role: BeatRoleSchema.describe('The job this beat does in the story'),
  narration: z.string().describe('Spoken text for this scene, 15-45 words, short simple sentences'),
  visual: VisualSchema.describe('The animated scene plan for this beat'),
  cutaway: CutawaySchema.nullable().describe('D-07: real footage for a "you have seen this" moment; at most 2 per script, never the hook; else null'),
});
export type Beat = z.infer<typeof BeatSchema>;

/** WR-06: no model-reported word count; countWords(scriptToNarration(s)) is the only word count. */
export const ScriptSchema = z.object({
  angle: z.string().describe('One line: the fresh angle this video takes on the question'),
  summary: z.string().describe('1-2 plain sentences, at most 30 words, used as the video description'),
  analogy: z
    .object({
      everydayThing: z.string().describe('The one everyday thing the explanation leans on'),
      explains: z.string().describe('What part of the real answer the analogy stands for'),
    })
    .describe('The single central analogy'),
  cast: z.array(CastMemberSchema).describe('Recurring things drawn in the scenes, defined once and reused by id'),
  beats: z.array(BeatSchema).describe('6-9 beats in story order, first role hook, last role close'),
});
export type Script = z.infer<typeof ScriptSchema>;

/** The narration text sent to TTS: every beat's narration, trimmed, non-empty, joined by one space. */
export function scriptToNarration(script: Script): string {
  return script.beats
    .map((b) => b.narration.trim())
    .filter((s) => s.length > 0)
    .join(' ');
}

/** WR-06: the one word counter used everywhere in the pipeline (whitespace split). */
export function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}
