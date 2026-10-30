import { z } from 'zod';

export const FakeYoutubePublisherConfigSchema = z.object({
  provider: z.literal('fake'),
});

/**
 * Real YouTube Data API publisher (PUB-01). selfDeclaredMadeForKids is deliberately NOT
 * configurable: the adapter always sends false (D-02).
 */
export const YoutubePublisherConfigSchema = z.object({
  provider: z.literal('youtube'),
  /** D-15 / Pitfall 4: always sent; the API itself would default to public. */
  privacy: z.enum(['private', 'unlisted', 'public']).default('private'),
  /** D-19: AI-content disclosure. */
  containsSyntheticMedia: z.boolean().default(true),
  /** 27 = Education. */
  categoryId: z.string().default('27'),
  notifySubscribers: z.boolean().default(false),
  /** Channel id to publish as. Unset → the most recently authorized YouTube token. */
  accountId: z.string().optional(),
});
export type YoutubePublisherConfig = z.infer<typeof YoutubePublisherConfigSchema>;

export const PublisherYoutubeConfigSchema = z.discriminatedUnion('provider', [
  FakeYoutubePublisherConfigSchema,
  YoutubePublisherConfigSchema,
]);
export type PublisherYoutubeConfig = z.infer<typeof PublisherYoutubeConfigSchema>;

export const PublisherConfigSchema = z.object({
  youtube: PublisherYoutubeConfigSchema.prefault({ provider: 'fake' }),
});
export type PublisherConfig = z.infer<typeof PublisherConfigSchema>;
