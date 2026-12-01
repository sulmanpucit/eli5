# ELI5 Shorts: Animated Explainer Video Layer (Architecture Research)

Date: 2026-12-01. Scope: Phase 3 (VID-02..VID-06), with small touches to Phase 2.
Status: research only. No repo files were changed.

---

## 0. Where we are today (code that was read)

| Piece | File | What it does now |
|---|---|---|
| Script schema | `packages/core/src/schemas/script.ts` | `hook`, `beats[3..8]` of `{kind, narration, diagramCue}`, `analogy`, `loopBackClose`. `diagramCue` is free text and the renderer ignores it. |
| Narration | `scriptToNarration()` | Joins hook + beat narrations + close into one string for a single TTS call. Beat boundaries are **lost** after TTS. |
| TTS | `apps/pipeline/src/adapters/tts/edge.ts`, `edge-captions.ts` | Edge WordBoundary becomes `Caption[]` (word, startMs, endMs). Punctuation is stripped and there are no character offsets. |
| Props | `stages/props.ts`, `schemas/render-props.ts` | `{hook, audioFile, captions, durationMs, theme}` |
| Composition | `apps/video/src/Eli5Short.tsx` | Animated CSS `linear-gradient` + `TitleCard` (first 2 s) + `CaptionPage` (3-5 word pages) + `<Audio>`. |
| Render | `stages/render.ts` | `bundle()` → `selectComposition()` → `renderMedia({codec:'h264'})`. Uses default concurrency, PNG/JPEG default and x264 defaults. Fonts are copied into the per-job publicDir. |
| Sample run | `runs/j_20261201164612_a2a0ca` | "Why is the sky blue?": 5 beats, 224 caption words, 79.6 s, renderMs 63,444 on the dev Mac (12 cores). |

The sample `diagramCue`s are already good visual direction (for example "Short blue wave ripples bouncing off tiny dots representing air molecules, while long red waves pass by"). The LLM can already think visually. What's missing is a **structured, validated, renderable** form of those cues, plus timing.

Package availability (checked with `npm view`, all at exactly 4.0.539): `@remotion/shapes` (MIT), `@remotion/paths` (MIT), `@remotion/transitions` (Remotion license; depends on paths + shapes), `@remotion/lottie` (Remotion license; peer `lottie-web@^5`, current 5.13.0 MIT), `@remotion/layout-utils` (MIT), `@remotion/noise` (MIT), `@remotion/motion-blur` (MIT), `@remotion/animation-utils` (MIT), `@remotion/media-utils`, `@remotion/zod-types` (MIT). `@remotion/light-leaks`, `@remotion/rive`, `@remotion/skia` and `@remotion/three` also exist but are not recommended (GPU-heavy).

---

## 1. Architecture: script → scene plan → timeline → render

### 1.1 Pipeline stages

```
topic → script → factcheck ─┬→ scenePlan (LLM "director", validated, retried, deterministic fallback)
                            └→ tts (unchanged: one narration call, word timings)
                                   ↓
                     align (PURE: plan + captions → TimedShot[] with frames + cue frames)
                                   ↓
                     assets (PURE-ish: resolve nouns → icon/primitive/lottie/stock files, copy to job public/, attribution log)
                                   ↓
                     props (RenderProps v2) → render → QA gate → upload
```

Design decisions:

- **Use a separate director call, not a bigger script call.** The script gets fact-checked first, so visuals never weaken accuracy work. The director only gets the approved script and may not change narration. That keeps fact-check feedback loops unchanged (Phase 2) and makes the scene plan independently retryable and cacheable. Cost: one Haiku 5.5 call, about 3k in and 2k out tokens, a fraction of a cent.
- The director splits each beat into **shots** of 2-6 s by quoting **exact substrings** of the narration. Invariant: `shots.filter(beat i).map(text).join(' ') == beats[i].narration` after whitespace normalisation. That gives a hard, mechanically checkable link between visuals and audio.
- On-screen elements reveal **on a cue word** (`revealOn: "molecules"`). After TTS, the cue resolves to the frame the word is spoken. This is the "professional explainer" feel: things appear when they are said.
- Order: `scenePlan` can run in parallel with `tts` (both depend only on the approved script). Each is its own checkpointed stage, like the existing ones in `orchestrator/run.ts`.
- On-screen labels can add claims. Labels are capped at 3 words and must be built from narration vocabulary or the noun list (validator rule V9), so no fact-check rerun is needed. Optional: send `labels[]` to the verifier in Phase 2's fact-check prompt.

### 1.2 Zod schema (packages/core/src/schemas/scene-plan.ts)

Keep it flat. Use a discriminated union on `type` and avoid recursion, so it maps cleanly to Anthropic structured-output JSON schema through `zodOutputFormat`. Constraints the JSON-schema subset does not enforce are still enforced, because `anthropic.ts` already re-runs `schema.safeParse` locally.

