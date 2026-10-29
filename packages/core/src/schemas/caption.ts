import { z } from 'zod';

/**
 * Word-level caption in @remotion/captions `Caption` shape.
 * Leading-space rule: the first token has no leading space; every later token starts with ' '.
 */
export const CaptionSchema = z.object({
  text: z.string(),
  startMs: z.number(),
  endMs: z.number(),
  timestampMs: z.number().nullable(),
  confidence: z.number().nullable(),
});
export type Caption = z.infer<typeof CaptionSchema>;
