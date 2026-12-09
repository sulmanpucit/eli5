import React, { useMemo } from 'react';
import { AbsoluteFill, random, useCurrentFrame, useVideoConfig } from 'remotion';
import { ThreeCanvas } from '@remotion/three';
import { TITLE_CARD_MS, type RenderBeat, type SceneProps, type SceneType, type StyleSeed } from '@eli5/core';
import { FONT_FAMILY } from '../fonts';
import { Icon } from '../paper/Icon';
import { SH_DX, SH_DY, paperShadow, usePalette } from '../paper/PaletteContext';
import { CONTENT_BOX, clampCenter, pillWidth } from '../paper/paper';
import { CameraRig, FRAME_H, FRAME_W, cameraAt, projectToScreen, type CamState } from '../three/CameraRig';
import { Island, PIP_HEAD, PIP_POS } from '../three/Island';
import { Lights } from '../three/Lights';
import { PipLite } from '../three/PipLite';
import { titleFontSize } from '../TitleCard';
import { life, lerp3, pop, ramp, type Vec3 } from '../timeline';
import { moodLook, pipMood } from './pipMood';

/** D-03: default drawing-buffer scale of the full-frame canvas (config render.threeDpr). */
export const DEFAULT_THREE_DPR = 0.75;

/** Sticker card size (px): icon disc plus its label pill. */
const STICKER = { w: 250, h: 300, icon: 150 };
/** Fallback size for an analogy sticker that does not fit at full size. */
const SMALL = 0.72;
/** The character_moment hero sticker is this much bigger. */
const HERO = 1.3;
/** Nothing is placed within this distance (px) of Pip's head on screen (D-03: keep his face clear). */
const PIP_FACE_CLEAR = 210;
/** Tightest clearance a fallback sticker may use (still off the face: Pip's head is about 110 px across). */
const PIP_FACE_MIN = 120;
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

/** Last-resort candidates: a dense grid over the content box, so a free spot is found if one exists. */
const DENSE: ReadonlyArray<readonly [number, number]> = Array.from({ length: 14 * 20 }, (_, i) => [185 + (i % 14) * 45, 390 + Math.floor(i / 14) * 45] as const);

/** Distance from a point to an axis-aligned box centred on (cx, cy). */
function distToBox(px: number, py: number, cx: number, cy: number, w: number, h: number): number {
  const dx = Math.max(0, Math.abs(px - cx) - w / 2);
  const dy = Math.max(0, Math.abs(py - cy) - h / 2);
  return Math.hypot(dx, dy);
}

export interface StickerSlot {
  x: number;
  y: number;
  /** Sticker scale this slot was fitted for (1 = normal). */
  size: number;
}

/** A box centred on (x, y). */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Sticker positions for a beat: inside the key-content box (x 60-900, y 240-1420), out of the caption
 * band, and at least PIP_FACE_CLEAR from where Pip's head is on screen at any time in the beat (D-03).
 * `candidates` are tried in order (default: the fixed slot list); `size` scales the sticker box.
 */
export function stickerSlots(
  n: number,
  heads: ReadonlyArray<{ x: number; y: number }>,
  captionPosition: StyleSeed['captionPosition'],
  reserved: ReadonlyArray<Box> = [],
  candidates: ReadonlyArray<readonly [number, number]> = SLOTS,
  size = 1,
  faceClear = PIP_FACE_CLEAR,
): StickerSlot[] {
  const [b0, b1] = CAPTION_BAND[captionPosition];
  const w = STICKER.w * size;
  const h = STICKER.h * size;
  const out: StickerSlot[] = [];
  for (const [sx, sy] of candidates) {
    if (out.length >= n) break;
    const c = clampCenter(sx, sy, w, h);
    if (c.y + h / 2 > b0 && c.y - h / 2 < b1) continue;
    if (heads.some((hd) => distToBox(hd.x, hd.y, c.x, c.y, w, h) < faceClear)) continue;
    if (reserved.some((r) => Math.abs(r.x - c.x) < (r.w + w) / 2 && Math.abs(r.y - c.y) < (r.h + h) / 2)) continue;
    if (out.some((o) => Math.abs(o.x - c.x) < w * 0.9 && Math.abs(o.y - c.y) < h * 0.9)) continue;
    out.push({ ...c, size });
  }
  return out;
}

/**
 * analogy_scene: candidate centres on an ellipse around Pip's head, in ring order (starting at his
 * left and going over the top). stickerSlots then drops the ones in the caption band or on his face.
 */
export function ringCandidates(head: { x: number; y: number }, count = 16): Array<[number, number]> {
  return Array.from({ length: count }, (_, i) => {
    const a = Math.PI * (0.95 + (i / count) * 2);
    return [head.x + Math.cos(a) * 400, head.y + Math.sin(a) * 470] as [number, number];
  });
}

