import React from 'react';
import { AbsoluteFill, Freeze } from 'remotion';
import { coverWords, type CoverProps, type RenderBeat } from '@eli5/core';
import { FONT_FAMILY, strokeWordSpacing } from './fonts';
import { CONTENT_BOX } from './paper/paper';
import { PaletteProvider, SH_DX, SH_DY, paperShadow } from './paper/PaletteContext';
import { MiniPip } from './scenes/MiniPip';

/** Cover text size: a step-down like the title card, one size larger (it is the whole frame). */
export function coverFontSize(question: string): number {
  const n = question.length;
  if (n <= 30) return 124;
  if (n <= 50) return 106;
  if (n <= 70) return 90;
  return 74;
}

/**
 * MiniPip reads Pip's reaction from a beat and its local time. The cover is one frame, so Pip is frozen
 * at FREEZE_FRAME (0.9 s at 30 fps: his pop-in is done) on a stand-in beat that gives the pose.
 */
export const COVER_FREEZE_FRAME = 27;
const POSE_BEAT: Record<CoverProps['pipPose'], Pick<RenderBeat, 'role' | 'emphasisMs'>> = {
  curious: { role: 'question', emphasisMs: null },
  spark: { role: 'reveal', emphasisMs: 400 },
  wave: { role: 'hook', emphasisMs: null },
};

const CARD = Object.freeze({ left: CONTENT_BOX.x0, top: CONTENT_BOX.y0 + 20, width: CONTENT_BOX.x1 - CONTENT_BOX.x0, maxHeight: 660 });
const PIP_BOX = Object.freeze({ w: 500, h: 600 });

/** Split the question into text runs, marking the first occurrence of the key word. */
export function coverRuns(question: string, keyWord: string): Array<{ text: string; key: boolean }> {
  if (!coverWords(question).includes(keyWord)) return [{ text: question, key: false }];
  const re = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(question)) !== null) {
    if (m[0] === keyWord) {
      const runs = [
        { text: question.slice(0, m.index), key: false },
        { text: m[0], key: true },
        { text: question.slice(m.index + m[0].length), key: false },
      ];
      return runs.filter((r) => r.text.length > 0);
    }
  }
  return [{ text: question, key: false }];
}

/**
 * VID-05 / D-19: the designed cover card (YouTube thumbnail). Palette background, a cut-paper card with
 * the question in large bold caption-style text (key word in captionHi), and 3D Pip reacting below it,
 * all inside the key-content box. Static: no fades, a single frame. Text is React text nodes only.
 */
export const Cover: React.FC<CoverProps> = ({ question, keyWord, style, pipPose }) => {
  const pal = style.palette;
  const size = coverFontSize(question);
  const pipLeft = style.seed.pipSide === 'left' ? CONTENT_BOX.x0 + 10 : CONTENT_BOX.x1 - 10 - PIP_BOX.w;
  const pipTop = CONTENT_BOX.y1 - PIP_BOX.h;
  const markLeft = style.seed.pipSide === 'left' ? CONTENT_BOX.x1 - 260 : CONTENT_BOX.x0 + 30;
  const beat: RenderBeat = {
    id: 'cover',
    scene: 'title_card',
    renderer: 'diagram2d',
    narration: question,
    startMs: 0,
    endMs: 3000,
    speechEndMs: 3000,
    firstWord: 0,
    lastWord: 0,
    emphasis: keyWord,
    cast: [],
    diagram: null,
    itemCuesMs: [],
    cutaway: null,
    ...POSE_BEAT[pipPose],
  };
  const coverStroke = Math.round(size / 6);
  const strokeText = (color: string): React.CSSProperties => ({
    color,
    WebkitTextStroke: `${coverStroke}px ${pal.captionStroke}`,
    paintOrder: 'stroke fill',
  });

  return (
    <PaletteProvider palette={pal}>
      <AbsoluteFill style={{ backgroundColor: pal.bg, overflow: 'hidden' }}>
        {/* Soft paper confetti in the palette accents (flat shapes, no blur). */}
        <div style={{ position: 'absolute', left: -120, top: 1180, width: 520, height: 520, borderRadius: '50%', background: pal.bgAlt }} />
        <div style={{ position: 'absolute', left: 760, top: 80, width: 420, height: 420, borderRadius: '50%', background: pal.bgAlt }} />
        <div style={{ position: 'absolute', left: 820, top: 1500, width: 90, height: 90, borderRadius: '50%', background: pal.accent2, border: `6px solid ${pal.ink}` }} />
        <div style={{ position: 'absolute', left: 120, top: 150, width: 60, height: 60, borderRadius: '50%', background: pal.accent3, border: `6px solid ${pal.ink}` }} />

        {/* The question card. */}
        <div
          style={{
            position: 'absolute',
            left: CARD.left,
            top: CARD.top,
            width: CARD.width,
            maxHeight: CARD.maxHeight,
            boxSizing: 'border-box',
            padding: '48px 44px 56px',
            background: pal.paper,
            border: `8px solid ${pal.ink}`,
            borderRadius: 48,
            boxShadow: `${SH_DX * 1.6}px ${SH_DY * 1.6}px 0 ${paperShadow(pal.ink)}`,
            transform: 'rotate(-2deg)',
            overflow: 'hidden',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div
            style={{
              fontFamily: FONT_FAMILY,
              fontWeight: 900,
              fontSize: size,
              lineHeight: 1.08,
              // The thick stroke eats into the spaces; open them up a little.
              wordSpacing: strokeWordSpacing(coverStroke),
              textAlign: 'center',
              overflowWrap: 'break-word',
              ...strokeText(pal.captionText),
            }}
          >
            {coverRuns(question, keyWord).map((r, i) =>
              r.key ? (
                <span key={i} style={strokeText(pal.captionHi)}>
                  {r.text}
                </span>
              ) : (
                <span key={i}>{r.text}</span>
              ),
            )}
          </div>
        </div>

        {/* A big paper "?" on the side away from Pip. */}
        <div
          style={{
            position: 'absolute',
            left: markLeft,
            top: CONTENT_BOX.y1 - 520,
            width: 230,
            height: 230,
            borderRadius: '50%',
            background: pal.accent1,
            border: `8px solid ${pal.ink}`,
            boxShadow: `${SH_DX}px ${SH_DY}px 0 ${paperShadow(pal.ink)}`,
            transform: 'rotate(8deg)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: FONT_FAMILY,
            fontWeight: 900,
            fontSize: 170,
            lineHeight: 1,
            color: pal.paper,
            WebkitTextStroke: `14px ${pal.ink}`,
            paintOrder: 'stroke fill',
          }}
        >
          ?
        </div>

        {/* 3D Pip reacting, frozen at a pose frame. */}
        <Freeze frame={COVER_FREEZE_FRAME}>
          <MiniPip
            beat={beat}
            box={{ left: pipLeft, top: pipTop, w: PIP_BOX.w, h: PIP_BOX.h }}
            lookSide={style.seed.pipSide === 'left' ? 'right' : 'left'}
            prop={style.seed.propId}
          />
        </Freeze>
      </AbsoluteFill>
    </PaletteProvider>
  );
};