```ts
import { z } from 'zod';

/** Short lowercase handle used to reference an element inside a shot. */
const Ref = z.string().regex(/^[a-z][a-z0-9_]{0,23}$/);
/** On-screen text: <= 3 words, <= 24 chars (validated again semantically). */
const Label = z.string().min(1).max(24);
/** A single word that must occur in the shot's text; resolved to a frame after TTS. */
const Cue = z.string().min(1).max(24).nullable()
  .describe('One word from this shot\'s text; the element appears when it is spoken. null = spread evenly.');

/** A concrete, drawable thing. `noun` is resolved to an asset (primitive > icon > lottie > fallback badge). */
export const ThingSchema = z.object({
  ref: Ref,
  noun: z.string().min(1).max(32).describe('Concrete singular noun, e.g. "sun", "air molecule", "red light wave"'),
  label: Label.nullable(),
  color: z.enum(['primary', 'accent', 'warm', 'cool', 'neutral', 'red', 'orange', 'yellow', 'green', 'blue', 'violet']).nullable(),
  revealOn: Cue,
});

const TransitionIn = z.enum(['cut', 'fade', 'slide-left', 'slide-up', 'wipe', 'zoom-through', 'iris']);
const Camera = z.enum(['static', 'slow-push', 'slow-pull', 'pan-left', 'pan-right', 'punch-in-on-cue']);

/* ---------- scene types (VID-02 needs the first four) ---------- */
const LabeledDiagram = z.object({
  type: z.literal('labeledDiagram'),
  subject: ThingSchema,
  parts: z.array(z.object({ label: Label, revealOn: Cue, anchor: z.enum(['top', 'right', 'bottom', 'left', 'top-right', 'bottom-left']) })).min(2).max(5),
});
const ProcessFlow = z.object({
  type: z.literal('processFlow'),
  layout: z.enum(['vertical', 'zigzag', 'cycle']),
  steps: z.array(ThingSchema).min(2).max(5),
});
const Comparison = z.object({
  type: z.literal('comparison'),
  left: ThingSchema, right: ThingSchema,
  leftTraits: z.array(Label).max(3), rightTraits: z.array(Label).max(3),
  winner: z.enum(['left', 'right', 'none']),
});
const ScaleZoom = z.object({
  type: z.literal('scaleZoom'),
  direction: z.enum(['in', 'out']),
  levels: z.array(ThingSchema).min(2).max(4).describe('Ordered biggest→smallest for "in"'),
});
/* ---------- supporting types ---------- */
const Stage = z.object({ // generic "actors on a stage": the workhorse for analogies
  type: z.literal('stage'),
  actors: z.array(ThingSchema).min(1).max(4),
  actions: z.array(z.object({
    actor: Ref,
    verb: z.enum(['enter', 'exit', 'bounce', 'grow', 'shrink', 'spin', 'wobble', 'glow', 'moveToward', 'moveAway', 'split', 'emit']),
    target: Ref.nullable(),
    on: Cue,
  })).max(6),
});
const Particles = z.object({
  type: z.literal('particles'),
  particle: ThingSchema,
  behaviour: z.enum(['scatter', 'flow', 'orbit', 'rain', 'jitter', 'converge']),
  density: z.enum(['few', 'some', 'many']),
  obstacle: ThingSchema.nullable(),
});
const Wave = z.object({ // explicit primitive: very common in science ELI5
  type: z.literal('wave'),
  waves: z.array(z.object({ label: Label.nullable(), wavelength: z.enum(['short', 'medium', 'long']), color: ThingSchema.shape.color, revealOn: Cue })).min(1).max(3),
});
const BigNumber = z.object({ type: z.literal('bigNumber'), value: z.string().max(12), unit: Label.nullable(), caption: Label.nullable(), revealOn: Cue });
const KineticText = z.object({ type: z.literal('kineticText'), text: z.string().max(40), emphasis: z.array(z.string().max(16)).max(2) });
const Hook = z.object({ type: z.literal('hook'), props: z.array(ThingSchema).max(2) });
const Recap = z.object({ type: z.literal('recap'), callbacks: z.array(Ref).max(3) }); // reuses earlier things for the loop-back

export const SceneSchema = z.discriminatedUnion('type', [
  Hook, LabeledDiagram, ProcessFlow, Comparison, ScaleZoom, Stage, Particles, Wave, BigNumber, KineticText, Recap,
]);

export const ShotSchema = z.object({
  segment: z.union([z.literal('hook'), z.literal('close'), z.number().int().min(0).max(7)])
    .describe('"hook", "close" or the 0-based beat index this text belongs to'),
  text: z.string().min(1).describe('EXACT contiguous substring of that segment\'s narration'),
  scene: SceneSchema,
  transitionIn: TransitionIn,
  camera: Camera,
  mascot: z.enum(['none', 'point', 'think', 'wow', 'shrug']).describe('Mascot pose; use in at most 1/3 of shots'),
  background: z.enum(['theme', 'stock']).describe('"stock" = real-world footage behind the graphic (establishing shots)'),
  stockQuery: z.string().max(40).nullable(),
});

export const ScenePlanSchema = z.object({
  shots: z.array(ShotSchema).min(8).max(24),
  palette: z.enum(['night', 'sunny', 'ocean', 'candy', 'forest', 'paper']).describe('Overall look; varied per video'),
});
export type ScenePlan = z.infer<typeof ScenePlanSchema>;
export type Scene = z.infer<typeof SceneSchema>;
```

RenderProps v2 (`render-props.ts`). This is backward compatible: `shots` defaults to `[]` so the Phase-1 look still renders.

```ts
export const AssetRefSchema = z.object({
  kind: z.enum(['primitive', 'icon', 'lottie', 'stock', 'badge']),
  primitive: z.string().nullable(),          // e.g. 'sun', 'wave', 'molecule'
  file: StaticFileNameSchema.nullable(),     // e.g. 'assets/fluent/sun.svg' inside job public/
  viewBox: z.string().nullable(),
});
export const TimedShotSchema = z.object({
  id: z.string(),
  fromFrame: z.number().int().nonnegative(),
  durationInFrames: z.number().int().positive(),
  scene: SceneSchema,
  transitionIn: TransitionIn, camera: Camera, mascot: ShotSchema.shape.mascot,
  background: z.object({ kind: z.enum(['theme', 'stock']), file: StaticFileNameSchema.nullable() }),
  cueFrames: z.record(z.string(), z.number().int()), // "ref:revealOn" → frame relative to shot start
  assets: z.record(Ref, AssetRefSchema),            // thing.ref → resolved asset
});
export const RenderPropsSchema = z.object({
  hook: z.string(), audioFile: StaticFileNameSchema.nullable(), captions: z.array(CaptionSchema),
  durationMs: z.number().positive(), theme: ThemeSchema,
  shots: z.array(TimedShotSchema).default([]),
  captionStyle: z.enum(['pop', 'karaoke', 'boxed', 'underline']).default('karaoke'),
  layout: z.enum(['captions-low', 'captions-mid']).default('captions-low'),
  seed: z.string().default('0'),             // deterministic randomness for particles/blinks
});
```