/**
 * analogy_scene slots: n positions along a ring around Pip's head, avoiding the caption band, his face
 * and the content box edge.
 */
export function ringSlots(
  n: number,
  heads: ReadonlyArray<{ x: number; y: number }>,
  captionPosition: StyleSeed['captionPosition'],
  reserved: ReadonlyArray<Box>,
): StickerSlot[] {
  const head = heads[Math.floor(heads.length / 2)] ?? { x: 540, y: 800 };
  // Ring positions first (left, over the top, to the right), then the fixed slots and a dense grid.
  // When an orbiting camera sweeps Pip's head across the frame and the cast does not fit, every sticker
  // is fitted at a smaller size, then with a tighter (still face-free) clearance: no cast member is
  // silently dropped.
  const candidates = [...ringCandidates(head), ...SLOTS, ...DENSE];
  let best: StickerSlot[] = [];
  for (const [size, clear] of [
    [1, PIP_FACE_CLEAR],
    [SMALL, PIP_FACE_CLEAR],
    [SMALL, PIP_FACE_MIN],
  ] as const) {
    const got = stickerSlots(n, heads, captionPosition, reserved, candidates, size, clear);
    if (got.length >= n) return got;
    if (got.length > best.length) best = got;
  }
  return best;
}

/**
 * The camera per 3D variant: character_moment frames Pip closer (the camera slides 40% of the way to
 * its target); analogy_scene pulls back a little to fit the ring of stickers; title_card uses the
 * preset as is. Always a pure function of beat time.
 */
export function camFor(scene: SceneType, preset: StyleSeed['cameraStyle'], t: number, durS: number): CamState {
  const c = cameraAt(preset, t, durS);
  const k = scene === 'character_moment' ? 0.6 : scene === 'analogy_scene' ? 1.08 : 1;
  if (k === 1) return c;
  const pos = lerp3(c.target, c.pos, k);
  return { ...c, pos };
}

/** Sticker reveal times (s, beat-local): evenly spread over the spoken part, after the title card. */
function stickerCues(beat: RenderBeat, n: number, fromS: number): number[] {
  const speechEnd = (beat.speechEndMs - beat.startMs) / 1000;
  const end = Math.max(fromS + 0.6, speechEnd - 0.8);
  return Array.from({ length: n }, (_, i) => fromS + ((end - fromS) * i) / Math.max(1, n));
}

const HEADLINE_SIZE = 64;

/**
 * Where a title card hangs. The opening card (hook question) hangs high in the sky; a later title_card
 * hangs its emphasis phrase at the top of the content box (middle captions) or stands below Pip's feet
 * (top captions, so its strings never cross the captions). Stickers avoid this box.
 */
function titleBox(text: string, opening: boolean, captionPosition: StyleSeed['captionPosition']): Box & { hung: boolean } {
  if (opening) {
    const size = titleFontSize(text) - 8;
    const w = 860;
    const lines = Math.ceil((text.length * size * 0.56) / (w - 100));
    const h = Math.min(520, lines * size * 1.12 + 90);
    return { x: 480, y: 250 + h / 2, w, h, hung: true };
  }
  const w = Math.min(CONTENT_BOX.x1 - CONTENT_BOX.x0, pillWidth(text, HEADLINE_SIZE) + 40);
  const h = HEADLINE_SIZE * 1.15 + 70;
  const top = captionPosition === 'top';
  const c = clampCenter((CONTENT_BOX.x0 + CONTENT_BOX.x1) / 2, top ? 1320 : 330, w, h);
  return { x: c.x, y: c.y, w, h, hung: !top };
}

/**
 * VID-02 / D-01..D-03: the lite-3D beats, one variant per scene type, all on Pip's island (setting
 * decor, palette ground and sky) with a slow camera move and idle motion:
 *  - title_card: the hook question (or the beat's emphasis) on a big paper card hung in the sky, the key
 *    word marked in captionHi, Pip looking up at it.
 *  - analogy_scene: the cast stickers in a ring around Pip (the analogy world), popping one by one.
 *  - character_moment: the camera closer on Pip, a gesture on the emphasis word, one hero sticker.
 * One full-frame WebGL canvas at threeDpr, toon/basic materials, no shadow maps. Pure function of the
 * frame (no clock, no unseeded randomness, no render-loop hooks).
 */
