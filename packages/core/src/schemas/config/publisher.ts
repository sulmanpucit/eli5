import { z } from 'zod';

export const FakeYoutubePublisherConfigSchema = z.object({
  provider: z.literal('fake'),
});

/** YouTube publisher config. Plan 05 adds the 'youtube' variant to this union (this file only). */
export const PublisherYoutubeConfigSchema = z.discriminatedUnion('provider', [FakeYoutubePublisherConfigSchema]);
export type PublisherYoutubeConfig = z.infer<typeof PublisherYoutubeConfigSchema>;

export const PublisherConfigSchema = z.object({
  youtube: PublisherYoutubeConfigSchema.prefault({ provider: 'fake' }),
});
export type PublisherConfig = z.infer<typeof PublisherConfigSchema>;