### 1.3 Beat/shot timing from word boundaries (pure function in core)

Edge gives one `Caption` per spoken word with punctuation stripped. No character offsets are available, so align **sequences of normalised words**.

```ts
// packages/core/src/timeline/align.ts
const norm = (w: string) => w.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}']/gu, '').replace(/'/g, '');
const words = (s: string) => s.split(/\s+/).map(norm).filter(Boolean);

/**
 * Returns, for each shot, the index of its first caption word, plus a map word→caption index.
 * Greedy monotonic matcher with a small lookahead window: tolerates TTS splitting/merging
 * ("1,000" → "one thousand", "don't" → "don't"/"do n't") without drifting.
 */
export function alignShots(shotTexts: string[], captions: Caption[]): { starts: number[]; wordIdx: number[][] } {
  const cap = captions.map((c) => norm(c.text));
  let ci = 0;
  const starts: number[] = [], wordIdx: number[][] = [];
  for (const text of shotTexts) {
    const ws = words(text), idx: number[] = [];
    for (const w of ws) {
      let hit = -1;
      for (let k = ci; k < Math.min(cap.length, ci + 4); k++) if (cap[k] === w || cap[k]!.startsWith(w) || w.startsWith(cap[k]!)) { hit = k; break; }
      if (hit >= 0) { idx.push(hit); ci = hit + 1; } else idx.push(-1); // unmatched: interpolate later
    }
    starts.push(idx.find((i) => i >= 0) ?? ci);
    wordIdx.push(idx);
  }
  return { starts, wordIdx };
}
```

Then build frames:

```ts
export function toTimedShots(plan: ScenePlan, captions: Caption[], fps: number, totalMs: number, minShotMs = 1500): TimedShot[] {
  const { starts, wordIdx } = alignShots(plan.shots.map((s) => s.text), captions);
  // Shot i starts at its first word's startMs, except shot 0 which starts at 0.
  // A cut lands ~120 ms BEFORE the word: visuals that lead audio slightly feel snappier.
  const startMs = starts.map((ci, i) => (i === 0 ? 0 : Math.max(0, captions[ci]!.startMs - 120)));
  // ... ensure monotonic; merge any shot < minShotMs into its predecessor (keep the predecessor's scene,
  // append text) instead of failing; compute fromFrame = round(ms*fps/1000), durationInFrames = next - from;
  // last shot runs to totalMs (durationMs incl. tailMs).
  // cueFrames: for each Thing.revealOn / action.on, find the first word in the shot whose norm matches, take
  // captions[wordIdx].startMs - shotStartMs → frame; if missing, spread reveals evenly over the first 60% of the shot.
}
```

Quality metric to log, with a QA gate threshold: `matchedWords / totalWords`. Expect at least 0.97 with Edge. Below 0.9 means a narration/TTS mismatch, and the deterministic fallback (proportional-by-characters timing) is used instead.

Alternative noted for later: Azure Speech supports SSML `<bookmark mark="s3"/>` with a `BookmarkReached` event, which gives exact shot boundaries. Edge (msedge-tts) does not expose this reliably, so alignment is the primary path.

### 1.4 Rejecting and retrying invalid or unrenderable plans

Validation has 4 layers. Each layer is a pure function returning `Issue[]`, which makes it unit-testable.

| Layer | When | Checks | On failure |
|---|---|---|---|
| L1 shape | after LLM | `ScenePlanSchema.safeParse` (already done by the adapter) | `LlmOutputError` → retry |
| L2 semantic | after LLM | **V1** per segment, concatenated shot texts == narration (whitespace/case-normalised); **V2** segments appear in order hook → 0..n → close; **V3** 8-24 shots, and each shot's text is 4-28 words (≈1.5-9 s); **V4** at least 4 distinct scene types, at least 2 of {labeledDiagram, processFlow, comparison, scaleZoom}, and no scene type more than 2 times in a row; **V5** every `revealOn`/`on` word occurs in the shot's text; **V6** action `actor`/`target`/recap refs exist; **V7** at least 60% of nouns resolve to a non-badge asset (resolver dry-run); **V8** mascot in at most 1/3 of shots, stock in at most 1/3; **V9** labels are at most 3 words and contain no digits unless the digits appear in the narration | Send the issue list back as feedback (same pattern as fact-check `feedback`), at most **2** retries |
| L3 timing | after TTS | match ratio at least 0.9; after merging, every shot is between 1.5 and 10 s | Auto-repair (merge, or add a `punch-in-on-cue` camera to long shots). No LLM call. |
| L4 runtime | in render | Each shot is wrapped in a React `ErrorBoundary` that renders a `KineticText` fallback with the shot's text. A `renderStill` preflight renders the middle frame of every shot at `scale: 0.25` (about 0.3 s each) before the full render. | A failing shot is replaced by a fallback scene and logged. The render never fails because of one scene. |

If L1/L2 still fail after retries, the **deterministic fallback planner** takes over. That supports the Core Value: the daily video ships either way.

```ts
export function fallbackPlan(script: Script): ScenePlan {
  // hook → Hook scene; each beat split at sentence boundaries into shots;
  // scene: kineticText of the sentence's key phrase + a Stage with up to 2 nouns extracted by a
  // stopword-filtered noun heuristic, resolved via the asset resolver; types rotated from a fixed cycle.
}
```

