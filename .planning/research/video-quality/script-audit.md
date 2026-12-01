# Script audit and redesign: ELI5 Shorts Engine

Scope: the script side only (prompts, schema, writer/verifier loop, guards). Read-only audit of `/Applications/MAMP/htdocs/eli5` at `3a935eb`.
Evidence run: `runs/j_20261201164612_a2a0ca` ("Why is the sky blue?", seed `sci-001`). The published narration is `script.t1.rev1.json` (t1 failed fact-check, rev1 passed).

Supporting files in this folder:
- `/private/tmp/claude-501/-Applications-MAMP-htdocs-eli5/1f33433c-cbe9-45dd-8db5-8e7ac866a609/scratchpad/research/sky-blue-example.json`: the rewritten example script in the proposed beat format (section 5).
- `/private/tmp/claude-501/-Applications-MAMP-htdocs-eli5/1f33433c-cbe9-45dd-8db5-8e7ac866a609/scratchpad/tools/readability.py`: the readability script used for the numbers below (heuristic syllable counter; port to TS for the guard).

---

## 1. Diagnosis

### 1.1 What was actually said (rev1, the voiced script)

Sentences that fail ELI5, quoted from `script.t1.rev1.json`:

| Beat | Quote | Problem |
|---|---|---|
| 1 | "Each color travels as a wave, and each wave has its own length." | Introduces "wavelength" as an abstract property with no picture. A 5-year-old (or a tired adult) has nothing to hang it on. |
| 2 | "When sunlight pours into the **atmosphere**, it runs into air **molecules**. These molecules are much smaller than the waves of light." | Two jargon words in one sentence. "Much smaller than the waves of light" is the textbook Rayleigh condition (size << wavelength). It is written for the fact-checker, not the viewer. |
| 2 | "Short waves get **scattered** by these tiny molecules far more than long waves do." | "Scattered" is the technical term and is never explained. This is the core reveal of the video, and it is delivered in jargon. |
| 3 | "Think of blue light as quick, short ripples that get jostled by every tiny post in the water." | The analogy arrives *after* the jargon, so it explains something the viewer already lost. "Jostled by posts" is also a picture almost nobody has seen. |
| 3 | "**The sizes here describe the wave, not a ball bumping into people.**" | Meta-commentary about the *previous* draft's analogy, spoken aloud in the final video. The viewer never heard a ball analogy. See 1.3: the verifier's `fix` text leaked into narration. |
| 4 | "Violet is scattered even more, but our eyes are less **sensitive** to it, and some violet is **absorbed** high up." | Three abstract words in one sentence, and the weakest of the reasons ("absorbed high up") is chosen over the main one (the sun emits less violet). The verifier said so but passed it. |
| 5 | "...leaving the longer red and orange waves to reach your eyes." | Fine content, but it reuses "longer waves", a concept that never landed. |

The first attempt (`script.t1.json`) was worse. It is the one the owner describes:
- "it bumps into tiny gas **molecules**, mostly **nitrogen and oxygen**, that are much smaller than the light's **wavelength**." (27 words; the longest sentence in either draft)
- "Those tiny molecules scatter short **wavelengths**, the blues and violets, much more strongly than the longer reds and oranges."
- "our eyes are more **sensitive** to blue"

Other weaknesses in both drafts:
- **No contractions** ("it is really", "you will know"). This reads like an essay and sounds stiff in TTS.
- **The hook is the bare seed question** ("Why is the sky blue?"), with no tension, no stakes and no visual promise. That is compliant with D-03 but not a hook.
- **The close does not loop**: "So next time you look up, you will know exactly why the sky is blue." then "Why is the sky blue?" repeats the answer rather than flowing into the question. t1's "you will know that is exactly why" is ungrammatical.
- **Lecture order**: explanation → explanation → analogy → twist. The simple picture comes third, after the jargon.

### 1.2 Reading level (computed)

`readability.py` (Flesch-Kincaid with a heuristic syllable counter; narration = hook + beats + close):

| Script | Words | Sentences | Avg words/sentence | Longest | FK grade | Flesch ease | ≥3-syllable words |
|---|---|---|---|---|---|---|---|
| t1 (rejected) | 182 | 11 | 16.5 | 27 | **6.3** | 79.4 | 6.0% |
| rev1 (voiced) | 224 | 16 | 14.0 | 22 | **5.1** | 83.5 | 4.9% |
| Example rewrite (section 5) | 220 | 27 | 8.1 | 19 | **1.8** | 96.7 | 2.7% |

Key finding: **FK alone would not have caught this.** rev1 scores grade 5.1, which looks "simple", yet contains molecules, atmosphere, scattered, sensitive and absorbed. FK only measures syllables and sentence length, not *concept* load. "Molecule" is 3 syllables, the same as "banana". The primary guard must be a jargon/concept gate. FK and sentence length are secondary guards.

