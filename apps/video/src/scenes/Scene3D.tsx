import React, { useMemo } from 'react';
import { AbsoluteFill, random, useCurrentFrame, useVideoConfig } from 'remotion';
import { ThreeCanvas } from '@remotion/three';
import { TITLE_CARD_MS, type RenderBeat, type SceneProps, type StyleSeed } from '@eli5/core';
import { FONT_FAMILY } from '../fonts';
import { Icon } from '../paper/Icon';
import { SH_DX, SH_DY, paperShadow, usePalette } from '../paper/PaletteContext';
import { CONTENT_BOX, Pill, clampCenter, pillWidth } from '../paper/paper';
import { CameraRig, FRAME_H, FRAME_W, cameraAt, projectToScreen } from '../three/CameraRig';
import { Island, PIP_HEAD, PIP_POS } from '../three/Island';
import { Lights } from '../three/Lights';
import { PipLite, pipMood } from '../three/PipLite';
import { TitleCard } from '../TitleCard';
import { pop, type Vec3 } from '../timeline';

/** D-03: default drawing-buffer scale of the full-frame canvas (config render.threeDpr). */
export const DEFAULT_THREE_DPR = 0.75;

/** Sticker card size (px): icon disc plus its label pill. */
const STICKER = { w: 250, h: 300, icon: 150 };
/** Nothing is placed within this distance (px) of Pip's head on screen (D-03: keep his face clear). */
const PIP_FACE_CLEAR = 210;
const MAX_STICKERS = 4;

/** Vertical band the captions use for each position (CaptionPage tops 270 / 1150, up to 3 lines). */
const CAPTION_BAND: Record<StyleSeed['captionPosition'], [number, number]> = { top: [240, 560], middle: [1120, 1450] };

/** Sticker slot centres in preference order; filtered per frame layout below. */
const SLOTS: ReadonlyArray<readonly [number, number]> = [
  [215, 420],
  [765, 430],
  [490, 380],
  [195, 800],
  [785, 800],
  [215, 1270],
  [765, 1270],
];

/** Distance from a point to an axis-aligned box centred on (cx, cy). */
function distToBox(px: number, py: number, cx: number, cy: number, w: number, h: number): number {
  const dx = Math.max(0, Math.abs(px - cx) - w / 2);
  const dy = Math.max(0, Math.abs(py - cy) - h / 2);
  return Math.hypot(dx, dy);
}

export interface StickerSlot {
  x: number;
  y: number;
}

/** A box centred on (x, y). */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const HEADLINE_SIZE = 64;

/**
 * Where a non-opening title_card puts its emphasis headline: the top of the content box (middle
 * captions) or below Pip's feet (top captions). Stickers avoid this box.
 */
function headlineBox(text: string, captionPosition: StyleSeed['captionPosition']): Box {
  const w = Math.min(CONTENT_BOX.x1 - CONTENT_BOX.x0, pillWidth(text, HEADLINE_SIZE));
  const h = HEADLINE_SIZE * 1.15 + 40;
  const c = clampCenter((CONTENT_BOX.x0 + CONTENT_BOX.x1) / 2, captionPosition === 'top' ? 1320 : 310, w, h);
  return { x: c.x, y: c.y, w, h };
}

/**
 * Sticker positions for a beat: inside the key-content box (x 60-900, y 240-1420), out of the caption
 * band, and at least PIP_FACE_CLEAR from where Pip's head is on screen at any time in the beat (D-03).
 */
export function stickerSlots(
  n: number,
  heads: ReadonlyArray<{ x: number; y: number }>,
  captionPosition: StyleSeed['captionPosition'],
  reserved: ReadonlyArray<Box> = [],
): StickerSlot[] {
  const [b0, b1] = CAPTION_BAND[captionPosition];
  const out: StickerSlot[] = [];
  for (const [sx, sy] of SLOTS) {
    if (out.length >= n) break;
    const c = clampCenter(sx, sy, STICKER.w, STICKER.h);
    if (c.y + STICKER.h / 2 > b0 && c.y - STICKER.h / 2 < b1) continue;
    if (heads.some((h) => distToBox(h.x, h.y, c.x, c.y, STICKER.w, STICKER.h) < PIP_FACE_CLEAR)) continue;
    if (reserved.some((r) => Math.abs(r.x - c.x) < (r.w + STICKER.w) / 2 && Math.abs(r.y - c.y) < (r.h + STICKER.h) / 2)) continue;
    out.push(c);
  }
  return out;
}

/** Sticker reveal times (s, beat-local): evenly spread over the spoken part, after the title card. */
function stickerCues(beat: RenderBeat, n: number, fromS: number): number[] {
  const speechEnd = (beat.speechEndMs - beat.startMs) / 1000;
  const end = Math.max(fromS + 0.6, speechEnd - 0.8);
  return Array.from({ length: n }, (_, i) => fromS + ((end - fromS) * i) / Math.max(1, n));
}

/**
 * VID-02 / D-01..D-03: a lite-3D beat. Pip on his island (setting decor, palette ground and sky) with
 * a slow camera move, and the beat's cast as cut-paper sticker cards (DOM overlay at full resolution)
 * popping on cue. Spike A rules: one full-frame WebGL canvas at threeDpr, toon/basic materials, no
 * shadow maps. Pure function of the frame (no clock, no unseeded randomness, no render-loop hooks).
 */