Director prompt essentials (`config/prompts/scenes.md`): the list of scene types with a one-line "use when" for each; the list of **primitive nouns** (the ones that animate best, see §2.5) so the LLM prefers them; "quote narration exactly, never rewrite"; "one idea per shot, change shot every 3-5 s"; "revealOn = the word where the viewer needs to see it"; and a worked example (the sky-blue script → 12 shots). Variety comes from prompt seeds (palette and a suggested opening scene type rotated per video), not temperature. Temperature is removed in the 2026-10-21 API version.

---

## 2. Where the graphics come from

### 2.1 Evaluation

| Source | License (commercial + monetised) | Attribution | Fit for automation | Verdict |
|---|---|---|---|---|
| **Hand-built parametric React/SVG primitives** (sun, earth, wave, molecule dots, arrow, cloud, person, container, thermometer, magnet field lines...) | Ours | None | Perfect: deterministic, animatable per part, themeable, parameterised by the plan (wavelength, count, colour) | **Core.** About 20 primitives cover most ELI5 science and everyday topics. They are the main "original visuals" signal for YPP. |
| **Fluent Emoji Flat** (`@iconify-json/fluent-emoji-flat` 1.2.6) | **MIT** (Microsoft; checked `info.json`: 3,145 icons) | Not required (keep the MIT notice in `LICENSES/`) | Excellent: one consistent friendly flat style, colourful, covers objects, animals, food, weather, body parts (`anatomical-heart`, `brain`, `tooth`), science (`atom-symbol`, `magnet`, `droplet`, `sun`, `globe-*`) | **Primary icon set.** |
| Noto Emoji (`@iconify-json/noto`) | **Apache-2.0** for the SVGs (3,729 icons) | Keep the NOTICE file, no on-screen credit | Good coverage, but a different style from Fluent | **Secondary.** Only when Fluent misses. Never mix the two in one shot. |
| Twemoji | Graphics **CC-BY 4.0**. Note: the `@twemoji/svg` npm field says MIT, but that covers code only. | Attribution required ("Twemoji by Twitter/X, CC-BY 4.0") | Fine technically | Avoid. Fluent covers the same ground without an attribution obligation. |
| OpenMoji | **CC BY-SA 4.0** | Attribution plus ShareAlike | ShareAlike on derivative video is a legal grey zone | **Avoid.** |
| Lucide (ISC) / Tabler (MIT) | Permissive | None | Monoline UI glyphs: good for process-flow step markers, arrows, checkmarks and UI-ish labels, tinted to theme | **Utility layer** for diagram chrome. Not for "things". |
| Iconify (umbrella) | Per collection. `@iconify/utils` (MIT) gives `getIconData` + `iconToSVG` | Per collection | One API over all sets; ship only allowlisted MIT/Apache/ISC sets | **The loader** for icon sets. |
| unDraw | Free commercial, no attribution. **However:** "downloading the assets through automated ... means requires consent", no redistribution or bundling in an app, no AI use. | None | Manual curation only, and bundling into a repo or pipeline arguably counts as "bundling" | **Avoid** in an automated pipeline. |
| Open Peeps (Pablo Stanley) | CC0 | None | Good hand-drawn people; mix-and-match parts | Optional source for mascot or "person" variety. Curate about 20 by hand into the repo. Verify licence text when importing. |
| Humaaans | Distributed as free for commercial use (licence **unverified** here) | Check | Similar to Open Peeps | Verify the licence before use. Not needed if Open Peeps is used. |
| **Lottie** via `@remotion/lottie` (+ `lottie-web` 5.13.0) | Files from LottieFiles' free library: **Lottie Simple License**, which allows commercial use, makes attribution optional (credits must be visible if given), and prohibits compiling files into a competing collection. `@remotion/lottie` itself is under the Remotion license (free tier covers ≤3 employees). | Optional | Do **not** fetch at runtime. Hand-curate about 30-60 accents (sparkle, confetti, checkmark, loading, arrows, "mind blown", thinking bubbles) into `apps/video/public/lottie/`, with a manifest recording the source URL, author and licence. | **Accent layer.** Good for polish and "juice", not for topic-specific content. |
| **LLM-generated SVG** (Claude writes `<svg>`) | Ours | None | Quality varies: clumsy proportions, inconsistent stroke and colour, occasional broken paths. Fine for simple geometric objects (a lightbulb, a tooth, a cog). Safety needs sanitising. | **Tier-3 fallback, off by default.** Accepted SVGs are cached into the library so it grows over time (see 2.3). |
| **AI image generation** | Most providers allow commercial use of outputs (check per provider) | None | Costs roughly $0.01-0.05/image × 10-15 per video (unverified estimate, varies by provider). Style drift between images. Static raster (only pan/zoom, no part animation). Adds latency and a paid dependency. PROJECT.md lists it as out of scope for v1. | **Not in v1.** Revisit as an optional "hero background" provider behind a `ImageGenProvider` port. |
| Stock footage (Pexels/Pixabay) | Already planned (VID-03) | Pexels: credit "when possible". Pixabay: not required. Log both. | Use as dimmed **background** under graphics on establishing shots only | **Background layer**, at most 1/3 of shots. |

### 2.2 Recommended hybrid and resolver

Priority order: **primitive → Fluent icon → Noto icon → (Lottie accent for verbs like celebrate/think) → LLM-SVG (if enabled, cached) → badge fallback** (a coloured circle with the label text, which always renders).

Asset manifest (committed, generated by a script from the Iconify JSON plus a hand-written alias file):

```ts
// apps/video/assets/manifest.json (generated) — entries like:
{ "id": "fluent:sun", "kind": "icon", "file": "icons/fluent/sun.svg", "viewBox": "0 0 32 32",
  "keywords": ["sun", "sunlight", "sunshine", "star"], "license": "MIT", "source": "fluent-emoji-flat@1.2.6" }
{ "id": "prim:wave", "kind": "primitive", "primitive": "wave",
  "keywords": ["wave", "light wave", "ripple", "sound wave", "wavelength"] }
```