export const Scene3D: React.FC<SceneProps> = ({ beat, style, icons, threeDpr }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const durS = Math.max(0.5, (beat.endMs - beat.startMs) / 1000);
  const { palette, setting, seed } = style;
  const scene = beat.scene;

  const cam = camFor(scene, seed.cameraStyle, t, durS);
  const camV: Vec3 = cam.pos;
  // Pip's head on screen across the beat (start, middle, end), for the sticker exclusion zone.
  const heads = useMemo(
    () => [0, 0.5, 1].map((k) => projectToScreen(camFor(scene, seed.cameraStyle, k * durS, durS), PIP_HEAD)),
    [scene, seed.cameraStyle, durS],
  );

  const isTitle = scene === 'title_card';
  const isOpening = isTitle && beat.startMs === 0;
  const fromS = isOpening ? TITLE_CARD_MS / 1000 + 0.2 : 0.35;
  const titleText = isOpening ? beat.narration.trim() : isTitle ? beat.emphasis.trim() : '';
  const title = titleText ? titleBox(titleText, isOpening, seed.captionPosition) : null;
  const emphCue = beat.emphasisMs === null ? null : Math.max(0, (beat.emphasisMs - beat.startMs) / 1000);
  // The opening card shows during the title time, then is pulled up out of the sky; a later card drops
  // in on the emphasis cue and stays.
  const titleIn = isOpening ? 0 : Math.max(0, (emphCue ?? 0.3) - 0.1);
  const titleK = !title ? 0 : isOpening ? Math.min(pop(t, 0.05, 0.5), 1 - ramp(t, TITLE_CARD_MS / 1000, 0.5)) : pop(t, titleIn, 0.5);

  const hero = scene === 'character_moment';
  const cast = beat.cast.slice(0, hero ? 1 : MAX_STICKERS);
  const reserved = title ? [title] : [];
  // The hero sticker is drawn bigger when a big slot is free of Pip's face, else at the normal size
  // (never dropped).
  const heroSlots = hero ? stickerSlots(cast.length, heads, seed.captionPosition, reserved, SLOTS, HERO) : [];
  const stickerSize = hero && heroSlots.length >= cast.length ? HERO : 1;
  const slots =
    scene === 'analogy_scene'
      ? ringSlots(cast.length, heads, seed.captionPosition, reserved)
      : stickerSize === HERO
        ? heroSlots
        : stickerSlots(cast.length, heads, seed.captionPosition, reserved, [...SLOTS, ...DENSE]);
  const cues = hero && emphCue !== null ? [Math.max(fromS, emphCue - 0.3)] : stickerCues(beat, slots.length, fromS);

  // Pip looks toward the newest sticker (clamped to keep his face on camera), else at the camera.
  let look: Vec3 = [camV[0], 1.4, camV[2]];
  for (let i = 0; i < slots.length; i++) {
    if (t >= cues[i]!) look = [slots[i]!.x < FRAME_W / 2 ? -3 : 3, 2.6, 3];
  }
  const mood = pipMood(beat, t);
  if (isTitle && title?.hung) mood.lookUp = Math.max(mood.lookUp, 2.4 * titleK);
  if (hero && emphCue !== null) {
    // character_moment gesture: wave and spark on the emphasis word.
    const g = life(t, emphCue - 0.1, emphCue + 1.5, 0.2, 0.35);
    mood.wave = Math.max(mood.wave, g);
    mood.spark = Math.max(mood.spark, g);
  }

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
        <PipLite
          t={t}
          position={PIP_POS}
          lookAt={moodLook(look, mood, PIP_POS)}
          camPos={camV}
          spark={mood.spark}
          squint={mood.squint}
          wave={mood.wave}
          maxAway={0.55}
          prop={seed.propId}
        />
      </ThreeCanvas>
      {title && titleK > 0.001 ? <HangingCard text={titleText} keyWord={beat.emphasis} box={title} k={titleK} t={t} big={isOpening} /> : null}
      {cast.map((c, i) => {
        const slot = slots[i];
        if (!slot) return null;
        const icon = icons[c.id];
        return (
          <Sticker
            key={c.id}
            id={`${beat.id}-${c.id}`}
            x={slot.x}
            y={slot.y}
            label={c.label}
            icon={icon}
            k={pop(t, cues[i]!, 0.45)}
            t={t}
            size={slot.size}
            orbit={scene === 'analogy_scene'}
          />
        );
      })}
    </AbsoluteFill>
  );
};

/** Splits text around the first case-insensitive occurrence of the key word (for the captionHi mark). */
export function splitKeyWord(text: string, key: string): [string, string, string] {
  const k = key.trim();
  if (!k) return [text, '', ''];
  const i = text.toLowerCase().indexOf(k.toLowerCase());
  if (i < 0) return [text, '', ''];
  return [text.slice(0, i), text.slice(i, i + k.length), text.slice(i + k.length)];
}

