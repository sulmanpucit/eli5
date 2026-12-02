import { z } from 'zod';
import { StaticFileNameSchema } from './render-props.js';

export const MusicPlatformSchema = z.enum(['youtube', 'tiktok', 'instagram', 'facebook']);
export type MusicPlatform = z.infer<typeof MusicPlatformSchema>;

/**
 * D-15: one entry of music/manifest.json. `file` is repo-relative and must live under music/
 * (T-02-18: no URL, no absolute path, no ".."). durationSec / loudnessLufs are filled by
 * `pnpm eli5 music scan`. allowedPlatforms guards the YouTube-only Audio Library licence (T-02-21).
 */
export const MusicTrackSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{3,40}$/),
    file: StaticFileNameSchema.refine((f) => f.startsWith('music/') && f.length > 'music/'.length, 'file must be under music/'),
    title: z.string().min(1),
    artist: z.string().min(1),
    source: z.string().min(1),
    license: z.string().min(1),
    attributionRequired: z.boolean(),
    creditLine: z.string().nullable(),
    durationSec: z.number().positive().nullable(),
    loudnessLufs: z.number().nullable(),
    startSec: z.number().nonnegative().default(0),
    allowedPlatforms: z.array(MusicPlatformSchema).default(['youtube']),
  })
  .refine((t) => !t.attributionRequired || (t.creditLine !== null && t.creditLine.trim() !== ''), {
    message: 'attributionRequired tracks need a creditLine',
    path: ['creditLine'],
  });
export type MusicTrackEntry = z.infer<typeof MusicTrackSchema>;

export const MusicManifestSchema = z.array(MusicTrackSchema).refine((ts) => new Set(ts.map((t) => t.id)).size === ts.length, {
  message: 'track ids must be unique',
});
export type MusicManifest = z.infer<typeof MusicManifestSchema>;