```ts
// packages/core/src/assets/resolve.ts — pure, unit-tested
export function resolveNoun(noun: string, m: Manifest, opts: { allowNoto: boolean }): ResolvedAsset {
  const n = singularize(noun.toLowerCase().trim());          // "air molecules" → "air molecule"
  const heads = [n, lastWord(n)];                             // "red light wave" → also "wave"
  for (const h of heads) {
    const exact = m.byKeyword.get(h);                         // aliases.yaml curated synonyms first
    if (exact) return pick(exact, ['primitive', 'icon:fluent', 'icon:noto']);
  }
  // token-overlap score over keywords (Jaccard on stemmed tokens), threshold 0.5
  const best = scoreAll(n, m).filter((c) => opts.allowNoto || !c.id.startsWith('noto:'))[0];
  if (best && best.score >= 0.5) return best;
  return { kind: 'badge', primitive: 'badge', file: null, viewBox: null };
}
```

Curated `aliases.yaml` (the highest-value file, maintained by hand): about 300 ELI5 nouns mapped to asset ids, for example `photon|light|sunlight: prim:light-beam`, `germ|bacteria|virus: fluent:microbe`, `cell: prim:cell`, `neuron: prim:neuron`. Log every badge fallback as `assets.miss` with the noun. A weekly review of misses tells you which aliases or primitives to add next.

The asset stage copies **only the files this video uses** from `apps/video/assets/` into `<jobDir>/public/assets/` (the publicDir is per job already), plus `attribution.json` (`[{assetId, source, license, author, url}]`). The Phase-4 metadata log and the description generator read that file (Pexels credits go there too).

### 2.3 LLM-SVG tier (if enabled later): validation

```ts
const ALLOWED = new Set(['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'linearGradient', 'radialGradient', 'stop', 'defs']);
// 1. size <= 8 KB, <= 80 elements, no nesting deeper than 4
// 2. parse (e.g. sanitize-html 2.18.2 MIT with allowedTags=ALLOWED and an attribute allowlist:
//    d, cx, cy, r, rx, ry, x, y, width, height, points, fill, stroke, stroke-width, stroke-linecap,
//    transform, viewBox, id, offset, stop-color, gradientUnits, x1..y2) → drops script, foreignObject,
//    image, use, style, on* handlers, href/xlink:href
// 3. viewBox must be exactly "0 0 256 256"; every fill/stroke colour must be in the theme palette
//    (or a fixed 12-colour ELI5 palette) → consistent look
// 4. svgo 4.1.0 (MIT) to normalise; render with <Img src={staticFile(...)}> (scripts never run in <img>)
// 5. optional: renderStill the icon on its own and ask a vision-capable model "is this recognisably a <noun>? yes/no"
// 6. cache accepted SVGs to the library (Turso blob or a git-tracked folder) keyed by noun → reuse forever
```

### 2.4 Licensing hygiene

- Add `apps/video/assets/LICENSES/` with MIT (Fluent), Apache-2.0 + NOTICE (Noto), ISC (Lucide), Lottie Simple License, and the Open Peeps CC0 statement.
- `scripts/vendor-icons.ts` regenerates the manifest from pinned `@iconify-json/*` devDependencies. Do not vendor the full 9-25 MB JSON. Extract the 3k Fluent SVGs (about 6-8 MB on disk) or, better, only the allowlisted ~800 that have aliases.

### 2.5 Primitives to hand-build (priority order, informed by ELI5 categories)

1. `Wave` (wavelength, amplitude, colour, travelling phase, draw-on)
2. `Particles` / `Dot` (molecules, atoms-as-balls, germs, sand)
3. `Arrow` (curved/straight, draw-on, animated dash flow)
4. `LightBeam` / ray
5. `Sun` (rays count, rotating)
6. `Earth` / planet (land blobs, atmosphere ring)
7. `Person` (simple rig, see §3.6)
8. `Cloud`
9. `Container` (box, glass, pipe: "inside" diagrams)
10. `Thermometer` / gauge
11. `Bar` / stacked comparison
12. `Cell` / blob with organelles
13. `Neuron` / branching line
14. `Gear`
15. `Magnet` + field lines
16. `Heart` / pump
17. `Callout` (label with leader line)
18. `Badge` (fallback)
19. `Scale` / balance
20. `Clock` / timer

Each is a pure React component taking `(params, progress, theme)` and drawing SVG only.

---

## 3. Animation toolkit (apps/video/src/kit/)

All motion is a pure function of `useCurrentFrame()` plus props. There is no `Math.random()`, no `Date` and no network.

### 3.1 Entrances: springs

```tsx
export const Pop: React.FC<{ at: number; children: React.ReactNode; from?: number }> = ({ at, children, from = 0.4 }) => {
  const frame = useCurrentFrame(); const { fps } = useVideoConfig();
  const s = spring({ frame: frame - at, fps, config: { damping: 12, stiffness: 180, mass: 0.6 } });
  const scale = interpolate(s, [0, 1], [from, 1]);
  return <g style={{ transform: `scale(${scale})`, transformBox: 'fill-box', transformOrigin: 'center', opacity: Math.min(1, s * 2) }}>{children}</g>;
};
```

### 3.2 Draw-on SVG paths

```tsx
import { evolvePath } from '@remotion/paths';
export const DrawPath: React.FC<{ d: string; at: number; dur: number; stroke: string; width?: number }> = ({ d, at, dur, stroke, width = 10 }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [at, at + dur], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
  const { strokeDasharray, strokeDashoffset } = evolvePath(p, d);
  return <path d={d} fill="none" stroke={stroke} strokeWidth={width} strokeLinecap="round" strokeDasharray={strokeDasharray} strokeDashoffset={strokeDashoffset} />;
};
```

