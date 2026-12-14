import { describe, expect, it } from 'vitest';
import {
  AI_VOICE_LINE,
  CATEGORY_HASHTAG,
  JOB_MARKER_RESERVE_BYTES,
  LIMITS,
  buildYouTubeMetadata,
  jobTag,
  withJobMarker,
  withJobTag,
} from '../src/index.js';

const base = {
  question: 'Why is the sky blue?',
  category: 'science-nature',
  summary: 'Sunlight bounces off tiny bits of air, and blue light bounces the most.',
  creditLines: [] as string[],
};
const bytes = (s: string) => new TextEncoder().encode(s).length;
const hashtagsOf = (d: string) => d.match(/#\w+/g) ?? [];

describe('buildYouTubeMetadata (CONT-05, D-17, D-18)', () => {
  it('uses the question as the title (the publisher adds #Shorts)', () => {
    const md = buildYouTubeMetadata(base);
    expect(md.title).toBe('Why is the sky blue?');
  });

  it('follows the D-18 line order without a credit line', () => {
    const md = buildYouTubeMetadata(base);
    expect(md.description.split('\n')).toEqual([base.summary, '', AI_VOICE_LINE, '', '#Shorts #ELI5 #Science']);
    expect(AI_VOICE_LINE).toBe('Narration voice is AI-generated.');
  });

  it('puts the credit line before the AI-voice line when given', () => {
    const md = buildYouTubeMetadata({ ...base, creditLines: ['Music: Calm Circuit by Someone'] });
    expect(md.description.split('\n')).toEqual([
      base.summary,
      '',
      'Music: Calm Circuit by Someone',
      AI_VOICE_LINE,
      '',
      '#Shorts #ELI5 #Science',
    ]);
  });

  it.each(Object.entries(CATEGORY_HASHTAG))('maps %s to %s', (category, tag) => {
    const tags = hashtagsOf(buildYouTubeMetadata({ ...base, category }).description);
    expect(tags).toEqual(['#Shorts', '#ELI5', tag]);
  });

  it('expected category tags', () => {
    expect(CATEGORY_HASHTAG).toEqual({
      'science-nature': '#Science',
      'tech-how-things-work': '#HowThingsWork',
      'everyday-life-body': '#HumanBody',
      'history-society': '#History',
    });
  });

  it('has 3-5 hashtags even for a cli topic', () => {
    const n = hashtagsOf(buildYouTubeMetadata({ ...base, category: 'cli' }).description).length;
    expect(n).toBeGreaterThanOrEqual(3);
    expect(n).toBeLessThanOrEqual(5);
  });

  it('strips < > and emoji, and keeps the title within 100 chars', () => {
    const md = buildYouTubeMetadata({ ...base, question: 'Why <b>is</b> it 🌈 blue?' + 'x'.repeat(300), summary: 'A <i>neat</i> fact 🚀.' });
    expect(md.title.length).toBeLessThanOrEqual(LIMITS.youtube.title);
    expect(md.title + md.description).not.toMatch(/[<>]/);
    expect(md.title + md.description).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(md.description.startsWith('A ineat/i fact .')).toBe(true);
  });

  it('truncates only the summary to keep the description within 5000 UTF-8 bytes', () => {
    const md = buildYouTubeMetadata({ ...base, summary: 'é'.repeat(4000), creditLines: ['Music: X by Y'] });
    expect(bytes(md.description)).toBeLessThanOrEqual(LIMITS.youtube.descriptionBytes);
    expect(md.description).toContain('Music: X by Y');
    expect(md.description).toContain(AI_VOICE_LINE);
    expect(md.description.endsWith('#Shorts #ELI5 #Science')).toBe(true);
  });

  it('D-11: emits music and footage credit lines once each, in order, cleaned and within the byte limit', () => {
    const footage = 'Footage: Ann / Pexels (pexels.com)';
    const md = buildYouTubeMetadata({
      ...base,
      summary: 'é'.repeat(4000),
      creditLines: ['Music: Calm Circuit by Someone', footage, footage, 'Footage: <b>Bo</b> 🎥 / Pixabay'],
    });
    const lines = md.description.split('\n');
    const tail = lines.slice(lines.indexOf('') + 1);
    expect(tail).toEqual(['Music: Calm Circuit by Someone', footage, 'Footage: bBo/b / Pixabay', AI_VOICE_LINE, '', '#Shorts #ELI5 #Science']);
    expect(md.description.split(footage).length - 1).toBe(1);
    expect(md.description).not.toMatch(/[<>]/);
    expect(md.description).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(bytes(md.description)).toBeLessThanOrEqual(LIMITS.youtube.descriptionBytes);
  });

  it('tags stay within 500 chars', () => {
    const md = buildYouTubeMetadata(base);
    expect(md.tags).toEqual(['eli5', 'explained', 'science-nature']);
    expect(md.tags.join('').length).toBeLessThanOrEqual(LIMITS.youtube.tagsChars);
  });
});

describe('job tag and marker (D-02, Pitfall 4)', () => {
  const JOB = 'j_20261215120000_abc123';

  it('jobTag prefixes the job id', () => {
    expect(jobTag(JOB)).toBe('eli5job-j_20261215120000_abc123');
  });

  it('withJobTag puts the job tag first, removes duplicates and keeps the total within 500 chars', () => {
    expect(withJobTag(['eli5', jobTag(JOB), 'explained'], JOB)).toEqual([jobTag(JOB), 'eli5', 'explained']);
    const many = Array.from({ length: 60 }, (_, i) => `tag${String(i).padStart(2, '0')}xxxxx`);
    const out = withJobTag(many, JOB);
    expect(out[0]).toBe(jobTag(JOB));
    expect(out.length).toBeLessThan(many.length + 1);
    expect(out.join(',').length).toBeLessThanOrEqual(LIMITS.youtube.tagsChars);
    // A single tag that fills the whole budget is dropped, never the job tag.
    expect(withJobTag(['y'.repeat(500)], JOB)).toEqual([jobTag(JOB)]);
  });

  it('withJobMarker appends the marker after a blank line, once', () => {
    const d = withJobMarker('Body.\n\n#Shorts', JOB);
    expect(d).toBe('Body.\n\n#Shorts\n\nref: eli5job-j_20261215120000_abc123');
    expect(withJobMarker(d, JOB)).toBe(d);
  });

  it('a max-length summary plus the marker stays within 5000 UTF-8 bytes', () => {
    expect(JOB_MARKER_RESERVE_BYTES).toBeGreaterThanOrEqual(bytes(`\n\nref: ${jobTag(JOB)}`));
    const md = buildYouTubeMetadata({ ...base, summary: 'é'.repeat(3000), creditLines: ['Music: X by Y'] });
    const tagged = withJobMarker(md.description, JOB);
    expect(bytes(tagged)).toBeLessThanOrEqual(LIMITS.youtube.descriptionBytes);
    // The marker is appended without cutting the built description.
    expect(tagged.startsWith(md.description)).toBe(true);
    expect(tagged.endsWith(`ref: ${jobTag(JOB)}`)).toBe(true);
  });

  it('withJobMarker cuts an oversized (6000-byte) description so the marker survives the cap', () => {
    const tagged = withJobMarker('a'.repeat(6000), JOB);
    expect(bytes(tagged)).toBeLessThanOrEqual(LIMITS.youtube.descriptionBytes);
    expect(tagged.endsWith(`ref: ${jobTag(JOB)}`)).toBe(true);
  });
});
