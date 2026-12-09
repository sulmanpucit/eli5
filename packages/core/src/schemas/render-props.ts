import { z } from 'zod';
import { CaptionSchema } from './caption.js';
import { BeatRoleSchema, CutawaySchema, DiagramSchema, SceneTypeSchema } from './script.js';
import { ResolvedStyleSchema } from './style.js';

/**
 * A relative staticFile name inside the job's public dir (e.g. "narration.wav", "clips/b5.mp4").
 * Never a URL, an absolute path or a path that climbs out with "..". (T-01-03, T-03-13)
 */
export const StaticFileNameSchema = z
  .string()
  .min(1)
  .refine((s) => !/^[a-z][a-z0-9+.-]*:/i.test(s), 'file must not be a URL')
  .refine((s) => !s.startsWith('/') && !s.startsWith('\\') && !/^[a-z]:[\\/]/i.test(s), 'file must be relative')
  .refine((s) => !s.split(/[\\/]/).includes('..'), 'file must not contain ".."');

/** WR-10: the caption paging the composition draws with (and QA checks coverage with). */
export const CaptionPagingSchema = z.object({
  mode: z.enum(['window', 'sentence']),
  windowMs: z.number().positive(),
  minWords: z.number().int().positive(),
  maxWords: z.number().int().positive(),
});
export type CaptionPaging = z.infer<typeof CaptionPagingSchema>;

/** VID-02: one script beat placed on the timeline (RESEARCH Pattern 1). Times are absolute ms. */
export const RenderBeatSchema = z.object({
  id: z.string(),
  role: BeatRoleSchema,
  scene: SceneTypeSchema,
  renderer: z.enum(['3d', 'diagram2d']),
  /** The beat's spoken text (the title_card scene shows the hook question). */
  narration: z.string(),
  startMs: z.number().nonnegative(),
  endMs: z.number().nonnegative(),
  speechEndMs: z.number().nonnegative(),
  firstWord: z.number().int().nonnegative(),
  lastWord: z.number().int().nonnegative(),
  emphasis: z.string(),
  /** When the emphasis phrase is spoken; null when it is not found in the beat's words. */
  emphasisMs: z.number().nullable(),
  cast: z.array(z.object({ id: z.string(), label: z.string() })),
  diagram: DiagramSchema.nullable(),
  /** One reveal time per diagram item (spoken cue, else an even spread over the beat). */
  itemCuesMs: z.array(z.number()),
  cutaway: CutawaySchema.nullable(),
});
export type RenderBeat = z.infer<typeof RenderBeatSchema>;

/** A Fluent Emoji Flat SVG body resolved in the pipeline (the icon package never enters the bundle). */
export const IconSchema = z.object({
  body: z.string(),
  width: z.number().positive(),
  height: z.number().positive(),
});
export type Icon = z.infer<typeof IconSchema>;

/** VID-03: a transcoded stock clip in the job's public dir, shown in a frame on its beat. */
export const ClipSchema = z.object({
  file: StaticFileNameSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  frame: z.enum(['phone', 'window', 'polaroid']),
  label: z.string(),
  /**
   * How long the card shows from the start of its beat (ms): min(stock.maxCutawaySec, stock.maxCutawayShare
   * x beat length). When absent the composition uses min(5 s, 60%) (cutawayShowMs).
   */
  showMs: z.number().positive().optional(),
});
export type Clip = z.infer<typeof ClipSchema>;

/** D-08 defaults (RESEARCH Open Question 1, assumption): a cutaway covers at most min(5 s, 60%) of its beat. */
export const CUTAWAY_MAX_MS = 5000;
export const CUTAWAY_MAX_SHARE = 0.6;

/** Card time for a beat of `beatMs`: min(maxMs, share x beat). */
export function cutawayShowMs(beatMs: number, maxMs: number = CUTAWAY_MAX_MS, share: number = CUTAWAY_MAX_SHARE): number {
  return Math.max(0, Math.min(maxMs, share * beatMs));
}

/** RenderProps v2: shared by the pipeline (props and render stages) and the Remotion composition. */
export const RenderPropsSchema = z.object({
  fps: z.number().int().positive(),
  durationMs: z.number().positive(),
  audioFile: StaticFileNameSchema.nullable(),
  captions: z.array(CaptionSchema),
  captionPaging: CaptionPagingSchema,
  /** Captions are not drawn before this time (the title card shows the hook words until then). */
  hiddenUntilMs: z.number().nonnegative(),
  beats: z.array(RenderBeatSchema),
  style: ResolvedStyleSchema,
  icons: z.record(z.string(), IconSchema),
  clips: z.record(z.string(), ClipSchema),
  /** D-03: drawing-buffer scale of the full-frame 3D canvas (config render.threeDpr); 0.75 when absent. */
  threeDpr: z.number().positive().max(2).optional(),
});
export type RenderProps = z.infer<typeof RenderPropsSchema>;

/** Props every scene component receives; frame time comes from useCurrentFrame() inside the beat Sequence. */
export interface SceneProps {
  beat: RenderBeat;
  style: RenderProps['style'];
  icons: RenderProps['icons'];
  clips: RenderProps['clips'];
  /** Full-frame WebGL canvas scale (config render.threeDpr); 0.75 when absent. */
  threeDpr?: number;
}

/** VID-05: split a question into its words (letters, digits and inner apostrophes/hyphens). */
export function coverWords(question: string): string[] {
  return question.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? [];
}

/**
 * VID-05 / D-19: props of the 1-frame Cover composition (the designed thumbnail card). The question is
 * drawn as a React text node only; keyWord must be one of its words (T-03-27).
 */
export const CoverPropsSchema = z
  .object({
    question: z.string().min(1).max(200),
    keyWord: z.string().min(1),
    style: ResolvedStyleSchema,
    pipPose: z.enum(['curious', 'spark', 'wave']),
  })
  .refine((p) => coverWords(p.question).includes(p.keyWord), { message: 'keyWord must be a word of the question', path: ['keyWord'] });
export type CoverProps = z.infer<typeof CoverPropsSchema>;