Use `@remotion/paths` (`getLength`, `getPointAtLength`, `getTangentAtLength`) to move an arrowhead or a "photon" along a path. Use `@remotion/shapes` (`makeCircle`, `makeStar`, `makeTriangle`, `makeRect`) for path strings of basic shapes, so they can also draw on.

### 3.3 Deterministic particle systems

```tsx
import { random } from 'remotion';
import { noise2D } from '@remotion/noise';
export const ParticleField: React.FC<{ n: number; seed: string; behaviour: 'jitter' | 'flow' | 'scatter'; color: string }> = ({ n, seed, behaviour, color }) => {
  const frame = useCurrentFrame();
  const base = useMemo(() => Array.from({ length: n }, (_, i) => ({ x: random(`${seed}x${i}`) * 1080, y: random(`${seed}y${i}`) * 1100 + 300, r: 8 + random(`${seed}r${i}`) * 10 })), [n, seed]);
  return (
    <svg width={1080} height={1920} style={{ position: 'absolute' }}>
      {base.map((p, i) => {
        const t = frame / 30;
        const dx = behaviour === 'flow' ? (t * 120 + p.x) % 1180 - 50 - p.x : noise2D(`${seed}a`, i, t * 0.6) * 30;
        const dy = noise2D(`${seed}b`, i, t * 0.6) * 30;
        return <circle key={i} cx={p.x + dx} cy={p.y + dy} r={p.r} fill={color} />;
      })}
    </svg>
  );
};
```

Keep each field under about 80 circles in **one** `<svg>`. Hundreds of DOM nodes or per-particle divs slow every frame.

"Scatter" (the sky-blue case): every particle's position is a closed-form function of `(frame - hitFrame)`, for example a ray reaching a molecule at `hitFrame` and emitting in a direction chosen from `random(seed+i) * 2π`. No physics state, so any frame renders independently, which Remotion's parallel tabs require.

### 3.4 Camera (zoom and pan per shot)

```tsx
export const Camera: React.FC<{ mode: CameraMode; dur: number; cue?: number; children: React.ReactNode }> = ({ mode, dur, cue, children }) => {
  const f = useCurrentFrame();
  const t = interpolate(f, [0, dur], [0, 1], { extrapolateRight: 'clamp', easing: Easing.inOut(Easing.sin) });
  const punch = cue !== undefined ? spring({ frame: f - cue, fps: 30, config: { damping: 20 } }) : 0;
  const m = { 'static': [1, 0, 0], 'slow-push': [1 + 0.08 * t, 0, 0], 'slow-pull': [1.08 - 0.08 * t, 0, 0],
              'pan-left': [1.06, 40 - 80 * t, 0], 'pan-right': [1.06, -40 + 80 * t, 0], 'punch-in-on-cue': [1 + 0.15 * punch, 0, 0] }[mode];
  return <AbsoluteFill style={{ transform: `translateX(${m[1]}px) scale(${m[0]})` }}>{children}</AbsoluteFill>;
};
```

`ScaleZoom` is a nested-camera scene. Level k is drawn at `scale = Z^k` inside level k-1. A single `interpolate` drives `log(scale)` across the cue frames, so the zoom speed looks constant.

### 3.5 Transitions without breaking audio sync

`TransitionSeries` overlaps neighbours, so the total length = Σ durations − Σ transitions. Shot starts must stay locked to the narration, so **centre each transition on the boundary**: give every shot `durationInFrames + T/2` on each overlapping side. Simpler and safe: render shots as plain `<Sequence from={fromFrame} durationInFrames={dur + T}>` and let each scene animate its own exit/entry using `@remotion/transitions` presentations (`fade()`, `slide()`, `wipe()`, `clockWipe()`, `flip()`) through `TransitionSeries` only inside a 2-shot window. Recommended: a small helper:

```tsx
const T = 10; // frames
<TransitionSeries>
  {shots.map((s, i) => (
    <React.Fragment key={s.id}>
      {i > 0 && <TransitionSeries.Transition presentation={pres(s.transitionIn)} timing={linearTiming({ durationInFrames: T })} />}
      {/* extend each sequence by T (except the last) so shot i+1 still starts at its aligned frame */}
      <TransitionSeries.Sequence durationInFrames={s.durationInFrames + (i < shots.length - 1 ? T : 0)}>
        <ShotView shot={s} />
      </TransitionSeries.Sequence>
    </React.Fragment>
  ))}
</TransitionSeries>
```

With this padding, the start of shot i+1 = Σ(dur_k + T) − i·T = Σ dur_k, so it stays exact. Write a unit test for the invariant. The audio and captions stay outside the series at absolute time.

### 3.6 Kinetic typography

- `KineticText`: words enter one by one on their spoken frames (from `cueFrames`), using a spring from y+40 with a slight rotation, and emphasis words in the accent colour at 1.2× size. Use `fitText()` from `@remotion/layout-utils` to size the line to 900 px. Load the font first; `measureText`/`fitText` need the font ready.
- `BigNumber`: count-up using `interpolate` over 20 frames, plus `Intl.NumberFormat` (deterministic).
- Captions: offer 4 styles for VID-04 (`karaoke`, current; `pop`, active word scales with a spring; `boxed`, an accent pill behind the active word; `underline`, an animated bar). **Replace the 6-layer `textShadow` outline** with `WebkitTextStroke: '10px #000'` + `paintOrder: 'stroke fill'`. It looks the same and costs much less on a CPU rasteriser.

### 3.7 Mascot rig