Timing calibration from the same run: rev1 has 224 words, and the last caption ends at 78,388 ms (Edge, `en-US-AndrewMultilingualNeural`). That is **about 2.86 words/s (171 wpm)**. The 62–88 s window is therefore about **177–250 words** for this voice. The brief's 150–210 words would give **52–73 s**: the bottom of that range fails AUD-03/VID-06. Short ELI5 sentences add pauses, so the effective rate drops a little. I recommend a **target of 185–225 words and a hard gate of 175–235**, with the measured audio duration (AUD-03) as the final authority. The example (220 words) projects to about 77–82 s. rev1's `estimatedWords: 200` was really 224 (12% off), so **word count must be computed in code**, never trusted from the model.

### 1.3 Causes in the prompt, schema and loop

`config/prompts/script.md`:
1. **Audience calibration pushes toward pop-science.** "The audience is adults and older teens" plus "simple ideas and everyday words, NOT talking down" tells Haiku to write for adults, so it reaches for adult science vocabulary. The prompt never states a reading-level target, a sentence-length limit or a word list.
2. **The jargon loophole.** "No jargon unless you immediately explain it in everyday words." The model treats "tiny gas molecules, mostly nitrogen and oxygen" as satisfying this rule, because the adjective "tiny" counts as an explanation. There is no banned list and no definition of what counts as an explanation.
3. **The accuracy threat produces defensive jargon.** "Every factual claim will be checked by an independent verifier" makes the writer hedge with precise terms ("much smaller than the light's wavelength") that a verifier will tick as accurate. The prompt never says that plain-word substitutions are acceptable to the verifier.
4. **"Short sentences beat long ones"** is advice, not a rule. Result: 27- and 22-word sentences.
5. **Beat kinds `explanation | analogy | twist`** give a lecture structure (mechanism first, analogy later). Nothing asks for the curiosity arc (picture → "but why?" → reveal). "Use at least one explanation" practically guarantees that the explanation beat is written in technical register.
6. **The hook rule is only "say the question in 2 s"**, with no hook craft (contrast, surprise, stakes).
7. **`diagramCue` is optional (nullable), "unused until Phase 3"**, and comes last in the beat. Visuals are an afterthought, so the narration is not written to be *shown*.
8. **"Aim for about 180 to 200 spoken words"** together with a model-reported `estimatedWords` means nothing enforces length.

`config/prompts/factcheck.md`:
9. **"When unsure between two labels, choose the stricter one"**, with no policy on analogies. That is how the ball-in-hallway analogy was labelled `misleading` twice (once in the beat and once in the `analogy` field, so a single analogy counted as two failing claims). It is defensible here, but the same rule will punish *any* simple picture and teach the writer that jargon is safe and analogies are risky. That is the opposite of what the channel needs.
10. **The `fix` field is written in the verifier's register** and contains asides ("(The sizes are about the wave's length, not a ball bumping into people.)").

Loop / adapter (`apps/pipeline/src/adapters/llm/anthropic.ts`, `writeScript`):
11. **Revisions do not include the previous script.** The user message is only `Question`, `Category` and the feedback. The prompt says "keep everything else that was fine", but the model cannot see what was fine, so rev1 is a fresh rewrite (5 beats instead of 4, new sentences). It then took the verifier's fix and its parenthetical almost verbatim, which produced the meta line "The sizes here describe the wave, not a ball bumping into people." **Fix:** send the previous script JSON on revisions, and tell the writer to rewrite fixes in its own ELI5 words and never to quote verifier text.
12. **No pre-fact-check lint.** The topic loop goes script → fact-check → (revise) with nothing checking readability, length or banned words, so rev1 shipped with all of them.

### 1.4 A conflict to resolve: "grade 2–4" vs Made-for-Kids

D-02 (Phase 1 CONTEXT) chose an adult "smart friend" persona *specifically* to support `selfDeclaredMadeForKids=false` and avoid a Made-for-Kids classification. YouTube's MFK factors include child-directed language, animated characters and simple educational content. Moving to grade 2–4 vocabulary **and** animated characters raises that risk. MFK means no comments, no personalized ads and much lower RPM. The design below separates the two: **kid-simple words and sentence shapes, adult tone and subject framing.** The rules are no addressing the viewer as a child, no nursery register, no cutesy mascot voice, and flat explainer-style visuals (diagrams, objects, silhouettes) rather than cartoon children. The banned list keeps the kid-directed words from the current prompt. This should be noted as a decision for Phase 2/3 discussion.

---

## 2. Rewritten script prompt (drop-in `config/prompts/script.md`)

