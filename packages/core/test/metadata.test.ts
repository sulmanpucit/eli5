import { describe, expect, it } from 'vitest';
import { AI_VOICE_LINE, CATEGORY_HASHTAG, LIMITS, buildYouTubeMetadata } from '../src/index.js';

const base = {
  question: 'Why is the sky blue?',
  category: 'science-nature',
  summary: 'Sunlight bounces off tiny bits of air, and blue light bounces the most.',
  creditLine: null,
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
    const md = buildYouTubeMetadata({ ...base, creditLine: 'Music: Calm Circuit by Someone' });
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
    const md = buildYouTubeMetadata({ ...base, summary: 'é'.repeat(4000), creditLine: 'Music: X by Y' });
    expect(bytes(md.description)).toBeLessThanOrEqual(LIMITS.youtube.descriptionBytes);
    expect(md.description).toContain('Music: X by Y');
    expect(md.description).toContain(AI_VOICE_LINE);
    expect(md.description.endsWith('#Shorts #ELI5 #Science')).toBe(true);
  });

  it('tags stay within 500 chars', () => {
    const md = buildYouTubeMetadata(base);
    expect(md.tags).toEqual(['eli5', 'explained', 'science-nature']);
    expect(md.tags.join('').length).toBeLessThanOrEqual(LIMITS.youtube.tagsChars);
  });
});