/**
 * A big cut-paper title card hung on two strings from the top of the frame (or standing, when `box.hung`
 * is false), swinging gently. The key word gets a captionHi marker. Text is React text nodes only.
 */
const HangingCard: React.FC<{ text: string; keyWord: string; box: Box & { hung: boolean }; k: number; t: number; big: boolean }> = ({
  text,
  keyWord,
  box,
  k,
  t,
  big,
}) => {
  const pal = usePalette();
  const [pre, hit, post] = splitKeyWord(text, keyWord);
  const size = big ? titleFontSize(text) - 8 : HEADLINE_SIZE;
  const swing = Math.sin(t * 1.3) * 1.6;
  const top = box.y - box.h / 2;
  // Drops from above on the way in, and is pulled back up on the way out.
  const drop = (1 - k) * -(top + box.h + 40);
  const strings = box.hung ? top + 6 : 0;
  return (
    <div
      style={{
        position: 'absolute',
        left: box.x - box.w / 2,
        top: top + drop,
        width: box.w,
        height: box.h,
        transformOrigin: '50% -200px',
        transform: `rotate(${swing}deg)`,
      }}
    >
      {box.hung
        ? [0.18, 0.82].map((f) => (
            <div key={f} style={{ position: 'absolute', left: box.w * f - 3, top: -strings, width: 6, height: strings + 14, background: pal.ink }} />
          ))
        : null}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: pal.paper,
          border: `8px solid ${pal.ink}`,
          borderRadius: 34,
          boxShadow: `${SH_DX}px ${SH_DY}px 0 ${paperShadow(pal.ink)}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '20px 44px',
          boxSizing: 'border-box',
          fontFamily: FONT_FAMILY,
          fontWeight: 900,
          fontSize: size,
          lineHeight: 1.12,
          color: pal.ink,
          textAlign: 'center',
          overflowWrap: 'anywhere',
        }}
      >
        <span>
          {pre}
          {hit ? (
            <span style={{ background: pal.captionHi, borderRadius: 14, padding: '0 10px', boxShadow: `0 0 0 4px ${pal.ink}` }}>{hit}</span>
          ) : null}
          {post}
        </span>
      </div>
      {box.hung
        ? [0.18, 0.82].map((f) => (
            <div
              key={`pin-${f}`}
              style={{ position: 'absolute', left: box.w * f - 14, top: -6, width: 28, height: 28, borderRadius: '50%', background: pal.accent1, border: `5px solid ${pal.ink}` }}
            />
          ))
        : null}
    </div>
  );
};

/** A cast sticker: the icon on a paper disc plus its label pill; idles with a small bob and tilt. */
const Sticker: React.FC<{
  id: string;
  x: number;
  y: number;
  label: string;
  icon: SceneProps['icons'][string] | undefined;
  k: number;
  t: number;
  size?: number;
  orbit?: boolean;
}> = ({ id, x, y, label, icon, k, t, size = 1, orbit = false }) => {
  if (k <= 0.001) return null;
  const tilt = (random(`sticker-tilt-${id}`) * 2 - 1) * 6;
  const phase = random(`sticker-phase-${id}`) * Math.PI * 2;
  const bob = Math.sin(t * 1.8 + phase) * 8;
  // analogy_scene: each sticker drifts on a small loop, so the ring feels alive.
  const ox = orbit ? Math.cos(t * 0.7 + phase) * 14 : 0;
  const oy = orbit ? Math.sin(t * 0.7 + phase) * 10 : 0;
  const w = STICKER.w * size;
  const h = STICKER.h * size;
  return (
    <div
      style={{
        position: 'absolute',
        left: x - w / 2 + ox,
        top: y - h / 2 + oy,
        width: w,
        height: h,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start',
        transform: `translateY(${bob}px) rotate(${tilt + Math.sin(t * 1.1 + phase) * 1.5}deg) scale(${k})`,
      }}
    >
      {icon ? <Icon icon={icon} size={STICKER.icon * size} /> : <div style={{ height: STICKER.icon * size * 1.4 }} />}
      <StickerLabel text={label} maxW={w} scale={Math.min(1, size)} />
    </div>
  );
};

/** The sticker's label pill (React text node; sized to fit the sticker width). */
const StickerLabel: React.FC<{ text: string; maxW: number; scale: number }> = ({ text, maxW, scale }) => {
  const { ink, paper } = usePalette();
  const size = (text.length <= 8 ? 40 : text.length <= 13 ? 34 : 28) * scale;
  return (
    <div
      style={{
        marginTop: -18,
        maxWidth: maxW,
        background: paper,
        border: `6px solid ${ink}`,
        borderRadius: 999,
        padding: `6px ${Math.round(20 * scale)}px`,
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