This assumes the beat schema in section 3. The user message (built in `anthropic.ts`) should carry: `Question`, `Category`, and the Phase 2 / CONT-06 variation picks chosen in code (`Structure`, `Hook style`, `Analogy world`). On a revision it should also carry `Previous script (JSON)`, the fact-check feedback and the lint feedback.

```markdown
You write the narration AND the scene plan for a 62-88 second vertical "explain like I'm 5" video. The finished video is animated: every beat you write becomes one animated scene. Your job: an original, accurate explanation that a smart 8-year-old could follow word for word, and that an adult still enjoys.

## Who you are talking to

- One curious person, as "you". Warm, playful, confident. Think of a favorite older cousin who makes everything sound like a secret worth knowing.
- Simple words, never baby talk. Do NOT address the viewer as a child. Never say: kids, kiddo, little ones, boys and girls, sweetie, buddy, friends, guys.
- Use contractions (it's, you're, don't, that's). Write for the ear, not the page.

## The language rules (strict, checked by code)

1. Every sentence 15 words or fewer. Most sentences 6 to 12 words. One idea per sentence.
2. Use words a second or third grader knows: sun, air, water, bounce, push, squeeze, tiny, huge, fast, slow, hot, cold, wiggle, spin, stretch, shake, glow.
3. Science words are banned. Do not use: molecule, atom, particle, photon, electron, proton, wavelength, frequency, spectrum, radiation, scatter, scattering, absorb, emit, atmosphere, phenomenon, mechanism, process, chemical, compound, nitrogen, oxygen, carbon dioxide, velocity, density, friction, sensitive, essentially, approximately, significantly, therefore, thus, however.
   Say what the thing DOES or LOOKS LIKE instead:
   - molecules / particles -> "tiny bits of air", "tiny bits of water"
   - scatter -> "bounce off in every direction"
   - wavelength -> "how long or short the wave is"
   - atmosphere -> "the air around Earth", "the sky"
   - absorb -> "soak up"; emit -> "give off", "send out"
   - sensitive -> "good at noticing"
   If a topic truly cannot be explained without one special word (for example "gravity", "germs", "DNA"), you may use at most ONE, and only if the very next sentence says what it is with an everyday picture ("Gravity is the pull that makes a dropped ball fall").
4. Numbers: round them and make them feel real by comparing them to something the viewer can see ("about as wide as a hair", "five times more"). No units the viewer can't picture (no nanometers, no kelvin).
5. No hedging filler ("basically", "in other words", "it turns out that", "scientists say"). If the true answer is unknown, say so plainly: "Nobody knows for sure yet."

## The shape of the story

Write 6 to 9 beats. Each beat is ONE scene, 15 to 45 spoken words. Use these roles in this order unless the user message gives a different Structure:

1. `hook` (first beat, 8 to 14 words): the question or a punchier twist on it. Its first sentence must be 8 words or fewer, so it lands in the first 2 seconds. Make it a hook, not a label: add contrast, surprise or stakes ("Why is the sky blue? Not green. Not pink. Blue."; "Your body is mostly empty space. So why can't you walk through walls?"). Never "Have you ever wondered", never a greeting or channel intro.
2. `picture` (one or two beats): build the simple picture with an everyday thing the viewer already knows (a pond, a trampoline, a crowded bus, a fridge, a bike pump, a sponge). Set up only what the reveal needs.
3. `question`: the "but why?" beat. Point at the puzzle the picture creates, so the viewer leans in ("But here's the weird part...").
4. `reveal`: the real answer, in plain words, using the picture you built. This is the beat the fact-checker cares most about: simple, but true.
5. `wow`: one surprising, true extra fact or consequence that makes the viewer want to tell someone.
6. `callback` (optional): use the same idea to explain a second thing the viewer has seen (the reveal paying off twice).
7. `close` (last beat): a short line that flows straight back into the hook when the video loops. End mid-thought so the hook finishes it ("So next time someone looks up and asks you," then the hook plays again). No call to action of any kind: never follow, like, subscribe, comment, share, or "part 2".

Use one central analogy and stay inside it. Do not stack three different comparisons.

## Analogies must be honest

An analogy may show WHAT happens (the result) more freely than WHY it happens (the cause). If your analogy suggests a cause, that cause must be the real one. Before you keep an analogy, ask: "If the viewer believed this picture literally, about the one point I'm using it for, would they be wrong?" If yes, pick another analogy or use it only for the result.

## Write for the animation

Each beat becomes one animated scene, so write narration that can be SHOWN: concrete things moving, splitting, growing, racing, piling up. For every beat fill `visual`:
- `scene`: one of `title_card`, `analogy_scene`, `labeled_diagram`, `process_flow`, `comparison`, `scale_zoom`, `character_moment`. Use at least 3 different scene types, at least 2 of `labeled_diagram`, `process_flow`, `comparison`, `scale_zoom`, and never the same type 3 beats in a row.
- `description`: 1 or 2 sentences an animator could draw from: what is on screen, what moves, and where it ends up. Flat, clean explainer style. Use objects, arrows, simple silhouettes. No cartoon children, no text walls.
- `cast`: ids from the top-level `cast` list that appear in this scene. Define each recurring thing once in `cast` (id, label, look) and reuse it, so the same "blue light" looks the same in every scene.
- `motion`: the main movement (see the schema enum).
- `labels`: up to 4 short on-diagram labels (1 to 3 words each), or an empty list.
- `emphasis`: an exact word or short phrase copied from this beat's narration. The key animation moment fires when the narrator says it.
- `onScreenText` (on the beat): up to 5 words of big on-screen text that sum up the beat, or null.

## Length

Total spoken words across all beats: 185 to 225. That is about 65 to 82 seconds of voiceover. Too short fails the platform minimum; too long gets cut. Code counts the words. You don't need to.

## Hard rules

- Accuracy first. Simple is fine. False is not. Plain-word swaps ("tiny bits of air" for molecules, "bounce" for scatter) are allowed and expected. An independent checker reviews every claim, including your analogy and your visual descriptions.
- Original wording only. Do not copy or closely paraphrase any existing explanation, article or post.
- No medical, legal or financial advice, and no instructions for anything dangerous.
- Plain text in every field: no SSML, XML, HTML, markdown, emoji, URLs, hashtags or bracketed stage directions in narration.
- Write numbers the way they should be spoken when that avoids ambiguity ("five times", "a hundred million").

## Revisions

If the user message includes a previous script plus feedback, this is a revision:
- Start from the previous script. Keep every beat that wasn't flagged as close to unchanged as you can.
- For each flagged claim, rewrite that sentence in YOUR OWN simple words using the reason given. The suggested fix shows the meaning, not the wording. Never paste reviewer text, and never mention an earlier draft or a different analogy ("not a ball bumping into people" must never be spoken).
- For each lint problem (banned word, long sentence, length), fix exactly that.
- All rules above still apply.

Return only the structured output.
```

