# Tiny Big Questions: Visual Direction and Motion System

Date: 2026-12-01. Scope: creative and motion-design direction for programmatic Remotion rendering (1080x1920, 62-88 s, AI voiceover, 2-vCPU GitHub Actions runner).

Sources and confidence. Most of this document comes from working knowledge of short-form motion design and retention practice. Platform numbers are widely cited rules of thumb, not official figures. I ran two web searches, on music licensing and Pixabay Content ID. License claims marked VERIFY should be checked against the official page before launch.

Current state (repo read-only). `apps/video/src/Eli5Short.tsx` has three layers: a rotating linear gradient, a `TitleCard` and a `CaptionPage`. There is no scene model. The biggest change this document proposes is to move the render props from `{hook, captions, theme}` to **`{beats: Beat[], style: StyleSeed, captions, audio}`**, where every beat names a scene type and its parameters.

---

## 1. What makes animated explainer Shorts retain viewers

### Metrics to optimise
- **YouTube "Viewed vs Swiped away"**: aim for 70% or more viewed. Below about 60%, the hook is failing.
- **Average percentage viewed**: aim for 80-100% or more. Values above 100% come from loops, which is why loopable endings matter.
- On TikTok and Reels, 2-second hold and completion rate play the same roles.

### Hook (0.0-2.0 s)
1. **Frame 0 must already show something.** No fade from black and no logo sting, because a swipe happens in under a second. Frame 0 should carry the hook text and a striking visual already in motion.
2. **Ask the question in 6 words or fewer, on screen and in the voice at the same time.** For example "Why is the sky BLUE?", with the key noun coloured.
3. **Show a contradiction or stake within 2 s.** For example: "Space is black. Sunlight is white. So where does the blue come from?" The visual should show a black/white/blue contradiction, not decoration.
4. Hook formats to rotate (LLM chooses one; see section 6):
   - direct question
   - wrong-answer bait ("No, it's not reflecting the ocean")
   - surprising number
   - "you've seen this every day but..."
   - a POV micro-scenario
   - a mascot reacting with confusion
5. Voice starts at 0.0-0.2 s. Trim leading TTS silence with ffmpeg `silenceremove` before alignment.

### Visual change frequency (the most important rule for "it looks amateur")
- **Something new must enter, move or change every 1.5-2.5 s.** Hard limit: no static frame longer than 3 s.
- **Full scene change (new layout or new scene type) every 4-8 s.** That gives 10-16 scenes in a 75 s video. The first 15 s should be denser, with a scene change every 3-5 s.
- **Inside a scene, use "beats"**: the camera pushes in 3-6% across the scene, a label pops on the keyword, an arrow draws, a counter ticks. Tie each micro-beat to a word timestamp from the captions, so motion lands on the word ("...the BLUE light *bounces*" → particles scatter on "bounces").
- **Rule of one focal point.** Only one element animates in at a time, and everything else holds or idles subtly. Many things moving at once reads as noise.

### On-screen text vs captions
- **Captions** carry the full narration, 2-4 words per page and up to 5, in big type (section 2).
- **On-screen labels** are separate from captions. They are 1-3-word diagram labels and key numbers, placed on the visual, and they appear when the word is spoken.
- Never show a full sentence as on-screen text apart from the caption. Captions plus labels are enough.
- Keep a **persistent top "question chip"** (small, about 40 px, top-left inside the safe zone) during the body, reading for example "Why is the sky blue?". It holds people who scroll in halfway and reinforces search terms. Fade it out during the payoff.

### Pacing and structure (75 s target)
| Segment | Time | Purpose |
|---|---|---|
| Hook | 0-3 s | Question, contradiction, visual already moving |
| Setup / "wrong idea" | 3-12 s | Common misconception or the "obvious" answer, then knock it down |
| Mechanism | 12-50 s | 3 steps max. One idea per scene. Use an analogy at the hardest step. |
| Payoff / "aha" | 50-62 s | Answer in one sentence, plus the biggest visual moment (colour flood, zoom-out, reveal) |
| Bonus twist | 62-70 s | "And that's also why sunsets are orange." A second reward reduces drop-off before the end. |
| Loop out | 70-75 s | Last line flows into the first line; last frame matches frame 0 |

- Speech rate: 160-175 wpm (Edge TTS `rate: +8%` to `+12%` is usually right). That is roughly 200-215 words for 75 s.
- Put a **pattern interrupt every 15-20 s**: a mascot reaction, a sudden zoom, a colour inversion, or a "wait..." beat with a 0.4 s freeze.
- **Open loop**: tease the payoff early ("the answer involves a tiny trick light plays, and it also explains sunsets").