- The art is a hand-made SVG (or an Open Peeps-derived character) split into groups: `body`, `head`, `eyeL`, `eyeR`, `lids`, `mouth{closed,open,smile,o}`, `armL`, `armR`, plus a `prop` slot in the hand (any resolved icon).
- `<Mascot pose="point" />` defines transforms per part from a pose table. Pose changes are springed (`interpolate(spring, [0,1], [fromAngle, toAngle])`).
- **Idle:** body bob `sin(frame/12)*6`, plus `noise2D` head tilt of ±3°.
- **Blink:** deterministic schedule `blinkAt = cumulative sum of (60 + random(seed+k)*90)` frames, lid closed for 4 frames.
- **Talk:** mouth open while any caption word is active (`captions.find(c => ms >= c.startMs && ms < c.endMs)`), alternating open/o shapes by word index parity. Drive it from **word timings, not audio analysis**: it's free, deterministic and needs no `getAudioData`.
- Placement: bottom-left at 30% scale, above the captions' safe area. In at most 1/3 of shots (V8), so it adds personality and channel identity without becoming a template. A consistent character also helps the "original content" signal.
- Effort: about 1 day for one character and 5 poses. More characters/skins are a later variation lever.

### 3.8 Lottie accents

```tsx
import { Lottie, type LottieAnimationData } from '@remotion/lottie';
// load once via delayRender + fetch(staticFile('lottie/sparkle.json')); playbackRate/loop props; no network
```

Use them sparingly (at most one per shot): sparkles on a reveal, a checkmark on a recap, confetti on the loop-back. `lottie-web`'s SVG renderer per frame costs more than plain SVG, so use small files only.

---

## 4. Render performance on 2 vCPU / 8 GB

### 4.1 Estimate

- Baseline: 79.6 s × 30 fps = 2,388 frames in 63.4 s on the dev Mac ≈ **38 frames/s**. Remotion's default concurrency is about half the cores, so about 6 tabs at 6 fps each, and Apple cores are fast.
- On GitHub `ubuntu-latest` private (2 vCPU, no GPU, slower cores): expect about 2-3× slower per tab, with only 1-2 tabs, and x264 encoding competing for the same 2 cores. **The current simple composition likely takes about 4-8 min.** The animated full-frame CSS gradient and the 6-layer text-shadow are already expensive on a software rasteriser.
- Graphics-heavy frames (several SVG groups, gradients in Fluent icons, particles, optional stock video decode) can cost 1.5-3× per frame. **Without optimisation that could reach 10-20 min, so it must be measured.** The roadmap's Phase-3 research flag already asks for this.
- Measure locally with the existing Docker image: `docker run --cpus=2 --memory=8g ...` on a fixture props file, with `--log=verbose` to see the slowest frames. Also run `npx remotion benchmark` (concurrency sweep). Then confirm once on a real runner with a `workflow_dispatch` render-benchmark job.

### 4.2 Techniques (in order of payoff)

1. **No CSS/SVG filters**: no `filter: blur()`, `drop-shadow()`, `backdrop-filter`, `mix-blend-mode`, SVG `<filter>`/`feGaussianBlur`. Fake glows with a **pre-rendered PNG** radial glow or a static `radialGradient` circle. Fake shadows with an offset solid shape at 25% opacity.
2. **Static backgrounds**: render the theme background as a pre-baked 1080×1920 JPEG per palette (generated once, committed or built at bundle time). Animate it by `transform: translate/scale` of the image rather than recomputing `linear-gradient(angle)` every frame.
3. **Captions**: switch to `-webkit-text-stroke` + `paint-order` (see 3.6). Do not re-paginate per frame (already `useMemo`).
4. `renderMedia({ imageFormat: 'jpeg', jpegQuality: 80, concurrency: 2, x264Preset: 'veryfast', crf: 20 })`. These options exist in 4.0.539 (`x264PresetOptions` checked in the installed renderer). `veryfast` speeds up encoding a lot with a small size cost, which is fine for Shorts (the platforms re-encode anyway). Benchmark `concurrency` 1/2/3. With 2 vCPU, 2 is usually best because encoding runs in parallel.
5. **Only mount what is visible**: `<Sequence>` per shot unmounts off-screen shots. Keep each shot's DOM under about 150 nodes. Hoist geometry (`makeCircle`, `getLength`, particle bases) into `useMemo`.
6. **Icons as `<Img src=staticFile(svg)>`** when they are only transformed as a whole. Inline SVG only for primitives whose parts animate. Prefer flat Fluent over 3D/raster sets.
7. **Stock footage**: pre-transcode in the assets stage with ffmpeg to 1080×1920 (or 720×1280 upscaled, since it sits under a 50% dim overlay), 30 fps, `-g 30`, CRF 28, no audio. Use the `@remotion/media` `<Video muted>`. Clips about 3-6 s, each used once.
8. Lottie only for small accents. No WebGL (`@remotion/three`, `skia`) and no `@remotion/motion-blur` (it multiplies frame renders).
9. Fallbacks if over budget: (a) the public repo option (4 vCPU) noted in CLAUDE.md; (b) the same Docker image on a cheap VPS; (c) `scale: 0.6667` (720×1280 output) as the last resort, with lower quality.

Budget target: **≤ 10 min render** for an 80 s video on 2 vCPU, enforced by a CI benchmark job that fails if `renderMs` > 600,000 on a fixture plan.

---

## 5. Testing

