import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STYLE,
  MIN_BG_LUMA,
  RenderPropsSchema,
  ResolvedStyleSchema,
  bt709Luma,
  type RenderProps,
} from '../src/index.js';

function props(over: Partial<RenderProps> = {}): unknown {
  return {
    fps: 30,
    durationMs: 3000,
    audioFile: 'narration.wav',
    captions: [{ text: 'Hi', startMs: 0, endMs: 300, timestampMs: null, confidence: null }],
    captionPaging: { mode: 'sentence', windowMs: 1400, minWords: 3, maxWords: 5 },
    hiddenUntilMs: 0,
    beats: [
      {
        id: 'b1',
        role: 'hook',
        scene: 'title_card',
        renderer: '3d',
        narration: 'Hi',
        startMs: 0,
        endMs: 3000,
        speechEndMs: 300,
        firstWord: 0,
        lastWord: 0,
        emphasis: 'Hi',
        emphasisMs: 0,
        cast: [],
        diagram: null,
        itemCuesMs: [],
        cutaway: null,
      },
    ],
    style: DEFAULT_STYLE,
    icons: { salt: { body: '<path d="M0 0"/>', width: 32, height: 32 } },
    clips: {},
    ...over,
  };
}

const clip = (file: string) => ({ b1: { file, width: 720, height: 960, frame: 'window', label: 'Real ocean' } });

describe('RenderPropsSchema v2', () => {
  it('accepts valid v2 props with a relative clip file', () => {
    expect(RenderPropsSchema.safeParse(props({ clips: clip('clips/b1.mp4') as RenderProps['clips'] })).success).toBe(true);
  });

  it.each([
    ['a URL', 'https://example.com/x.mp4'],
    ['an absolute path', '/etc/passwd'],
    ['a Windows absolute path', 'C:\\x.mp4'],
    ['".."', 'clips/../../x.mp4'],
  ])('rejects a clip file that is %s (T-03-13)', (_label, file) => {
    const r = RenderPropsSchema.safeParse(props({ clips: clip(file) as RenderProps['clips'] }));
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]!.message).toMatch(/^file must/);
  });

  it('rejects a URL audioFile', () => {
    expect(RenderPropsSchema.safeParse(props({ audioFile: 'file:///x.wav' })).success).toBe(false);
  });

  it('requires fps and captionPaging (WR-10)', () => {
    const p = props() as Record<string, unknown>;
    delete p.fps;
    expect(RenderPropsSchema.safeParse(p).success).toBe(false);
    const q = props() as Record<string, unknown>;
    delete q.captionPaging;
    expect(RenderPropsSchema.safeParse(q).success).toBe(false);
  });
});

describe('DEFAULT_STYLE', () => {
  it('is a valid ResolvedStyle', () => {
    expect(ResolvedStyleSchema.parse(DEFAULT_STYLE)).toEqual(DEFAULT_STYLE);
  });

  it('has bg and sky above the luma floor (Pitfall 1)', () => {
    expect(bt709Luma(DEFAULT_STYLE.palette.bg)).toBeGreaterThanOrEqual(MIN_BG_LUMA);
    expect(bt709Luma(DEFAULT_STYLE.palette.sky)).toBeGreaterThanOrEqual(MIN_BG_LUMA);
    // The Phase 1 navy #0B1026 is below it.
    expect(bt709Luma('#0B1026')).toBeLessThan(MIN_BG_LUMA);
  });

  it('rejects a palette colour that is not #rrggbb', () => {
    const bad = { ...DEFAULT_STYLE, palette: { ...DEFAULT_STYLE.palette, bg: 'red' } };
    expect(ResolvedStyleSchema.safeParse(bad).success).toBe(false);
  });
});