Notes on the prompt:
- The banned list in the prompt and the code guard (section 4) should be loaded from one source (e.g. `config/prompts/jargon.yaml`) and interpolated, so they never drift. The prompt loader already versions prompts (`promptVersion`).
- The sentence limit is 15 words in the prompt and 20 in the code gate, which leaves headroom so near-misses do not trigger a revision.

---

## 3. Script output for animated scenes

### 3.1 Draft zod schema (replaces `packages/core/src/schemas/script.ts`)

Design choices:
- The hook and close become **beats** (roles), because each one is also a scene. `scriptToNarration` becomes `beats.map(b => b.narration).join(' ')`. `RenderProps.hook` takes `beats[0].onScreenText ?? beats[0].narration`.
- Keep it flat and enum-heavy, which suits LLM structured output. Keep numeric/length rules **out of the JSON schema** (structured-output JSON Schema support for `minItems`/`maxLength` is partial) and enforce them in `lintScript()` in code. The adapter already re-validates with `safeParse`, so `.superRefine` can live in a separate `ScriptLintSchema` or plain function.
- Drop `estimatedWords` (computed in code).

```ts
import { z } from 'zod';

export const BeatRoleSchema = z.enum([
  'hook', 'picture', 'question', 'wrong_guess', 'reveal', 'wow', 'callback', 'close',
]);

/** VID-02 needs labeled_diagram, process_flow, comparison, scale_zoom; the rest are framing scenes. */
export const SceneTypeSchema = z.enum([
  'title_card', 'analogy_scene', 'labeled_diagram', 'process_flow', 'comparison', 'scale_zoom', 'character_moment',
]);
export const DIAGRAM_SCENES = ['labeled_diagram', 'process_flow', 'comparison', 'scale_zoom'] as const;

export const MotionSchema = z.enum([
  'appear', 'swap', 'split', 'merge', 'bounce', 'travel', 'zoom_in', 'zoom_out',
  'compare', 'converge', 'grow', 'shrink', 'count_up', 'loop',
]);

const CastId = z.string().regex(/^[a-z][a-zA-Z0-9]{1,23}$/);

export const CastMemberSchema = z.object({
  id: CastId.describe('camelCase id reused by beats, e.g. "blueWave"'),
  label: z.string().describe('Short name, 1-3 words'),
  look: z.string().describe('One line: how it should be drawn, flat explainer style'),
});

export const VisualSchema = z.object({
  scene: SceneTypeSchema,
  description: z.string().describe('1-2 sentences: what is on screen, what moves, where it ends'),
  cast: z.array(CastId).describe('Cast ids visible in this scene'),
  motion: MotionSchema,
  labels: z.array(z.string()).describe('Up to 4 on-diagram labels, 1-3 words each'),
  emphasis: z.string().describe('Exact word/phrase from this beat narration; key animation fires on it'),
});

export const BeatSchema = z.object({
  id: z.string().regex(/^b\d{1,2}$/),
  role: BeatRoleSchema,
  narration: z.string().describe('Spoken text for this scene, 15-45 words, short simple sentences'),
  onScreenText: z.string().nullable().describe('Up to 5 words of big on-screen text, or null'),
  visual: VisualSchema,
});

export const ScriptSchema = z.object({
  angle: z.string().describe('One line: the fresh angle this video takes on the question'),
  analogy: z.object({
    everydayThing: z.string(),
    explains: z.string().describe('What part of the real answer the analogy stands for'),
  }),
  cast: z.array(CastMemberSchema),
  beats: z.array(BeatSchema),
});
export type Script = z.infer<typeof ScriptSchema>;

export function scriptToNarration(s: Script): string {
  return s.beats.map((b) => b.narration.trim()).filter(Boolean).join(' ');
}
```