| Level | What | How |
|---|---|---|
| Unit (core, Vitest) | `ScenePlanSchema` | Golden fixtures: `scene-plan.valid.sky.json`, plus invalid ones (unknown type, bad ref, label of 5 words, text not a substring...) → expected `Issue` codes |
| Unit | Semantic validator V1-V9 | One test per rule. Property test: plans produced by `fallbackPlan(script)` always pass L2 for the 20 seed topics. |
| Unit | `alignShots` / `toTimedShots` | **Use the real run as a fixture**: `runs/j_20261201164612_a2a0ca/script.t1.rev1.json` + `tts.json` (224 words) with a hand-made plan → assert match ratio ≥ 0.97, monotonic frames, shot i starts within 1 frame of its first word, last shot ends at `durationMs`, merge of <1.5 s shots. Edge cases: numbers, contractions, dropped words, extra words. |
| Unit | TransitionSeries padding invariant | Shot i+1's absolute start == aligned `fromFrame` (pure helper computing starts) |
| Unit | Asset resolver | Table test: `"air molecules"→prim:particles`, `"sunlight"→prim:sun or fluent:sun`, `"quasar"→badge`; licence allowlist (no CC-BY-SA ids in manifest) |
| Unit | LLM-SVG sanitiser (if built) | Malicious fixtures (script, foreignObject, external href, 1 MB path) are rejected |
| Visual (video) | Still-frame goldens | `renderStill()` each scene type with fixture params at 3 frames (entry, cue+10, end-5) at `scale: 0.5`, compare with **pixelmatch 8.0.0 (ISC)** at threshold 0.1 and ≤ 0.5% differing pixels. Goldens are **generated in the Docker image** (font rasterisation differs between macOS and Linux). `UPDATE_GOLDENS=1` re-records. |
| Visual | Scene gallery | A second composition `SceneGallery` in `Root.tsx` plays every scene type back to back from fixtures, for eyeballing in `pnpm studio`. CI renders a contact sheet (one still per scene, tiled with ffmpeg) as an artifact on every PR touching `apps/video`. |
| Runtime | ErrorBoundary fallback | Fixture shot whose primitive throws → `renderStill` succeeds and shows the KineticText fallback |
| Smoke | Short render | Existing `render.test.ts` style: 6 s fixture with 3 shots → ffprobe 1080×1920 h264 |
| Benchmark | Full-length timing | `workflow_dispatch`/weekly job renders the 80 s fixture on ubuntu-latest, records `renderMs`, fails above 10 min |
| LLM eval (offline, manual trigger) | Director quality | Run the director on 20 seed topics: L2 pass rate first try (target ≥ 85%), after retries (≥ 98%), scene-type distribution, resolver hit rate (≥ 70% non-badge), and a contact sheet per topic for human review |

---

## 6. Phased implementation plan (mapped to GSD)

The aim is the biggest visible jump first: things appear on screen exactly when they are said, and the shot changes every 3-5 s. That alone moves the look from "gradient + captions" to "explainer".

### Phase 2 (Content and Voice Quality): small additions, about 0.5 d

- Script prompt: ask that each beat's sentences each carry **one concrete, drawable idea** (better raw material for the director). Keep `diagramCue`. The director uses it as a hint.
- Optional: the fact-checker also sees on-screen labels (after 3.1 exists).

### Phase 3 (Visual Differentiation and QA Gate): replace "target 2 plans" with 5

| Plan | Content | Visible result | Effort |
|---|---|---|---|
| **03-01 Timeline foundation** | `scene-plan.ts` schema + validator (V1-V9) + `fallbackPlan`; director prompt + `LlmClient.planScenes`; `scenePlan` and `align` checkpointed stages; RenderProps v2 (`shots` default `[]`); composition renders `<Sequence>` per shot with **KineticText**, **Stage** (icon `Pop` on cue) and **Hook/Recap**; ErrorBoundary; resolver with a first ~150 Fluent icons + aliases; perf basics (jpeg, veryfast, static bg, text-stroke captions); unit tests for alignment on the real run fixture | Synced icons + kinetic words, shot changes every ~4 s | 2-3 d |
| **03-02 Primitive library + diagram scenes (VID-02)** | Kit (`Pop`, `DrawPath`, `Camera`, `ParticleField`, transition helper); primitives 1-10; **labeledDiagram, processFlow, comparison, scaleZoom**, plus **wave** and **particles**; SceneGallery + still goldens | Real explainer diagrams (the sky-blue video gets waves scattering off molecules) | 3-4 d |
| **03-03 Variation engine + mascot + thumbnail (VID-04, VID-05)** | Palette pool (pre-baked bgs), caption style pool, layout pool, rotated per video with "not the same as the last video" stored in DB; mascot rig with 5 poses; `renderStill` of the hook shot plus big title text as the thumbnail | Consecutive videos visibly differ; channel identity | 2 d |
| **03-04 Stock backgrounds (VID-03)** | Pexels-first, Pixabay-second for shots with `background: 'stock'`; ffmpeg pre-transcode; attribution in `attribution.json`; 24 h cache for Pixabay | Real-world establishing shots | 1.5 d |
| **03-05 QA gate + perf budget (VID-06)** | ffprobe duration 62-88 s, loudness (ffmpeg `ebur128`), black/frozen frames (`blackdetect`, `freezedetect`), caption drift (alignment match ratio + last word vs audio length), resolution; CI benchmark job on 2 vCPU with the 10-min budget | Nothing broken ships | 1.5-2 d |

Total ≈ 10-12 focused dev days. 03-01 can start as soon as the RenderProps v2 shape is agreed. It does not need Phase 2 to finish (the roadmap already allows overlap).

### Later / optional (backlog)

- Lottie accent library (0.5-1 d curation)
- LLM-SVG tier with the vision check and library caching (1.5 d)
- Remaining primitives 11-20 driven by the `assets.miss` log
- Second mascot skin
- AI-image "hero background" provider (only if the budget allows)
- Azure bookmark-based timing

### Key risks

1. **Render time on 2 vCPU**: measure in 03-01 with Docker `--cpus=2`. The budget gate is in 03-05.
2. **Director plans that are valid but dull**: the eval harness, V4 variety rule and prompt examples address this. Iterate on the prompt, not the schema.
3. **Alignment drift** with a different TTS provider (ElevenLabs is character-level and needs folding): the alignment function is provider-agnostic over `Caption[]`.
4. **Template sameness (YPP)**: the primitive parameters, rotating palettes/caption styles, and per-topic diagrams make each video structurally different. Keep the mascot in at most 1/3 of shots.
5. **Icon licence drift**: the manifest records source + licence per asset, and a unit test rejects any non-allowlisted licence.
