import { z } from 'zod';
import { CaptionSchema } from './caption.js';

export const ThemeSchema = z.object({
  bgFrom: z.string().default('#0B1026'),
  bgTo: z.string().default('#3B1E7A'),
  text: z.string().default('#FFFFFF'),
  accent: z.string().default('#FFD400'),
  fontFamily: z.string().default('Inter'),
});
export type Theme = z.infer<typeof ThemeSchema>;

/**
 * A relative staticFile name inside the job's public dir (e.g. "narration.wav").
 * Never a URL, an absolute path or a path that climbs out with "..". (T-01-03)
 */
export const StaticFileNameSchema = z
  .string()
  .min(1)
  .refine((s) => !/^[a-z][a-z0-9+.-]*:/i.test(s), 'audioFile must not be a URL')
  .refine((s) => !s.startsWith('/') && !s.startsWith('\\') && !/^[a-z]:[\\/]/i.test(s), 'audioFile must be relative')
  .refine((s) => !s.split(/[\\/]/).includes('..'), 'audioFile must not contain ".."');

/** Props shared by the pipeline (render stage) and the Remotion composition. */
export const RenderPropsSchema = z.object({
  hook: z.string(),
  audioFile: StaticFileNameSchema.nullable(),
  captions: z.array(CaptionSchema),
  durationMs: z.number().positive(),
  theme: ThemeSchema,
});
export type RenderProps = z.infer<typeof RenderPropsSchema>;