### Loopable endings
- The script's final sentence is written to be completed by the first sentence. For example: "...so next time you look up and wonder" → loops to "Why is the sky blue?"
- Visual match: the final scene transitions *into* the hook layout (same background colour, same object position), so a replay has no visible cut.
- **End with no "subscribe" card or outro.** A CTA, if used, is a 1-line voice aside in the middle of the video or a pinned comment.

### Sound design rules
- **Every scene change gets a transition sound**: whoosh 150-400 ms, timed so the whoosh peaks on the cut frame.
- **Element pop-ins get a soft pop or click.** Maximum one SFX per 400 ms, and no more than about 25-35 SFX in a 75 s video, or it gets tiring.
- **Reveal or payoff**: a riser (1-2 s) into a chime or "ding", with the music dropping out for 0.5-1 s just before the answer. Silence works as emphasis.
- **Counters tick** while numbers count up, at a low level.
- **Music bed** is always present, but with the voice ducked well below it (section 5).

---

## 2. Original visual identity: "Paper Light" (working name)

Design idea: **flat vector shapes with a cut-paper feel**. Shapes have rounded corners, a hard offset "paper shadow" (no blur) and a subtle grain. They sit on a soft two-tone background with one big organic blob shape. It looks warm and handmade and suits ELI5. It avoids gradient-heavy 3D, Kurzgesagt-style space-glow vectors and generic corporate "Alegria" people. It is also cheap to render, because there are no blur filters.

### Art-style rules (enforced in the component library, not left to the LLM)
- Corner radius: 24-48 px on cards and rounded strokes everywhere (`stroke-linecap: round`, `stroke-linejoin: round`).
- **Outline**: 6 px stroke in the palette's `ink` colour on primary objects. This is the main stylistic signature and it makes icons from mixed sources look like one family.
- **Shadow**: a duplicate shape offset (+10 px, +14 px) at `ink` with 18% opacity. **No `filter: drop-shadow` or `blur`**, because those are slow on a 2-vCPU runner.
- **Grain**: one static 1080x1920 noise PNG overlay at 6-8% opacity, `mix-blend-mode: normal` (pre-tinted). It is rendered once, not per frame.
- **Background**: base colour plus 1-2 large slow-drifting blobs (SVG paths whose control points move by ±20 px using `noise2D` from `@remotion/noise`), plus an optional dot-grid or dashed-guide pattern.
- **Motion signature**: springy overshoot entrances (`spring({damping: 12, mass: 0.6, stiffness: 140})`), and a "paper flip" where scenes enter with `rotateZ` from -4° to 0° plus a scale from 0.9 to 1 together.
- **Icon sources** (permissive, programmatically searchable):
  - Microsoft Fluent Emoji Flat SVG (MIT, about 1,500 objects): the best "real objects" source
  - Tabler Icons (MIT)
  - Lucide (ISC)
  - Phosphor (MIT)
  - Open Peeps (CC0) for people
  - Noto Emoji (Apache 2.0)
  - Avoid OpenMoji (CC BY-SA, share-alike).

  Build an offline index of icon name and tags, plus embeddings, and let the LLM request objects by keyword ("sun", "prism", "molecule"). Apply the `ink` outline and shadow wrapper at render time.

### Palette system (per-video variation inside a fixed rulebook)
Each video gets a **palette family** and a **seeded shift**. The structure is constant:

| Token | Role |
|---|---|
| `bg` | Scene background (light or dark, depending on family) |
| `bgAlt` | Blob / second panel |
| `ink` | Outlines, text on light bg, shadows |
| `paper` | Card fill |
| `accent1` | Hero object / keyword highlight |
| `accent2` | Secondary object / arrows |
| `accent3` | Small details, particles |
| `captionHi` | Caption highlighted-word fill (must hit 4.5:1 against its pill) |

Families (about 8 to start; each defined as OKLCH hue anchors so a seed can rotate the hue ±15° without breaking contrast):
1. **Sunday Paper**: cream bg, deep navy ink, tomato and teal accents.
2. **Night Lab**: deep indigo bg, off-white ink, lime and pink accents.
3. **Mint Chalk**: mint bg, charcoal ink, coral and yellow accents.
4. **Desert Pop**: sand bg, brown-black ink, cobalt and orange accents.
5. **Bubblegum Ink**: pale pink bg, plum ink, cyan and sunflower accents.
6. **Forest Notebook**: dark green bg, cream ink, amber and salmon accents.
7. **Blueprint**: cobalt bg, white ink in line-only mode, yellow accent. Use this for engineering topics.
8. **Risograph**: off-white bg with two "ink" colours (fluoro pink and blue) used as overprint.

Topic-aware choice: the LLM tags the topic category, and the variation engine prefers families that fit it (Night Lab for space, Blueprint for machines, Forest Notebook for biology). It then excludes any family used in the last 3 videos. Validate contrast in code with an APCA/WCAG check, and fall back to the family default if the hue shift fails it.

