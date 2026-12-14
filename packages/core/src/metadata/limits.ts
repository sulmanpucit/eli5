import type { PublishMetadata } from '../ports/publisher.js';

/**
 * CONT-05 platform metadata limits. YouTube: developers.google.com/youtube/v3/docs/videos;
 * TikTok: content-posting direct post. Instagram / Facebook values are ASSUMED (third-party sources),
 * only used from Phase 6.
 */
export const LIMITS = {
  youtube: { title: 100, descriptionBytes: 5000, tagsChars: 500, maxHashtags: 60 },
  tiktok: { caption: 2200 },
  instagram: { caption: 2200, maxHashtags: 30 },
  /** ASSUMED, conservative. */
  facebook: { description: 2200 },
} as const;

/** T-01-11 / T-02-20: YouTube rejects '<' and '>' in titles and descriptions; stripping also limits markup injection. */
export const stripAngles = (s: string): string => s.replace(/[<>]/g, '');

/** D-18: one relevant hashtag per seed category. Unknown categories (cli, fake) get a neutral tag. */
export const CATEGORY_HASHTAG: Readonly<Record<string, string>> = {
  'science-nature': '#Science',
  'tech-how-things-work': '#HowThingsWork',
  'everyday-life-body': '#HumanBody',
  'history-society': '#History',
};
const FALLBACK_HASHTAG = '#Explained';

export const AI_VOICE_LINE = 'Narration voice is AI-generated.';

export interface YouTubeMetadataInput {
  question: string;
  category: string;
  summary: string;
  /**
   * D-11 / D-15: attribution lines for the description tail, in order: the music line (only when the
   * track requires attribution) and one 'Footage: ...' line per stock clip author. Duplicates are dropped.
   */
  creditLines: readonly string[];
}

/** Longest single credit line and the byte budget for all of them (the summary keeps the rest). */
const MAX_CREDIT_CHARS = 200;
const MAX_CREDITS_BYTES = 1500;

const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length;

/** D-02: prefix of the hidden per-job tag and description marker that make an upload findable by job id. */
export const JOB_TAG_PREFIX = 'eli5job-';
/**
 * D-02 / Pitfall 4: bytes kept free in the description for the job marker line
 * ('\n\nref: eli5job-' + a 23-char job id = 38 bytes; 48 leaves headroom).
 */
export const JOB_MARKER_RESERVE_BYTES = 48;

/** D-02: the hidden tag that identifies a job's upload, e.g. 'eli5job-j_20261215120000_abc123'. */
export const jobTag = (jobId: string): string => `${JOB_TAG_PREFIX}${jobId}`;

/** YouTube counts a comma between tags and wraps a tag containing a space in quotes. */
const tagCost = (t: string): number => t.length + (t.includes(' ') ? 2 : 0);

/**
 * D-02 / Pitfall 4: the job tag goes FIRST (so the 500-char cap never drops it), any duplicate of it is
 * removed, and trailing tags are dropped until the total fits LIMITS.youtube.tagsChars.
 */
export function withJobTag(tags: readonly string[], jobId: string): string[] {
  const first = jobTag(jobId);
  const out = [first];
  let chars = tagCost(first);
  for (const t of tags) {
    if (t === first || out.includes(t)) continue;
    const cost = 1 + tagCost(t);
    if (chars + cost > LIMITS.youtube.tagsChars) break;
    out.push(t);
    chars += cost;
  }
  return out;
}

/**
 * D-02: append the marker line 'ref: eli5job-<jobId>' after a blank line (the second lookup key).
 * Idempotent; if the description would exceed the 5000-byte cap, the description is cut first so the
 * marker always survives.
 */
export function withJobMarker(description: string, jobId: string): string {
  const marker = `ref: ${jobTag(jobId)}`;
  if (description.split('\n').includes(marker)) return description;
  const suffix = `\n\n${marker}`;
  const body = truncateBytes(description, Math.max(0, LIMITS.youtube.descriptionBytes - utf8Bytes(suffix)));
  return `${body}${suffix}`;
}

/** Cut `s` so it fits `maxBytes` UTF-8 bytes without splitting a code point. */
function truncateBytes(s: string, maxBytes: number): string {
  if (utf8Bytes(s) <= maxBytes) return s;
  let out = '';
  for (const ch of s) {
    if (utf8Bytes(out + ch) > maxBytes) break;
    out += ch;
  }
  return out.trimEnd();
}

/** Remove pictographic emoji (D-18: no emoji in metadata). */
const stripEmoji = (s: string): string => s.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '');

const clean = (s: string): string => stripEmoji(stripAngles(s)).replace(/\s+/g, ' ').trim();

/**
 * D-17 / D-18: title = the question (the YouTube publisher appends " #Shorts" itself); description =
 * summary, blank line, the credit lines (music, then footage; deduplicated), the AI-voice line, blank
 * line, hashtags.
 * Only the summary is truncated when the description exceeds the byte limit.
 */
export function buildYouTubeMetadata({ question, category, summary, creditLines }: YouTubeMetadataInput): PublishMetadata {
  const title = clean(question).slice(0, LIMITS.youtube.title).trim();
  const hashtags = ['#Shorts', '#ELI5', CATEGORY_HASHTAG[category] ?? FALLBACK_HASHTAG].join(' ');
  const credits: string[] = [];
  let creditBytes = 0;
  for (const raw of creditLines) {
    const line = clean(raw).slice(0, MAX_CREDIT_CHARS).trim();
    if (!line || credits.includes(line)) continue;
    if (creditBytes + utf8Bytes(line) + 1 > MAX_CREDITS_BYTES) break;
    credits.push(line);
    creditBytes += utf8Bytes(line) + 1;
  }
  const tail = [...credits, AI_VOICE_LINE].join('\n') + '\n\n' + hashtags;
  // D-02: keep room for the adapter's job marker line so it never pushes the description over the cap.
  const budget = LIMITS.youtube.descriptionBytes - JOB_MARKER_RESERVE_BYTES - utf8Bytes('\n\n' + tail);
  const body = truncateBytes(clean(summary), Math.max(0, budget));
  const description = `${body}\n\n${tail}`;

  const tags: string[] = [];
  let chars = 0;
  for (const t of ['eli5', 'explained', clean(category)]) {
    if (!t || chars + t.length > LIMITS.youtube.tagsChars) continue;
    tags.push(t);
    chars += t.length;
  }
  return { title, description, tags };
}