Structural checks in `lintScript()` (code, not schema): 6–9 beats; `beats[0].role === 'hook'`; last role `close`; exactly one `reveal`, with a `picture` before it; ids unique; every `visual.cast` id exists in `cast`; `emphasis` is a case-insensitive substring of that beat's narration; labels ≤ 4 and ≤ 3 words; onScreenText ≤ 5 words; ≥ 3 distinct scene types; ≥ 2 distinct `DIAGRAM_SCENES`; no scene type 3 times in a row.

### 3.2 How it feeds the visual layer

1. **Beat timing from TTS word timings.** `tts.json` already holds `Caption[]` (224 entries for 224 words in this run, with startMs/endMs). Narration is the beats joined in order, so beat *i* spans caption tokens `[sum(words before i), sum(words through i))`. Edge WordBoundary tokens can differ from a whitespace split (numbers, punctuation, "isn't"). Align with a normalized-token walk (lowercase, strip punctuation, greedy match) and fall back to proportional time-by-word-count if the match drifts. Output: `beatTimings: {beatId, startMs, endMs, emphasisMs}[]`, where `emphasisMs` is the startMs of the first caption token of `visual.emphasis` inside the beat.
2. **RenderProps gains `scenes`**: `{ beatId, scene, motion, cast, labels, onScreenText, startMs, endMs, emphasisMs, params }[]` plus the `cast` table. The Remotion composition renders a `<Sequence>` per scene, picks a component by `scene` type, and keys the main motion keyframe to `emphasisMs`. Captions stay as they are, layered on top.
3. **`description` → render params.** Free text cannot be rendered deterministically. Two options:
   - (a) **Template library only** (cheapest): each scene component takes `cast`, `labels`, `motion` and `onScreenText` and draws generic shapes/icons per cast member (an icon lookup by `label`/`look` keywords). `description` is used only for stock-footage search terms and the QA log.
   - (b) **Recommended: a second cheap "storyboard" call** (Haiku, after fact-check passes) that maps each beat's `description` to a **discriminated union** of per-scene-type params, validated with zod. For example, `comparison: {left:{castId,caption}, right:{castId,caption}, verdict}`; `scale_zoom: {from, to, steps[]}`; `process_flow: {steps: string[] (2-5)}`; `labeled_diagram: {subject, parts: {label, castId}[]}`. This keeps the writer prompt focused on language (the thing that failed), and the visual contract can change in Phase 3 without touching the writer.