export const Scene3D: React.FC<SceneProps> = ({ beat, style, icons, threeDpr }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const durS = Math.max(0.5, (beat.endMs - beat.startMs) / 1000);
  const { palette, setting, seed } = style;

  const cam = cameraAt(seed.cameraStyle, t, durS);
  const camV: Vec3 = cam.pos;
  // Pip's head on screen across the beat (start, middle, end), for the sticker exclusion zone.
  const heads = useMemo(
    () => [0, 0.5, 1].map((k) => projectToScreen(cameraAt(seed.cameraStyle, k * durS, durS), PIP_HEAD)),
    [seed.cameraStyle, durS],
  );

  const isOpening = beat.scene === 'title_card' && beat.startMs === 0;
  const fromS = isOpening ? TITLE_CARD_MS / 1000 + 0.2 : 0.35;
  const headlineText = beat.scene === 'title_card' && !isOpening ? beat.emphasis.trim() : '';
  const headline = headlineText ? headlineBox(headlineText, seed.captionPosition) : null;
  const cast = beat.cast.slice(0, MAX_STICKERS);
  const slots = stickerSlots(cast.length, heads, seed.captionPosition, headline ? [headline] : []);
  const cues = stickerCues(beat, slots.length, fromS);

  // Pip looks toward the newest sticker (clamped to keep his face on camera), else at the camera.
  let look: Vec3 = [camV[0], 1.4, camV[2]];
  for (let i = 0; i < slots.length; i++) {
    if (t >= cues[i]!) look = [slots[i]!.x < FRAME_W / 2 ? -3 : 3, 2.6, 3];
  }
  const mood = pipMood(beat, t);

  return (
    <AbsoluteFill style={{ backgroundColor: palette.sky }}>
      <ThreeCanvas
        width={FRAME_W}
        height={FRAME_H}
        dpr={threeDpr ?? DEFAULT_THREE_DPR}
        flat
        gl={{ antialias: true, preserveDrawingBuffer: true }}
        camera={{ fov: 46, near: 0.1, far: 200, position: [0, 3, 9] }}
      >
        <color attach="background" args={[palette.sky]} />
        <CameraRig cam={cam} />
        <Lights />
        <Island setting={setting} palette={palette} t={t} />
        <PipLite t={t} position={PIP_POS} lookAt={look} camPos={camV} spark={mood.spark} squint={mood.squint} wave={mood.wave} maxAway={0.55} />
      </ThreeCanvas>
      {isOpening ? <TitleCard hook={beat.narration} color={palette.ink} shadow={palette.paper} /> : null}
      {headline ? <Headline beat={beat} text={headlineText} box={headline} t={t} /> : null}
      {cast.map((c, i) => {
        const slot = slots[i];
        if (!slot) return null;
        const icon = icons[c.id];
        return <Sticker key={c.id} id={`${beat.id}-${c.id}`} x={slot.x} y={slot.y} label={c.label} icon={icon} k={pop(t, cues[i]!, 0.45)} t={t} />;
      })}
    </AbsoluteFill>
  );
};

/** A closing/title beat that is not the opener: the emphasis phrase as a big pill on its cue. */
const Headline: React.FC<{ beat: RenderBeat; text: string; box: Box; t: number }> = ({ beat, text, box, t }) => {
  const cue = beat.emphasisMs === null ? 0.3 : Math.max(0, (beat.emphasisMs - beat.startMs) / 1000 - 0.1);
  return <Pill x={box.x} y={box.y} text={text} k={pop(t, cue, 0.45)} size={HEADLINE_SIZE} rot={-2} />;
};

/** A cast sticker: the icon on a paper disc plus its label pill; idles with a small bob and tilt. */
const Sticker: React.FC<{ id: string; x: number; y: number; label: string; icon: SceneProps['icons'][string] | undefined; k: number; t: number }> = ({
  id,
  x,
  y,
  label,
  icon,
  k,
  t,
}) => {
  if (k <= 0.001) return null;
  const tilt = (random(`sticker-tilt-${id}`) * 2 - 1) * 6;
  const phase = random(`sticker-phase-${id}`) * Math.PI * 2;
  const bob = Math.sin(t * 1.8 + phase) * 8;
  return (
    <div
      style={{
        position: 'absolute',
        left: x - STICKER.w / 2,
        top: y - STICKER.h / 2,
        width: STICKER.w,
        height: STICKER.h,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start',
        transform: `translateY(${bob}px) rotate(${tilt + Math.sin(t * 1.1 + phase) * 1.5}deg) scale(${k})`,
      }}
    >
      {icon ? <Icon icon={icon} size={STICKER.icon} /> : <div style={{ height: STICKER.icon * 1.4 }} />}
      <StickerLabel text={label} />
    </div>
  );
};

/** The sticker's label pill (React text node; sized to fit the sticker width). */
const StickerLabel: React.FC<{ text: string }> = ({ text }) => {
  const { ink, paper } = usePalette();
  const size = text.length <= 8 ? 40 : text.length <= 13 ? 34 : 28;
  return (
    <div
      style={{
        marginTop: -18,
        maxWidth: STICKER.w,
        background: paper,
        border: `6px solid ${ink}`,
        borderRadius: 999,
        padding: '6px 20px',
        fontFamily: FONT_FAMILY,
        fontWeight: 900,
        fontSize: size,
        lineHeight: 1.1,
        color: ink,
        textAlign: 'center',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        boxShadow: `${SH_DX}px ${SH_DY}px 0 ${paperShadow(ink)}`,
      }}
    >
      {text}
    </div>
  );
};