### Typography (all Google Fonts, OFL, via `@remotion/google-fonts`)
- **Display / hook / numbers**: pick one per video from a pool of *Fredoka*, *Baloo 2*, *Lilita One*, *Rubik* (800) and *Bricolage Grotesque* (800).
- **Captions**: a heavy rounded sans for legibility: *Nunito* 900, *Rubik* 800 or *Figtree* 900.
- **Labels**: the same family as the captions at 600-700, or a hand-feel accent font (*Gochi Hand*, *Patrick Hand*) used only for arrow annotations, for a whiteboard feel.
- Caps rule: only hook keywords and numbers use caps. Captions are sentence case, which reads faster.

### Caption style
- **Position**: centred horizontally. The vertical centre of the caption block sits at **y ≈ 1180-1280** (about 62-67% of the height), above the bottom UI. The alternative is a "top-third" layout at y ≈ 520 when the diagram needs the lower area; the variation engine picks per scene, but at most one switch per 10 s.
- **Size**: 78-96 px and 2-4 words per page. Maximum width 820 px (use `fitText` from `@remotion/layout-utils` to shrink rather than wrap to 3 lines). Maximum 2 lines.
- **Style**: white or `paper` text with a 10-12 px `ink` stroke (`paint-order: stroke`). The **active word** gets either a coloured fill (`captionHi`) plus a 1.08 scale bump, or a rounded "highlighter pill" behind it in `accent1` that slides word to word. The pill is the default because it is distinctive.
- Entrance per page: words pop with a 2-frame stagger (scale 0.8 → 1, opacity 0 → 1). There is no exit animation, because a hard cut to the next page is snappier.
- **Emphasis words**: when the script marks a word with `*word*`, the caption renders it in `accent1` and 1.25x size, and can trigger an SFX.
- Keep the `text` leading space required by `@remotion/captions`.