4. **Fact-check covers visuals too.** Send `visual.description` and `labels` to the verifier (it already checked t1's diagram cue: "Red waves pass straight through"). An animation that shows a false mechanism is as misleading as a sentence that states one.
5. **Variation (CONT-06 / YPP).** A fixed 7-role sequence every day is a template. Code should pick per video, and log, a `Structure` (e.g. A: hook→picture→question→reveal→wow→callback→close; B myth-first: hook→wrong_guess→question→reveal→wow→close; C zoom: hook→scale_zoom picture→reveal→wow→close; D what-if: hook→picture "imagine X didn't exist"→question→reveal→callback→close), a `Hook style` (contrast / surprising claim / what-if / you-centric), and an `Analogy world` (kitchen, sports, playground, traffic, music, animals), all excluding the last N used. Pass them in the user message. `lintScript` validates against the chosen structure.

---

## 4. Automated guards

Run a pure `lintScript(script): LintIssue[]` in `packages/core` **before** fact-check. If there are issues, do a writer revision with the issue list (no verifier cost), at most 2 lint revisions, then go to fact-check. Re-lint after any fact-check revision too. Golden tests: `script.t1.json` and `script.t1.rev1.json` must fail; the example in section 5 must pass.

### 4.1 Length
- `words = scriptToNarration(s).split(/\s+/).filter(Boolean).length`.
- Target 185–225 words; **reject < 175 or > 235** (2.86 w/s calibration → about 61–82 s before pauses).
- Per beat 8–45 words (hook 8–14).
- Calibrate per voice: after each TTS, store `words / (lastCaption.endMs/1000)` per voice id and use a rolling median to compute the word window. AUD-03 (measured audio duration 62–88 s, bounded tighten/extend) stays the final authority.

### 4.2 Readability
- **Flesch-Kincaid grade** `0.39*(W/S) + 11.8*(Y/W) − 15.59` on the narration, with syllables from a heuristic counter (vowel groups, minus silent final e and -ed/-es; see `readability.py`; npm `syllable` is an alternative). **Gate: FK ≤ 4.5.** Measured: t1 6.3 (fail), rev1 5.1 (fail), example 1.8 (pass).
- **Sentence length**: max 20 words (gate) and average ≤ 12 (gate). Measured: t1 avg 16.5 / max 27, rev1 14.0 / 22, example 8.1 / 19.
- **Long words**: ≤ 4% of words with ≥ 3 syllables, excluding an allowlist of common long words (every, everyone, everything, anything, another, together, already, remember, family, animal, banana, beautiful, important, energy, direction, different, actually, usually, probably, difficult, dinosaur, computer). Allowlist entries cost nothing.
- FK is a secondary signal (see 1.2: rev1's 5.1 hid five jargon words). The jargon gate below is the primary one.

### 4.3 Jargon / concept gate
One YAML (`config/prompts/jargon.yaml`) shared by the prompt and the code:
- `banned` (always a lint failure; match whole words plus simple inflections `s|es|ed|ing|ic|ical`): molecule, atom, particle, photon, electron, proton, neutron, wavelength, frequency, spectrum, radiation, scatter, absorb, emit, atmosphere, phenomenon, mechanism, process, chemical, compound, nitrogen, oxygen, hydrogen, carbon dioxide, velocity, acceleration, density, friction, sensitive, wavelength, nanometer, kelvin, essentially, approximately, significantly, therefore, thus, however, furthermore, consequently, respectively. Each entry also has a `say` suggestion (molecule → "tiny bits of ...") that goes straight into the lint feedback.
- `explainOnce` (allowed at most once per script, and only if the next sentence contains an "is the / is a / means" definition): gravity, germs, cells, DNA, virus, bacteria, magnet, electricity, energy, pressure. A topic-specific list can be added per category.
- `kidDirected` (MFK guard, failure): kids, kiddo, little ones, boys and girls, sweetie, buddy.
- `cta` (failure): subscribe, follow for, like and, comment below, share this, part 2, link in bio.
- Catch-all for jargon not on the list: any word not in a common-word list (top about 5,000 English words by frequency, plus the allowlist) and with ≥ 3 syllables is reported as `rare_word` (a warning). More than 3 warnings is a failure. **Check the license of whichever word-frequency list you commit** (some popular lists have unclear terms). An alternative with no list dependency is a cheap Haiku "kid reviewer" call that returns `{word, simplerSay}[]` for any word a 9-year-old might not know. I'd keep it optional.

### 4.4 Shape and visual checks
The checks are listed in 3.1. In addition: the hook's first sentence is ≤ 8 words and the hook contains `?` (or the role is `wrong_guess` structure B); the close contains no CTA; no text in brackets; no `<`/`>`; no digits with units (`\d+\s?(nm|km/h|°)`).

### 4.5 Fact-check prompt: ELI5 simplification vs inaccuracy

Changes, then the full text:
- An explicit **"acceptable ELI5 simplifications" list** so plain-word swaps and outcome-only analogies are not penalized.
- An **"analogy literal test"**: misleading only if believing the analogy literally *on the point it is used for* gives a wrong cause, direction or rough size. Count an analogy once, not once per field.
- Replace "When unsure... choose the stricter one" with a **tie-break that is strict on causes and numbers and lenient on omitted detail**.
- **Fixes must be in ELI5 register** (same banned list, ≤ 15 words per sentence) and must be pure replacement sentences, with no commentary.
- Add `beatId` (and `where: narration | visual | onScreenText | analogy`) to each claim, so revisions can target one beat. Schema addition: `beatId: z.string().nullable()`, `where: z.enum([...])`. `factCheckPasses` is unchanged (D-09 stays in code).

```markdown
You are an independent fact-checker for short animated "explain like I'm 5" videos. You receive the question and a script made of beats. Each beat has spoken narration, optional on-screen text and a visual plan the animator will draw. Find and label every factual claim. You do not rewrite the script and you do not decide whether it is published.

## What to extract

Extract every factual claim in every beat's `narration`, `onScreenText`, `visual.description` and `visual.labels`, and in the top-level `analogy`. A factual claim is any statement or depiction of how the world is, how something works, a number, a cause, a direction or a comparison. A visual that SHOWS something happening is a claim, just like a sentence that says it.

Count each idea once. If the same analogy or claim appears in several places (for example in a beat and in `analogy`), list it once and name the beat where it first appears. Skip jokes, opinions and rhetorical questions that assert nothing.

For each claim give `beatId` (e.g. "b5", or null for the top-level analogy) and `where` (narration, onScreenText, visual or analogy).

## This is ELI5: what simplification is allowed

The script is written for a smart 8-year-old on purpose. These are NOT errors and must be labelled `accurate` or `oversimplified_but_fair`:
- Everyday words for technical things: "tiny bits of air" for molecules, "bounce off in every direction" for scattering, "soak up" for absorb, "the air around Earth" for the atmosphere, "short, quick waves" for short wavelength / high frequency.
- Leaving out details, exceptions, secondary causes or the math, as long as the main cause given is the real main cause.
- Rounded numbers inside the commonly cited range ("about five times more", "more than all the sand on every beach").
- Analogies and visuals that show WHAT happens (the result) without claiming WHY.
- Analogies that do suggest a cause, when that cause matches the real one in direction and rough size.

## What is still wrong

Label `misleading` or `false` when a typical viewer would walk away believing something wrong:
- A wrong cause or mechanism, including one implied by an analogy or a visual. The analogy test: "If the viewer believed this picture literally, about the one point it is used for, would they be wrong?" If yes, it is misleading.
- The wrong direction of an effect (more vs less, faster vs slower, toward vs away).
- A number or size off by more than about 2x from the accepted value, or a made-up number.
- A false absolute that matters ("all", "never", "only") where the exceptions would change the viewer's understanding.
- A secondary reason presented as the main reason, when the main reason is left out entirely and the viewer would get the answer wrong because of it.
- A visual that shows something that does not happen (for example, light visibly hitting and rebounding off a single dot like a ball, when the script's point is about waves).

## Labels

- `accurate`: correct as stated.
- `oversimplified_but_fair`: simplified, but a viewer who later learns the full story would say "yes, that's the simple version", not "that was wrong".
- `misleading`: see "What is still wrong".
- `false`: wrong.

Tie-break: be strict about causes, directions and numbers. Be lenient about missing detail and plain-word swaps. When torn between `accurate` and `oversimplified_but_fair`, either is fine. When torn between `oversimplified_but_fair` and `misleading`, choose `misleading` only if you can name the specific wrong belief the viewer would form. Write that wrong belief in `reason`.

## For each claim

- `reason`: one or two sentences explaining the label. For `misleading`/`false`, name the wrong belief a viewer would form.
- `fix`: for `misleading` or `false` only, replacement narration the writer can adapt: plain words a second grader knows, sentences of 15 words or fewer, none of these words: molecule, atom, particle, wavelength, frequency, scatter, absorb, emit, atmosphere, spectrum, radiation. No notes, no parentheses, no reference to earlier drafts. Otherwise null.

## Summary

`summary`: two or three sentences on overall accuracy and the single most important problem, if any.

Do NOT output an overall pass/fail, verdict, score or recommendation. The decision is computed in code from your labels.

Return only the structured output.
```

Applied to this run: t1's ball-in-hallway analogy would still be labelled `misleading`, correctly, because the literal reading "bigger thing passes through crowds more easily" gives the wrong cause, and it would now count once instead of twice. rev1's "some violet is absorbed high up" would become `misleading` under the "secondary reason as main reason" rule (the verifier itself noted the main reason was missing). The example in section 5 uses swaps ("tiny bits of air", "bounce") that are explicitly allowed.

### 4.6 Loop changes (code)
1. `writeScript` on a revision: include `Previous script (JSON)` in the user message (`anthropic.ts` currently sends only question/category/feedback).
2. Order: write → lint (≤ 2 lint revisions) → fact-check → if fail, revise (fact + lint feedback) → lint → fact-check (maxRevisions as now).
3. `buildFeedback` groups failing claims by `beatId`, so the writer edits one beat.
4. Log FK, word count, words/sentence and lint warnings per script in the job metadata (feeds the Phase 4 metadata log and lets you tune thresholds from real runs).

---

## 5. Example: "Why is the sky blue?" in the new beat format

Full JSON: `/private/tmp/claude-501/-Applications-MAMP-htdocs-eli5/1f33433c-cbe9-45dd-8db5-8e7ac866a609/scratchpad/research/sky-blue-example.json`

Measured: **220 words, 27 sentences, avg 8.1 words/sentence, longest 19, FK grade 1.8, Flesch ease 96.7, 0 banned words**, 8 beats, 5 distinct scene types (4 of them diagram types), every `emphasis` is a substring of its narration. Projected voiceover about 77–82 s.

Cast: `sunbeam` (thick white beam), `airBit` (tiny round speck), `blueWave` (short tight fast blue squiggle), `redWave` (long slow red squiggle), `viewer` (flat silhouette looking up). Analogy: ripples on a pond (light travels as waves; blue waves short and quick, red long and lazy). Angle: the sky and the sunset are the same trick.

| # | Role | Narration | On-screen | Scene / motion | Visual |
|---|---|---|---|---|---|
| b1 | hook | Why is the sky blue? Not green. Not pink. Blue. | Why BLUE? | title_card / swap, emphasis "Blue" | Huge question text over a flat sky. The sky flashes green, then pink, then snaps back to blue on each word. |
| b2 | picture | Sunlight looks white, but it's really every color mixed together. Red, orange, yellow, green, blue and purple, all packed into one beam. | White = all colors | process_flow / split, "every color" | A white sunbeam hits a raindrop and fans out into six labeled colored stripes, each appearing as it is named. |
| b3 | picture | Now, the air around you isn't empty. It's full of tiny bits, way too small to see. One breath holds more of them than all the grains of sand on every beach on Earth. | 1 breath > all the sand | scale_zoom / zoom_in, "One breath" | Zoom from a breath cloud into a swarm of dots. Split: one breath of dots vs a pile of beach sand, a ">" sign pops in. |
| b4 | question | Sunlight flying through all those tiny bits gets bounced around. But here's the weird part. They don't bounce every color the same. | Not fair to every color | labeled_diagram / bounce, "the same" | The sunbeam crosses a field of air bits; sparks fly off sideways; a big question mark hangs over the colors. |
| b5 | reveal | Light moves in waves, kind of like ripples on a pond. Red light makes long, lazy waves. Blue light makes short, quick ones. And tiny bits of air bounce the short blue waves about five times more than the long red ones. | Blue bounces 5x more | comparison / compare, "five times" | Left: long slow red ripple; right: short fast blue ripple; both roll into air bits. Blue sprays off in all directions, red mostly rolls on, and a "5x" counter ticks up. |
| b6 | wow | So blue gets tossed all over the sky and comes at you from every direction. The whole sky glows blue! Purple bounces even more. But the sun makes less purple, and your eyes aren't great at seeing it. | Why not purple? | labeled_diagram / converge, "every direction" | A person under a sky dome; blue arrows reach their eyes from everywhere. A small purple arrow fades as "less purple" and a squinting-eye icon pop in. |
| b7 | callback | Now look at a sunset. The sun is low, so its light takes a much longer trip through the air. Along the way, most of the blue gets bounced away. What's left? Red and orange. | Longer trip = red sky | comparison / travel, "longer trip" | Side view of curved Earth with a thin air layer: short noon path vs long slanted sunset path; blue dots peel off along the long path until only red/orange arrive. |
| b8 | close | Same air, same sunlight, just a longer trip. So next time someone looks up and asks you, | Same trick | title_card / merge, "Same air" | Day and sunset skies merge; the person looks up; hold on blue, so the loop lands on "Why is the sky blue?" |

Accuracy notes for the verifier (my own check): "every color mixed together" (accurate: the visible spectrum). One breath (~0.5 L, ~1e22 molecules) vs Earth's beach sand (~7.5e18 grains, common estimate): true by about 1,000x. "About five times more" for blue (~450 nm) vs red (~700 nm) under the λ⁻⁴ law is ~5.9x (fair; it would be ~9x for violet vs red, so "about five" is the conservative choice). Purple bounces more but the sun emits less violet and eyes are less sensitive to it: both main reasons are given. The sunset mechanism is right. "Bounced around" for scattering is an allowed plain-word swap. The only claim I'd expect a strict verifier to discuss is "five times"; if it flags it, "several times more" is a safe fallback.

What changed versus rev1: no science words (molecules/atmosphere/scattered/sensitive/absorbed are gone); the picture comes before the reveal; one analogy (pond ripples) carried through; a real "but why?" beat; a wow fact with a vivid scale comparison; the sunset reused as a payoff; a close that hands off to the hook; every beat drawable, with a sync word.