### Safe zones (union of Shorts / TikTok / Reels, 1080x1920)
| Zone | Rule |
|---|---|
| Top 0-220 px | No key content (status bar, search / "Following/For You" tabs) |
| Bottom 1440-1920 px (480 px) | No key content: title, channel, description, music ticker, comment bar |
| Right 900-1080 px (180 px) | No key content in y 700-1700 (like/comment/share rail) |
| Left 0-60 px | Margin |
| **Key-content box** | **x 60-900, y 220-1420** (captions, labels, numbers, the mascot's face) |

Backgrounds and decorative motion may bleed full-frame. Add a dev-only `<SafeZoneOverlay>` in Remotion Studio, and put a QA check in Phase 3 that asserts no caption or label bounding box leaves the key box. The bounding boxes can be computed from layout props, with no vision needed.

### Mascot / guide: "Pip"
An original character, designed to be built entirely from SVG primitives:

- **Body**: a soft "pebble", a superellipse path about 260x300 px, slightly wider at the bottom. Fill `accent2` and 6 px `ink` outline, with a lighter belly patch ellipse (`paper` at 40%).
- **Eyes**: two white circles (r = 34) with `ink` pupils (r = 14) that can translate ±8 px to look at the current diagram focal point. Each eye has a small white highlight dot. Eyelids are `bg`-coloured rects with scaleY for blinks: every 2.5-5 s on a seeded random, lasting 4 frames.
- **Brows**: two short rounded strokes with rotation presets (neutral, raised, worried, determined).
- **Mouth**: 7 preset paths: smile, open-O, flat, grin, wobbly, "ooh" small circle, open-talk. While Pip "speaks" a line, the mouth alternates between open-talk and smile on word boundaries from the caption timings. This is deterministic and cheap, with no audio analysis.
- **Arms**: two capsule stubs pivoting at the shoulder, with poses: wave, point (toward a target x/y), shrug, both-up, think (one arm to the "chin").
- **Antenna**: one curved stroke with a small 4-point star "spark" at the tip. The **spark is Pip's signature**: it lights up (scale 1 → 1.6, colour → `accent1`, 6 radiating lines) at every "aha" moment. The antenna wobbles with a spring after any movement.
- **Motion**: idle float (translateY ±6 px sine, 2.4 s period), squash and stretch on landing (scaleY 0.9 / scaleX 1.08 for 3 frames), and enters by "popping up" from the bottom edge of a card.
- **Variation per video**: body colour follows the palette. Pip has an accessory slot keyed to the topic category (lab goggles, an astronaut ring helmet, a chef hat, a hard hat, a tiny scarf). Each accessory is a separate SVG group anchored to the head.
- **Usage budget**: Pip appears in about 3-5 beats per video (hook reaction, the "wrong idea" beat, the aha, the twist), and does not cover the diagram. Pip is a *guide*, not the narrator's face. Keep Pip at 260-380 px tall, inside the key box, usually bottom-left (x 80-360, y 1050-1400) so the right-hand UI rail is clear.
- Why this is original: it is a generic primitive build (a pebble, dot eyes, an antenna spark) that references no existing character, and the spark-as-insight device is specific to this channel.

---

## 3. Scene-type catalogue (15 types)

Shared parameters every scene accepts (filled by the engine, not the LLM): `startFrame`, `durationInFrames`, `palette`, `layoutVariant` (`A|B|mirror`), `enterTransition`, `pipPose?`. Every parameter that **the LLM** fills is in a Zod schema. The LLM also returns `beatWords`: which narration words trigger which sub-animations, referenced by word index or a literal token. Each scene has a **safe fallback**: if the parameters fail validation, render `KeywordCard` with the same narration.

Motion vocabulary (shared helpers): `popIn` (spring scale), `drawOn` (stroke-dashoffset via `evolvePath` from `@remotion/paths`), `slideIn(dir)`, `typeOn`, `countUp`, `wiggle`, `pulse`, `flowAlong(path)` for particles, `pushIn` (camera scale 1 → 1.06 over the scene), `whipPan` (transition), `paperFlip` (transition), `irisWipe` (circle mask), `colorFlood`. Transitions use `@remotion/transitions` (`slide`, `wipe`, `fade`, custom `clockWipe`/circle) at 8-12 frames.

| # | Scene type | What it shows | LLM parameters | Motion | "Why is the sky blue?" example |
|---|---|---|---|---|---|
| 1 | **QuestionCard** (hook) | Big question with one hero object and a keyword highlight | `question` (≤6 words), `keyword`, `heroIcon`, `hookStyle` (`bold`, `contradiction`, `wrongAnswer`, `number`) | Text already on screen at frame 0 with a word-by-word scale pulse. The hero object bobs. The keyword fill sweeps in accent colour by 0.6 s. | "Why is the sky **BLUE**?" with a sun icon and a blue-tinted sky panel; Pip looks up, puzzled |
| 2 | **MythBuster** | A wrong explanation shown, then crossed or stamped out | `myth` (short), `mythIcon`, `verdict` (`NOPE`, `not quite`, `half-true`) | Myth card pops in. On the verdict word a big red scribble X draws on (`drawOn` 8 frames), the card shakes ±6 px and drops away with gravity. | "It reflects the ocean" plus an ocean icon, then scribble X and "NOPE" |
| 3 | **LabeledDiagram** | An object with 2-5 callout labels and leader lines | `subjectIcon` or `subjectShape`, `labels[] {text, anchor: [x%, y%], side}` | Subject pops in. Each leader line draws from the anchor dot outward (10 frames), then its label slides in, each timed to its word. A slow push-in throughout. | Earth with an atmosphere ring: labels "air", "nitrogen", "oxygen", "you're here" |
| 4 | **ProcessFlow** | 3-5 steps linked by a path, with particles moving along it | `steps[] {label, icon}`, `particleLabel?`, `direction` (`down`, `zigzag`, `circle`) | Nodes pop in one by one. The connecting path draws on, and dots then flow along it continuously (`flowAlong`, ≤40 particles). The active step gets a highlight ring. | Sun → light travels → hits air → scatters → reaches eye |
| 5 | **Analogy** ("X is like Y") | Split card: concept on the left, everyday thing on the right, joined by an "=" or "≈" | `concept {label, icon}`, `analog {label, icon}`, `bridgeWord` | The left card flips in, the "≈" draws on and pulses, the right card flips in. A Pip spark fires on the analog. | "Light hitting air" ≈ "a pinball hitting bumpers" (small balls bounce more) |
| 6 | **Comparison** (split screen) | Two or more items side by side, with property bars or tags | `items[2..3] {label, icon, value?, tag?}`, `metric?`, `winnerIndex?` | Vertical split wipes in. Bars grow from zero (`countUp` numbers). The winner side gets a scale bump and a glow ring (a solid ring, not a blur). | Blue light vs red light: wavelength "short" vs "long", scatter "LOTS" vs "little" |
| 7 | **ScaleZoom** | Continuous zoom between scales (city → molecule, or the reverse) | `levels[2..4] {label, icon, scaleNote}`, `direction` (`in`, `out`) | Camera scales 1 → 8x into a point, crossfading to the next level at the threshold, with a scale ticker ("×1,000,000") counting up. Easing `Easing.inOut(Easing.cubic)`. | Sky → air → a nitrogen molecule "1/3,000 the width of a hair" |
| 8 | **NumberReveal** | One big stat that counts up, with a comparison line | `number`, `unit`, `context` (≤8 words), `compareIcon?` | Digits roll (odometer-style mask per digit), land with a pop and an SFX ding, then the context line types on. | "Blue scatters about **5×** more than red" |
| 9 | **CauseEffect** chain | A domino chain of 2-4 causes and effects | `links[] {label, icon}` | Each card tips into the next like a domino (rotate around the bottom corner), with an arrow draw-on between them and a whoosh per hit. | Short waves → bump air more → spread across the sky → sky looks blue |
| 10 | **Spectrum / Scale bar** | A gradient or ruler with markers | `min`, `max`, `markers[] {label, position, color?}`, `unit?` | The bar fills left to right, markers drop in with a bounce, and a pointer slides to the focus marker. | The rainbow spectrum with violet, blue, green, red markers; the pointer lands on blue |
| 11 | **BeforeAfter** | Same scene, two states, with a slider wipe | `before {label, scene}`, `after {label, scene}`, `changeWord` | A vertical divider slides across at the change word, revealing the after state. The labels swap. | "No air (Moon): black sky" → "With air (Earth): blue sky" |
| 12 | **Timeline** | 3-6 dated events on a line | `events[] {date, label, icon}`, `orientation` | The line draws on and the camera pans along it (translateX). Each event pops in as the camera reaches it. | (Bonus beat) 1871 Rayleigh explains it → 1905 Einstein refines → today: why sunsets are red |
| 13 | **RealityCutaway** (stock footage) | Real footage in a rounded "photo card" frame, with a label | `stockQuery` (2-4 words), `caption`, `framing` (`polaroid`, `phone`, `window`) | The card slides in tilted -3° with a paper shadow, and the footage plays at 0.5-1.0x with a Ken Burns push. The frame never goes full-bleed, which keeps it on-brand and makes the decode cheaper. | Real clip of a clear blue sky, then a sunset clip, in a "window" frame |
| 14 | **PipReaction** (pattern interrupt) | Pip close-up reacting, with a thought or speech bubble | `emotion` (`confused`, `amazed`, `skeptical`, `excited`), `bubbleText?` (≤5 words), `prop?` | A quick zoom-punch (scale 1.15 → 1 over 6 frames), antenna wobble, brows plus mouth preset, and the bubble pops. Hold for no more than 2 s. | "Wait... then why isn't it **purple**?" with a skeptical face |
| 15 | **AnswerReveal** (payoff) | The one-sentence answer, with a colour flood and a summary icon trio | `answer` (≤12 words), `icons[3]`, `floodColor` | The screen holds for 0.4 s while the music dips, then a circular `colorFlood` from Pip's spark fills the frame. The answer text lands word by word, and the 3 icons pop in a row as a mini-recap. | Blue flood: "Air bounces blue light everywhere, so the whole sky glows blue." |

Optional extras for later: **MapScene** (world or simplified region outline from Natural Earth public-domain shapes, with pins and arcs), **Cutaway/XRay** (a circular magnifier lens that shows the inside of an object as it moves over it), and **Counting/GridScene** (100 dots, 1 highlighted, for "1 in 100" facts).

### How the LLM describes a video (render-props sketch)
```ts
type Beat = {
  id: string;
  narration: string;              // exact text spoken during this beat
  scene: SceneSpec;               // discriminated union on `type` (15 types)
  emphasis?: string[];            // words to highlight/trigger SFX
  pip?: { pose: PipPose; emotion: PipEmotion; lookAt?: [number, number] };
};
// The script LLM outputs Beat[]; the engine maps word timings -> frames,
// assigns transitions/palette/layout from the StyleSeed, and validates density:
//   - 10-16 beats; no beat > 8 s; first 3 beats ≤ 4.5 s each
//   - ≥ 6 distinct scene types per video; no type used > 3 times
//   - must contain exactly 1 QuestionCard (first) and 1 AnswerReveal (last 30%)
```
A second, cheap "director" pass (Haiku, low effort) can rewrite scene choices that break the density rules. Plain code can enforce the rules and ask for a retry.

### Render-cost notes (2 vCPU)
- SVG and CSS transforms are cheap. Avoid `filter` (blur, drop-shadow), `backdrop-filter`, `mix-blend-mode` on large layers, and box-shadows with a large blur radius.
- Keep particles at ≤ 60-80 SVG nodes moving at once, and use deterministic `random(seed)` from Remotion.
- Stock footage is the most expensive part (decoding). Limit it to ≤ 2 RealityCutaway beats per video. Pre-transcode clips with ffmpeg to 720x1280 H.264 (they render inside a card, so full 1080p is unnecessary), trimmed to the needed length.
- Render at 30 fps, `jpeg` frames, `concurrency: 2`. Rough expectation for SVG-only scenes is about 2,250 frames in 3-6 min, but measure this in Phase 3.

---

## 4. Storyboard: "Why is the sky blue?" (75 s, 13 beats)

Palette: **Sunday Paper**, hue-shifted toward a cooler cream. Display font Fredoka; captions Nunito 900 with the pill highlight. Pip accessory: tiny aviator goggles. Music: light pizzicato or marimba bed at 100-110 BPM.

| # | Time | Scene | Narration (approx.) | Visual and motion | SFX |
|---|---|---|---|---|---|
| 1 | 0.0-2.8 | QuestionCard (`contradiction`) | "Why is the sky blue... when space is pitch black?" | Frame 0: "Why is the sky **BLUE**?" already on screen. The panel splits: top half blue sky, bottom half black space with stars. Pip pops up bottom-left looking up, and its pupils move between the halves. | Pop at 0.1 s; whoosh on the split |
| 2 | 2.8-6.5 | MythBuster | "Most people say it's reflecting the ocean. Nope." | An ocean card with wavy lines pops in; a red scribble X draws on "Nope", and the card falls off screen. | Pen scribble, thud |
| 3 | 6.5-10.5 | PipReaction | "The answer is way weirder, and it starts with sunlight." | Pip with raised brows, goggles down, bubble "weirder?!". Zoom-punch. | Boing |
| 4 | 10.5-15.5 | Spectrum | "Sunlight looks white, but it's actually every colour mixed together." | A white beam enters from the left and splits through a prism into a spectrum bar. The markers drop in: red, orange, yellow, green, blue, violet. | Shimmer swell |
| 5 | 15.5-21.5 | Comparison | "Each colour travels as a wave. Red waves are long and lazy. Blue waves are short and choppy." | Split screen: a long red sine wave on the left and a short tight blue one on the right, both scrolling horizontally. Labels "long" and "short" pop on the spoken word. | Two soft clicks |
| 6 | 21.5-27.0 | ScaleZoom | "Now, our air is made of tiny molecules, thousands of times smaller than a hair." | Zoom from a sky with clouds through a hair-width ruler to a nitrogen molecule (two outlined circles). A scale ticker counts to ×10,000. | Riser whoosh |
| 7 | 27.0-34.0 | Analogy | "When light hits them it's like a pinball. The small, quick blue waves get bounced around much more." | Left: blue wave hitting molecules. Right: pinball and bumpers, with a ball ricocheting. The "≈" pulses and Pip's spark fires on "pinball". | Pinball "dink" x3 |
| 8 | 34.0-39.5 | NumberReveal | "In fact, blue light scatters about five times more than red." | Odometer roll to **5×**, then a blue ball bouncing 5 times vs a red ball once. | Tick-tick count, ding |
| 9 | 39.5-46.5 | ProcessFlow (`zigzag`) | "So blue light gets scattered all across the sky, and comes at your eyes from every direction." | Sun at top. Blue dots flow along branching zigzag paths that spread across the frame and converge on an eye icon at the bottom (≤60 particles). Red/yellow dots go mostly straight. | Airy whoosh bed |
| 10 | 46.5-50.0 | PipReaction | "But wait, violet is even shorter. Why isn't the sky purple?" | Pip squints suspiciously, bubble "purple??". A quick violet tint flash. | Record-scratch-lite |
| 11 | 50.0-56.0 | CauseEffect | "The sun sends less violet, and your eyes are way better at seeing blue." | Two domino cards: "less violet from the sun" topples "eyes love blue", which topples into a blue eye. | Domino clacks |
| 12 | 56.0-63.0 | AnswerReveal | "So: air bounces blue light everywhere, and the whole sky glows blue." | Music dips for 0.4 s, Pip's spark flashes and a blue colour flood fills from the antenna. The answer lands word by word, then the recap icons appear: sun, molecule, eye. | Riser, then chime |
| 13a | 63.0-69.5 | RealityCutaway plus BeforeAfter | "Bonus: at sunset, light crosses way more air. The blue is scattered away, and only orange and red get through." | A real sunset clip in a "window" frame, then a slider wipe: a short path through air at noon vs a long path at sunset. | Whoosh, warm swell |
| 13b | 69.5-75.0 | Loop out (QuestionCard layout) | "So next time you look up and someone asks you..." | Colours shift back to the hook's exact split blue/black layout; Pip looks up the same way as frame 0. Hard cut back to the start makes a seamless loop into "Why is the sky blue?" | Music resolves with no tail (cut on the downbeat) |

Count check: 13 beats with 9 distinct scene types. The longest beat is 7 s, and each carries 2-4 micro-beats. Hook within 0.2 s, payoff at 75%, bonus twist, loop.

---

## 5. Music and SFX: sources, licenses and mixing

### Licensing principle
Use **only audio that you can license for commercial use on all four platforms, and keep proof of the license**. Prefer CC0 or "no Content ID" sources. Store a `license` record per asset (source URL, license, download date, certificate file) in the DB, alongside the Pexels/Pixabay attribution already planned.

| Source | License | Use for | Caveats |
|---|---|---|---|
| **Freesound.org** (filter to **CC0 only**) | CC0 per-sound (others are CC-BY or CC-BY-NC, so filter strictly) | Whooshes, pops, clicks, risers, dings | The API supports a license filter. Download once, curate about 80-150 SFX into a versioned local pack, and never fetch at render time. |
| **Kenney.nl audio packs** (Interface Sounds, Digital Audio, Impact Sounds) | CC0 | UI pops, clicks, bounces | High quality and consistent. The best starting SFX pack. |
| **Sonniss GDC Game Audio Bundles** | Royalty-free, commercial use, no attribution (VERIFY current year's license text) | Whooshes, impacts, ambiences | Raw files cannot be redistributed (keep them out of a public repo). Use in rendered video is fine. |
| **Pixabay Music and SFX** | Pixabay Content License (commercial use, no attribution) | Music beds | **Some tracks are registered in Content ID** by their composers, and free downloads can still be claimed. Pixabay marks these and offers a license certificate for disputes (VERIFY on pixabay.com/service/license-summary). **Exclude Content-ID-flagged tracks** and keep a certificate per track. |
| **YouTube Audio Library** | Per-track terms; some tracks need attribution | YouTube-only fallback | Terms are worded for content you create, and whether use outside YouTube (TikTok/IG/FB) is allowed varies per track (VERIFY in Studio). **Do not use it for cross-posted videos.** |
| **Kevin MacLeod / incompetech** | CC BY 4.0 | Music beds | Attribution is required in every description (automatable). Overused and recognisable, so use it sparingly. |
| **Self-generated music** (recommended long-term) | You own it | Unique beds | Generate 20-40 beds offline with a free DAW or a procedural generator (for example a Tone.js offline render script: seeded chord progression, marimba/pluck/pad presets, 100-120 BPM). Zero claim risk and unique per channel. A good Phase 3+ task. |

Avoid TikTok/Instagram in-app library music. It cannot be attached through the publishing APIs and isn't licensed for re-use off-platform. Avoid AI-music services unless their terms clearly grant commercial ownership.

### Music pool rules
- Keep **30+ beds** tagged by mood (`curious`, `playful`, `wonder`, `upbeat`) and BPM. Do not repeat a bed within the last 10 videos, and never use the same bed twice in one day.
- Choose bed length ≥ the video length, or use beds with a clean loop point. Trim to end on a bar line at the loop-out cut.
- Store the BPM so scene cuts can optionally snap to the nearest beat (±3 frames) for a rhythmic feel.

### Mix targets (final file)
- **Voice**: dialogue-led. Normalise the voice stem to about -16 LUFS integrated, with light compression (ffmpeg `acompressor` ratio 3:1) and a high-pass at 80 Hz.
- **Music bed under voice**: about **-28 to -32 LUFS**, which is roughly 14-18 dB below the voice. While Pip is silent or during gaps longer than 0.5 s, raise it 4-6 dB (ducking release 250 ms). Implement the ducking as a Remotion `<Audio volume={(f) => ...}>` envelope computed from caption word timings: voice active means duck. This is deterministic and needs no sidechain.
- **SFX**: peaks around -12 to -8 dBFS, short, with no SFX on top of a stressed syllable. Offset pops 1-2 frames *before* the visual.
- **Master**: two-pass ffmpeg `loudnorm` to **-14 LUFS integrated, -1.0 dBTP** (matches YouTube normalisation and is safe for TikTok/IG). The Phase 3 QA gate should already check loudness, so add an LRA ≤ 9 check too.
- Music dips to about -40 LUFS for 0.4-0.8 s before the AnswerReveal (the "silence beat").

---

## 6. Variation strategy (60 videos/month without looking templated)

YouTube's "inauthentic / repetitious content" policy targets content that looks **mass-produced from a template with only trivial changes**. The defence is real structural and visual variation, plus original scripts. Make the variation **seeded and recorded**, not random noise.

### A. StyleSeed (one per video, deterministic from the video id)
```ts
type StyleSeed = {
  paletteFamily: PaletteId; hueShift: number;          // -15..+15 OKLCH
  displayFont: FontId; captionFont: FontId;
  captionStyle: 'pill' | 'colorWord' | 'underlineSwipe' | 'boxedPage' | 'bouncyStack';
  captionPosition: 'mid' | 'upperThird' | 'adaptive';
  bgMotif: 'blobs' | 'dotGrid' | 'blueprintGrid' | 'paperFolds' | 'confettiDrift' | 'stripes';
  transitionSet: 'paperFlip' | 'whip' | 'iris' | 'slideStack' | 'wipeDiagonal';
  pipAccessory: AccessoryId; pipColorSlot: 'accent1' | 'accent2' | 'accent3';
  musicBedId: string; sfxPack: 'soft' | 'snappy' | 'retro';
  hookFormat: HookFormat; structure: StructureTemplate;
  layoutMirror: boolean;
};
```
- Store each video's StyleSeed in Turso as its **visual fingerprint**.
- **Distance rule**: a new seed must differ from each of the last 5 videos in at least 5 of the 13 fields, and must not repeat paletteFamily, musicBedId or hookFormat from the previous 3. Re-roll up to N times until it passes.

### B. Structural variation (most important for YPP)
Rotate between **5-6 narrative structures** the script LLM must follow:
1. *Myth → truth*: MythBuster early.
2. *Zoom journey*: ScaleZoom as the spine, everyday → microscopic → back.
3. *Experiment*: "Imagine you try X..." with BeforeAfter and Comparison.
4. *Countdown*: "3 things happen when..." with numbered beats.
5. *Pip's investigation*: Pip asks, gets it wrong, gets corrected. More PipReaction.
6. *History detective*: Timeline-led, for "who discovered/why do we..." topics.

Each structure has a different allowed scene-type mix and order grammar, so scene sequences really differ. Enforce **≤ 60% scene-type-sequence overlap** with any of the last 10 videos (Jaccard on scene-type bigrams).

### C. Content-driven visuals
- Topic-specific icons and objects (from the icon index) and topic-specific stock clips make every video's actual imagery different.
- Diagram parameters (labels, numbers, analogies) come from the script, so no two LabeledDiagrams look the same.
- Pip's accessory and prop follow the topic category.

### D. Micro-variation inside scenes
- Each scene component has 2-3 `layoutVariant`s (for example, LabeledDiagram labels on the left, the right, or radial), plus mirroring.
- Entrance easing and timing jitter ±10-15% from the seed.
- Background blob shapes are generated from noise with the seed.

### E. Voice and audio variation
- 2-3 Edge/Azure voices with distinct personas mapped to structures, or keep one voice for brand consistency and vary rate and pitch by ±5%. Recommendation: **one primary voice** (brand), plus an occasional "Pip line" in a second, higher voice for PipReaction bubbles.
- Music pool rotation as in section 5.

### F. Guardrails
- Code QA (Phase 3 gate):
  - ≥ 6 distinct scene types
  - ≥ 10 scene changes
  - no static span > 3 s
  - caption boxes inside the safe area
  - fingerprint-distance rule satisfied
- Every 2 weeks, render a contact sheet: one frame every 5 s for the last 14 videos, in a grid. It is a cheap visual sanity check that the channel doesn't look like one video on repeat. It can be sent in the Telegram notification.

---

## Implementation order (suggested for Phase 3 planning)
1. Render-props schema change: `Beat[]` with `SceneSpec` union and `StyleSeed`; script-LLM prompt and Zod schema for beats.
2. Shared motion primitives, palette tokens, caption styles, safe-zone overlay and grain.
3. Scenes, first wave (covers the Phase 3 criteria): QuestionCard, LabeledDiagram, ProcessFlow, Comparison, ScaleZoom, AnswerReveal, plus KeywordCard fallback.
4. Pip (SVG parts, poses, mouth-on-word-timing, spark).
5. Second wave: Analogy, NumberReveal, MythBuster, CauseEffect, BeforeAfter, PipReaction, RealityCutaway (stock).
6. Third wave: Spectrum, Timeline, Map.
7. Audio: SFX pack curation (Kenney + Freesound CC0), music pool with license records, ducking envelope, loudnorm master.
8. Variation engine plus fingerprint store plus QA rules; measure render time on the 2-vCPU runner.

## Sources
- [YouTube Help: Restrictions on claimed music](https://support.google.com/youtube/answer/6364458)
- [YouTube Help: Learn about Content ID claims](https://support.google.com/youtube/answer/6013276)
- [Scratch forum quoting YouTube Audio Library terms (secondhand)](https://scratch.mit.edu/discuss/post/4684339)
- [hellothematic: music rules for TikTok, Instagram, YouTube](https://hellothematic.com/music-rules-tiktok-instagram-youtube/)
- [Uppbeat: copyright-safe music for Shorts, Reels and TikTok](https://uppbeat.io/blog/royalty-free-and-copyright-free-music/copyright-safe-music-for-shorts-reels-and-tiktok-how-to-post-without-claims-or-mutes)
- [Quasa: Pixabay free music can trigger a claim (FR)](https://quasa.io/fr/media/musique-gratuite-sur-youtube-pixabay-peut-declencher-une-reclamation)
- [hellothematic: Thematic vs Pixabay](https://hellothematic.com/thematic-vs-pixabay/)
- [freetouse: "no copyright" music subject to claims](https://freetouse.com/blog/no-copyright-music-subject-to-copyright-claims)
- Everything else (retention heuristics, safe-zone pixel values, icon-set licenses, Kenney/Freesound/Sonniss licensing, render-cost guidance) is from working knowledge and was not re-verified online in this session.
