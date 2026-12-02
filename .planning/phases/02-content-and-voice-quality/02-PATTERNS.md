# Phase 2: Content and Voice Quality - Pattern Map

**Mapped:** 2026-12-02
**Files analyzed:** 58 new/modified (core 21, pipeline 25, config/data 8, tests 12 incl. modified)
**Analogs found:** 53 / 58 (5 have no in-repo analog; see "No Analog Found")

All paths are relative to `/Applications/MAMP/htdocs/eli5`. Line numbers refer to the current `main` (commit `91ec96e`).

---

## File Classification

### packages/core (pure, no I/O)

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `packages/core/src/schemas/script.ts` (replace) | model (Zod) | transform | itself + `.planning/research/video-quality/sky-blue-example.json` | exact |
| `packages/core/src/schemas/factcheck.ts` (+ `beatId`, `where`) | model | transform | itself | exact |
| `packages/core/src/schemas/music.ts` (new) | model | file-I/O (manifest) | `packages/core/src/schemas/topic.ts` (`SeedSchema`/`SeedFileSchema`) + `render-props.ts` `StaticFileNameSchema` | exact |
| `packages/core/src/schemas/variation.ts` (new) | model | transform | `packages/core/src/schemas/topic.ts` | role-match |
| `packages/core/src/schemas/config/tts.ts` (+ `fal`, `speed`) | config | n/a | itself (`EdgeTtsConfigSchema`) | exact |
| `packages/core/src/schemas/config/index.ts` (+ `pipeline.duration`, `music`, paths, captions mode) | config | n/a | itself | exact |
| `packages/core/src/schemas/config/llm.ts` (+ classifier model/effort) | config | n/a | itself | exact |
| `packages/core/src/schemas/config/topics.ts` (+ rotation/lowWater/dedupe) | config | n/a | itself | exact |
| `packages/core/src/script/lint.ts` (new) | utility (pure verdict) | transform | `packages/core/src/schemas/factcheck.ts` `factCheckPasses`/`failingClaims` (verdict in code) | role-match |
| `packages/core/src/script/readability.ts` (new) | utility | transform | none (port of `scratchpad/tools/readability.py`) | no analog |
| `packages/core/src/topics/similarity.ts` (new) | utility | transform | `packages/core/src/captions/pages.ts` (pure core fn + doc style) | partial |
| `packages/core/src/topics/safety-prefilter.ts` (new) | utility | transform | `apps/pipeline/test/seeds.test.ts` lines 9-11 (`BANNED` regex, moved) | exact (move) |
| `packages/core/src/captions/fold.ts` (new) | utility | transform | `apps/pipeline/src/adapters/tts/edge-captions.ts` | exact |
| `packages/core/src/captions/align.ts` (new) | utility | transform | prototype `Overlay.tsx` `buildTokens` (lines 35-44, worktree) | exact |
| `packages/core/src/captions/pages.ts` (+ sentence mode) | utility | transform | itself + prototype `Overlay.tsx` `paginate` (lines 45-59) | exact |
| `packages/core/src/metadata/limits.ts` (new) | utility | transform | `apps/pipeline/src/stages/metadata.ts` | role-match |
| `packages/core/src/errors.ts` (+ new error classes) | utility | n/a | itself (`TtsError`, `LlmOutputError`) | exact |
| `packages/core/src/ports/llm.ts` (WriteScriptInput, classify, sameQuestion) | port | request-response | itself | exact |
| `packages/core/src/ports/tts.ts` (+ cost/chars meta) | port | request-response | itself | exact |
| `packages/core/src/ports/music.ts` (manifest-shaped track, exclude-last) | port | file-I/O | itself | exact |
| `packages/core/src/ports/topics.ts` (+ unused count / candidates) | port | CRUD | itself | exact |
| `packages/core/src/index.ts` (exports) | barrel | n/a | itself | exact |

### apps/pipeline

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `apps/pipeline/src/adapters/tts/fal.ts` (new) | adapter/service | request-response (HTTP queue + download) | `adapters/tts/edge.ts` (shape, retry, TtsError) + `adapters/llm/anthropic.ts` (injected fetch) + `adapters/publish/youtube.ts` `sanitizeGoogleError` | exact (composite) |
| `apps/pipeline/src/adapters/tts/index.ts` | factory | n/a | `adapters/llm/index.ts` (env key check) | exact |
| `apps/pipeline/src/adapters/tts/fake.ts` (msPerWord 340, too-long mode) | adapter (fake) | file-I/O | itself | exact |
| `apps/pipeline/src/adapters/music/library.ts` (new) | adapter | file-I/O | `adapters/topics/seed-file.ts` (`readSeeds` validated JSON) | role-match |
| `apps/pipeline/src/adapters/music/fake.ts` (new) | adapter (fake) | file-I/O | `adapters/topics/fake.ts` + `adapters/tts/fake.ts` (`writeWav`) | exact |
| `apps/pipeline/src/adapters/music/index.ts` (new) | factory | n/a | `adapters/topics/index.ts` | exact |
| `apps/pipeline/src/adapters/llm/anthropic.ts` (writeScript prev+variation, classifyTopic, sameQuestion) | adapter | request-response | itself (`call<T>` helper lines 52-79) | exact |
| `apps/pipeline/src/adapters/llm/prompts.ts` (more names, placeholders, jargon.yaml) | utility | file-I/O | itself + `config.ts` `readYaml` | exact |
| `apps/pipeline/src/adapters/llm/fake.ts` (220-word sky-blue fixture, classify ok, dedupe distinct) | adapter (fake) | transform | itself | exact |
| `apps/pipeline/src/adapters/llm/index.ts` | factory | n/a | itself | exact |
| `apps/pipeline/src/adapters/topics/seed-file.ts` (rotation, low count) | adapter | CRUD | itself | exact |
| `apps/pipeline/src/audio/ffmpeg.ts` (new) | utility | file-I/O (subprocess) | `apps/pipeline/test/helpers/ffprobe.ts` | exact |
| `apps/pipeline/src/stages/safety.ts` (new) | stage | request-response | `stages/factcheck.ts` | exact |
| `apps/pipeline/src/stages/variation.ts` (new) | stage | CRUD (history query) | `stages/script.ts` + `db/repo.ts` | role-match |
| `apps/pipeline/src/stages/lint.ts` (new) | stage | transform | `stages/factcheck.ts` | exact |
| `apps/pipeline/src/stages/speed.ts` (new) | stage | file-I/O | `stages/tts.ts` + `stages/props.ts` | role-match |
| `apps/pipeline/src/stages/duration.ts` (new) | stage | transform | `orchestrator/topic-loop.ts` revision loop | role-match |
| `apps/pipeline/src/stages/mix.ts` (new) | stage | file-I/O | `stages/render.ts` (timed subprocess stage, logger) | role-match |
| `apps/pipeline/src/stages/metadata.ts` | stage | transform | itself | exact |
| `apps/pipeline/src/stages/props.ts` (hook from beats[0], narration.wav) | stage | file-I/O | itself | exact |
| `apps/pipeline/src/stages/tts.ts` (1:1 assert, cost) | stage | request-response | itself | exact |
| `apps/pipeline/src/stages/script.ts` (previous + variation + targets) | stage | request-response | itself | exact |
| `apps/pipeline/src/stages/render.ts` (output `video.voice.mp4`) | stage | file-I/O | itself | exact |
| `apps/pipeline/src/orchestrator/checkpoint.ts` (`inputSha`, WR-04) | middleware | n/a | itself | exact |
| `apps/pipeline/src/orchestrator/topic-loop.ts` (restructure) | orchestrator | event-driven loop | itself | exact |
| `apps/pipeline/src/orchestrator/run.ts` (speed/duration in loop, mix after render) | orchestrator | batch pipeline | itself | exact |
| `apps/pipeline/src/db/schema.ts` (+ `inputSha`, `duplicate` status, safety cols, `job_variations`, `topic_pairs`) | model | CRUD | itself | exact |
| `apps/pipeline/drizzle/0001_*.sql` + `meta/*` (generated) | migration | n/a | `apps/pipeline/drizzle/0000_goofy_vapor.sql` | exact |
| `apps/pipeline/src/db/repo.ts` (variations, pairs, safety cache, rotation query) | repository | CRUD | itself | exact |
| `apps/pipeline/src/cli.ts` (`seeds check`, `music scan`, `voice-sample`) | controller (CLI) | request-response | itself (`db migrate` branch lines 63-69) | exact |
| `apps/pipeline/src/container.ts` (+ music source) | provider/composition root | n/a | itself | exact |
| `apps/pipeline/src/config.ts` (paths resolution for music, maybe env overrides) | config | n/a | itself | exact |

### Config / data / docs

| File | Role | Closest Analog | Match |
|---|---|---|---|
| `config/prompts/script.md`, `factcheck.md` (replace) | prompt | `.planning/research/video-quality/script-audit.md` §2 / §4.5 (content); loader `prompts.ts` | exact |
| `config/prompts/topic-safety.md`, `topic-dedupe.md` (new) | prompt | `config/prompts/factcheck.md` | role-match |
| `config/prompts/jargon.yaml` (new) | config data | `config/default.yaml` (YAML via `yaml`) | role-match |
| `config/variation.yaml` (new) | config data | `config/default.yaml` | role-match |
| `config/default.yaml` | config | itself | exact |
| `music/manifest.json` (new) | data | `seeds/seeds.json` | exact |
| `.env.example` (+ `FAL_KEY=`) | config | itself (enforced by `test/real-config.test.ts` lines 63-101) | exact |
| `apps/video/src/Root.tsx` / `Eli5Short.tsx` (if `hook` prop source changes) | component | itself | exact |

### Tests

| Test | Analog |
|---|---|
| `apps/pipeline/test/fal.test.ts` | `apps/pipeline/test/anthropic.test.ts` (mockFetch, lines 21-44) + `captions.test.ts` |
| `apps/pipeline/test/fal-live.test.ts` | `apps/pipeline/test/edge-live.test.ts` (`describe.skipIf(!process.env.EDGE_LIVE)`) |
| `packages/core/test/fold.test.ts`, `align.test.ts` | `packages/core/test/caption-pages.test.ts` + `apps/pipeline/test/captions.test.ts` (fixture JSON golden) |
| `packages/core/test/lint.test.ts`, `similarity.test.ts`, `metadata.test.ts` | `packages/core/test/caption-pages.test.ts`, `schemas.test.ts` |
| `apps/pipeline/test/variation.test.ts`, `duration.test.ts` | `apps/pipeline/test/topic-loop.test.ts` (stubLlm, makeTestDeps, render mock) |
| `apps/pipeline/test/mix.test.ts` | `apps/pipeline/test/render.test.ts` + `test/helpers/ffprobe.ts` |
| `apps/pipeline/test/seeds.test.ts` (rotation, duplicates, low count) | itself |
| `apps/pipeline/test/checkpoint.test.ts` (+ inputSha stale) | itself (lines 26-55) |
| `apps/pipeline/test/e2e-fake.test.ts` (62-88 s) | itself |

---

## Pattern Assignments

### `packages/core/src/schemas/script.ts` (model, replace)

**Analog:** itself (lines 1-29). Keep: Zod object + `.describe()` on every field (the descriptions become the JSON-schema the LLM sees via `zodOutputFormat`), exported `type X = z.infer<...>`, and the pure `scriptToNarration` helper.

Current shape to replace (lines 3-21):
```ts
export const BeatSchema = z.object({
  kind: z.enum(['explanation', 'analogy', 'twist']),
  narration: z.string().describe('Spoken narration for this beat, in plain friendly language'),
  diagramCue: z.string().nullable().describe('Optional visual cue for a diagram scene; unused until Phase 3'),
});
...
  estimatedWords: z.number().int().describe('Approximate total spoken word count'),
```
Keep the narration helper pattern (lines 23-29), rewritten to join `beats.map(b => b.narration)` only (hook/close become beats with roles):
```ts
export function scriptToNarration(script: Script): string {
  return [script.hook, ...script.beats.map((b) => b.narration), script.loopBackClose]
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .join(' ');
}
```
Rules from RESEARCH: drop `estimatedWords` (WR-06), `diagramCue`, `onScreenText` (D-09); add role enum (hook, picture, wrong_guess, question, reveal, wow, callback, close), `labels` (≤4, 1-3 words), `summary` (≤30 words, for D-18). Fixture: `.planning/research/video-quality/sky-blue-example.json` minus `onScreenText`. Downstream consumers that read old fields and must change: `stages/props.ts` line 15 (`script.hook`), `stages/metadata.ts` line 14, `adapters/llm/fake.ts` lines 17-41, `orchestrator/topic-loop.ts` line 103 (`script.estimatedWords`), `test/topic-loop.test.ts` lines 22-34, `test/fixtures/anthropic-script-response.json`.

---

### `packages/core/src/schemas/music.ts` (model, new)

**Analog:** `packages/core/src/schemas/topic.ts` lines 20-32 (one-entry schema + array schema of a committed, owner-edited file) and `render-props.ts` lines 17-22 (path safety).

```ts
// topic.ts 21-32
export const SeedSchema = z.object({
  id: z.string().regex(/^(sci|tech|life|hist)-\d{3}$/),
  question: z.string().trim().min(5).refine((q) => q.endsWith('?'), { message: 'seed questions must end with "?"' }),
  category: SeedCategorySchema,
});
export type Seed = z.infer<typeof SeedSchema>;
export const SeedFileSchema = z.array(SeedSchema);
```
```ts
// render-props.ts 17-22 — reuse (or extend) for manifest `file`
export const StaticFileNameSchema = z
  .string()
  .min(1)
  .refine((s) => !/^[a-z][a-z0-9+.-]*:/i.test(s), 'audioFile must not be a URL')
  .refine((s) => !s.startsWith('/') && !s.startsWith('\\') && !/^[a-z]:[\\/]/i.test(s), 'audioFile must be relative')
  .refine((s) => !s.split(/[\\/]/).includes('..'), 'audioFile must not contain ".."');
```
Fields per RESEARCH Pattern 10: `id, file, title, artist, source, license, attributionRequired, creditLine, durationSec, loudnessLufs, startSec, allowedPlatforms`. Add a refine: `attributionRequired === true` implies `creditLine` non-null.

### `packages/core/src/schemas/variation.ts` (model, new)

**Analog:** `packages/core/src/schemas/topic.ts` (enum + object + inferred type). Shape: `{ structure, hookStyle, analogyWorld }` plus `VariationCatalogSchema` for `config/variation.yaml` (structures map id -> role array). Use `SeedCategorySchema`-style `z.enum` for structure ids only if the catalog is fixed; otherwise `z.string().min(1)` and validate membership against the loaded catalog.

---

### `packages/core/src/schemas/config/tts.ts` (config)

**Analog:** itself lines 1-21. Add a `FalTtsConfigSchema` variant to the discriminated union, same style as Edge:
```ts
export const EdgeTtsConfigSchema = z.object({
  provider: z.literal('edge'),
  voice: z.string().min(1).default('en-US-AndrewMultilingualNeural'),
  outputFormat: z.enum(['audio-24khz-48kbitrate-mono-mp3']).default('audio-24khz-48kbitrate-mono-mp3'),
});
export const TtsConfigSchema = z.discriminatedUnion('provider', [FakeTtsConfigSchema, EdgeTtsConfigSchema]);
```
Fal fields: `voice` default `'Chris'`, `voices: z.array(z.string()).default(['Chris'])` (AUD-05 pool kept unused), `outputFormat: 'mp3_44100_128'`, optional `stability`, `similarityBoost`, `seed`, `costPer1kChars: 0.08`, `pollIntervalMs`, `pollTimeoutMs`, `retries`. `speed` (`{ factor: 1.06, engine: 'atempo'|'rubberband', nudgeBand: 0.02 }`) should live outside the union (e.g. sibling `audio.speed` or a shared base merged into every variant) so fake/edge runs also get sped and scaled consistently. Update fake `msPerWord` default to 340 (Pitfall 2). Update `.env.example` comment `# TTS provider: fake | edge | fal.`

### `packages/core/src/schemas/config/index.ts` (config)

**Analog:** itself. Follow the `.prefault({})` sub-object pattern (lines 61-72) and the doc-comment-per-schema style:
```ts
export const PipelineConfigSchema = z.object({
  dryRun: z.boolean().default(false),
  maxTopicsPerRun: z.number().int().positive().default(3),
  maxRevisions: z.number().int().nonnegative().default(1),
});
...
export const AppConfigSchema = z.object({
  ...
  pipeline: PipelineConfigSchema.prefault({}),
```
Add: `pipeline.maxLintRevisions (2)`, `pipeline.maxCandidatesPerRun (10)`, `pipeline.duration { windowMs: [62000, 88000], targetSec: [70, 78], wordsPerSec: 2.8, lengthRevisions: 1 }`, `music { provider: 'library'|'fake', manifest: 'music/manifest.json' }`, `PathsConfigSchema` + `musicDir`/`variationFile`, `CaptionPagingConfigSchema.mode: 'window'|'sentence'`. Any new path field MUST also be resolved in `apps/pipeline/src/config.ts` lines 121-125:
```ts
cfg.paths = {
  runsDir: path.resolve(root, cfg.paths.runsDir),
  seedsFile: path.resolve(root, cfg.paths.seedsFile),
  promptsDir: path.resolve(root, cfg.paths.promptsDir),
};
```

---

### `packages/core/src/script/lint.ts` (utility, new)

**Analog:** `packages/core/src/schemas/factcheck.ts` lines 20-34 — the "verdict computed in code, never by the model" pattern, with a pure helper returning the failing items used as revision feedback:
```ts
const PASSING: ReadonlySet<ClaimLabel> = new Set<ClaimLabel>(['accurate', 'oversimplified_but_fair']);
/** D-09: the verdict is computed in code, never by the verifier. ... */
export function factCheckPasses(fc: FactCheck): boolean {
  return fc.claims.length > 0 && fc.claims.every((c) => PASSING.has(c.label));
}
export function failingClaims(fc: FactCheck): Claim[] {
  return fc.claims.filter((c) => !PASSING.has(c.label));
}
```
Mirror it: `lintScript(s, opts): LintIssue[]`, `lintPasses(issues) = !issues.some(i => i.severity === 'error')`, `lintFeedback(issues): string` (one line per issue, same as `buildFeedback` in `topic-loop.ts` lines 32-40). Skeleton signature is in RESEARCH "Lint skeleton". Jargon lists are passed in (`opts.jargon`), never read from disk in core. Include Pitfall 1 (`[ ] / < >` forbidden chars, `text.length <= 5000`) and Pitfall 4 (meta-commentary/parentheses) codes. Word count = `scriptToNarration(s).split(/\s+/).filter(Boolean).length` (WR-06).

### `packages/core/src/topics/safety-prefilter.ts` (utility, new — move)

**Analog / source:** `apps/pipeline/test/seeds.test.ts` lines 9-11:
```ts
// D-05: no medical advice, politics, war/tragedy, crime, NSFW, legal or financial topics.
const BANNED =
  /\b(cure|treat(ment)?|disease|cancer|diet|medicine|medication|drug|vaccine|vote|election|president|politic\w*|war|terror\w*|suicide|murder|sex\w*|invest\w*|stock market|crypto\w*|lawsuit|legal)\b/i;
```
Split per category (RESEARCH Pattern 5 lists) into `Record<SafetyCategory, RegExp>` and export `prefilterTopic(q): { category, match } | null`. Then change `seeds.test.ts` line 43-46 to import it from `@eli5/core` instead of a local regex. Note D-13: body curiosity must pass (do not ban `body`, `yawn`, `teeth`); "disease"/"cancer" stay banned only as advice triggers — calibrate against `seeds/seeds.json` in a test (all 100 seeds currently pass `BANNED`).

### `packages/core/src/topics/similarity.ts` (utility, new)

**Analog:** `packages/core/src/captions/pages.ts` (pure core function, long doc comment explaining the algorithm and its guarantees, `RangeError` on bad options, no imports beyond types). Functions: `normalizeQuestion(q): string[]`, `jaccard(a, b): number`, `classifyPair(score, { exact: 1.0, grey: 0.30 }) => 'duplicate'|'grey'|'distinct'`. Thresholds and measured pairs from RESEARCH Pattern 4 go in the doc comment (refrigerator pair 0.80 is a known false-positive risk; "ocean/sea salty" 0.33).

---

### `packages/core/src/captions/fold.ts` (utility, new)

**Analog:** `apps/pipeline/src/adapters/tts/edge-captions.ts` lines 17-39 — provider timing format -> `Caption[]` with the leading-space rule:
```ts
/** Edge reports offsets and durations in 100-ns ticks. */
const TICKS_PER_MS = 10_000;
export function edgeToCaptions(meta: EdgeMetadata | EdgeMetadata[]): Caption[] {
  const entries = (Array.isArray(meta) ? meta : [meta]).flatMap((m) => m.Metadata ?? []);
  const words = entries.filter((e) => e.Type === 'WordBoundary' && e.Data?.text?.Text);
  return words.map((e, i) => {
    const startMs = e.Data.Offset / TICKS_PER_MS;
    const endMs = (e.Data.Offset + (e.Data.Duration ?? 0)) / TICKS_PER_MS;
    return {
      text: (i === 0 ? '' : ' ') + e.Data.text!.Text,
      startMs, endMs, timestampMs: (startMs + endMs) / 2, confidence: null,
    };
  });
}
```
Use the fold algorithm in RESEARCH Pattern 7 (`foldCharTimings`), concatenating ALL chunks before folding. Put `FalTimestampChunk` Zod schema in core (or in the fal adapter) and keep `foldCharTimings` pure in core so it is golden-tested without the adapter. Edge's converter stays in the pipeline adapter dir (it is adapter-specific); fal's fold is in core because RESEARCH's responsibility map puts it there.

### `packages/core/src/captions/align.ts` (utility, new)

**Analog:** prototype `/Applications/MAMP/htdocs/eli5/.claude/worktrees/agent-ae3732b01cbe8780a/apps/video/src/proto3d/Overlay.tsx` lines 35-44:
```ts
const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9']/g, '');
function buildTokens(): Tok[] {
  const timed = captionsJson as Caption[];
  const words = (scriptJson as { text: string }).text.split(/\s+/).filter(Boolean);
  if (words.length !== timed.length) throw new Error(`caption/script word count mismatch: ${timed.length} vs ${words.length}`);
  return timed.map((c, i) => {
    if (norm(c.text) !== norm(words[i]!)) throw new Error(`caption/script word ${i} mismatch: "${c.text}" vs "${words[i]}"`);
    return { text: words[i]!, fromMs: c.startMs, toMs: c.endMs };
  });
}
```
Port as `alignCaptionsToScript(captions, narration): Caption[]` returning `Caption[]` (script word as display text, leading-space rule kept) and throwing `TtsError` (from `core/errors.ts`) naming the first mismatch index. RESEARCH adds curly-quote normalization (`’` -> `'`) and filtering of words with empty `norm`. Add `scaleCaptions(captions, factor)` (divide `startMs/endMs/timestampMs` by `f`, Pitfall 9).

### `packages/core/src/captions/pages.ts` (utility, modify — D-22)

**Analog:** itself (types `CaptionToken`/`CaptionPage` lines 3-14, options lines 16-21) + prototype `paginate` (Overlay.tsx lines 45-59):
```ts
function paginate(tokens: Tok[]): Page[] {
  const pages: Page[] = [];
  let cur: Tok[] = [];
  const flush = () => {
    if (cur.length) pages.push({ startMs: cur[0]!.fromMs, endMs: cur[cur.length - 1]!.toMs, tokens: cur });
    cur = [];
  };
  for (const tok of tokens) {
    if (cur.length && (cur.length >= 5 || tok.fromMs - cur[0]!.fromMs >= 1400)) flush();
    cur.push(tok);
    if (/[.?!]["')]*$/.test(tok.text) || (/[,;:]$/.test(tok.text) && cur.length >= 3)) flush();
  }
  flush();
  return pages;
}
```
Add `mode?: 'window' | 'sentence'` to `CaptionPagingOptions`; keep `toCaptionPages` default behaviour so `caption-pages.test.ts` stays green; reuse `toPage` (line 97-99). Hard rule: every token appears on exactly one page (add a coverage test).

### `packages/core/src/metadata/limits.ts` (utility, new)

**Analog:** `apps/pipeline/src/stages/metadata.ts` lines 1-17:
```ts
const TITLE_MAX = 90;
/** T-01-11: YouTube rejects '<' and '>' in titles and descriptions; stripping also limits markup injection. */
const stripAngles = (s: string): string => s.replace(/[<>]/g, '');
export function buildBasicMetadata(script: Script, topic: Topic, _channelName: string): PublishMetadata {
  const title = stripAngles(topic.question).trim().slice(0, TITLE_MAX).trim();
  const body = [script.hook, script.beats[0]?.narration].filter(Boolean).join(' ');
  const description = stripAngles(`${body}\n#Shorts #ELI5`);
  return { title, description, tags: ['eli5', 'explained', topic.category] };
}
```
Move `stripAngles` into core, add `LIMITS` table and description template from RESEARCH "Metadata builder" (byte-length check for YouTube description via `Buffer.byteLength` is not available in core if it must stay platform-neutral; use `new TextEncoder().encode(s).length`). Return type stays `PublishMetadata` (`packages/core/src/ports/publisher.ts` lines 1-5). Category hashtag map keyed by `SeedCategorySchema` values.

### `packages/core/src/errors.ts` (modify)

**Analog:** itself lines 17-20:
```ts
/** A TTS provider failed to produce narration with word timings. */
export class TtsError extends Error {
  override name = 'TtsError';
}
```
Add as needed: `retryable`/`kind` on `TtsError` (auth vs content-policy vs transient, RESEARCH error table), `DurationOutOfRangeError`, `TopicRejectedError` (reason prefix `unsafe:<cat>:prefilter|classifier`, `duplicate:<otherId>`, `length_out_of_range`). Same `override name` pattern; constructor with `readonly` params like `LlmOutputError` (lines 6-15). Extend `LlmOutputError.role` union with `'classifier'`.

### `packages/core/src/ports/*.ts` (modify)

**Analog:** themselves. `ports/llm.ts` lines 11-26 — extend input interfaces rather than adding positional args:
```ts
export interface WriteScriptInput {
  question: string;
  category: string;
  /** Fact-check feedback for a revision pass (D-10), or null for the first draft. */
  feedback: string | null;
}
export interface LlmClient {
  writeScript(input: WriteScriptInput): Promise<LlmResult<Script>>;
  factCheck(input: FactCheckInput): Promise<LlmResult<FactCheck>>;
}
```
Add `previous: Script | null`, `variation`, `targetWords: { min, max }`, structured `feedback: { fact?, lint?, length? }` (WR-05), plus `classifyTopic(input): Promise<LlmResult<SafetyVerdict>>` and `sameQuestion(a, b): Promise<LlmResult<{ same: boolean; reason: string }>>`. Every new method must be implemented in BOTH `anthropic.ts` and `fake.ts`, and in `test/topic-loop.test.ts` `stubLlm` (lines 54-67).
`ports/music.ts` currently says "Interface only in Phase 1" (line 1); replace `MusicPickInput.mood` with `{ minDurationSec, excludeTrackId, seed }` and return the manifest track (incl. `creditLine`, `loudnessLufs`, `startSec`, `allowedPlatforms`).
`ports/tts.ts`: add optional `chars`, `estimatedCostUsd`, `requestId` to `TtsResult` (D-04 cost logged).

---

### `apps/pipeline/src/adapters/tts/fal.ts` (adapter, request-response, new)

**Analog 1 — overall adapter shape, retry, TtsError:** `apps/pipeline/src/adapters/tts/edge.ts`

Imports (lines 1-8):
```ts
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import pRetry from 'p-retry';
import { TtsError, type EdgeTtsConfigSchema, type TtsProvider, type TtsResult } from '@eli5/core';
import type { z } from 'zod';
```
Config type + options (lines 10-15):
```ts
type EdgeTtsConfig = z.infer<typeof EdgeTtsConfigSchema>;
export interface EdgeTtsOptions {
  /** p-retry minTimeout between attempts (tests shorten it). */
  retryMinTimeoutMs?: number;
}
```
Retry wrapper + final error (lines 52-66):
```ts
export function createEdgeTtsProvider(cfg: EdgeTtsConfig, opts: EdgeTtsOptions = {}): TtsProvider {
  return {
    async synthesize({ text, outDir }): Promise<TtsResult> {
      await mkdir(outDir, { recursive: true });
      try {
        return await pRetry(() => synthesizeOnce(cfg, text, outDir), {
          retries: 2,
          minTimeout: opts.retryMinTimeoutMs ?? 1000,
        });
      } catch (e) {
        const msg = (e as Error).message;
        throw new TtsError(`Edge TTS failed: ${msg}. Set tts.provider: fake to run without TTS.`);
      }
    },
  };
}
```
For fal: non-retryable classes (401/403, 422) must abort p-retry via `AbortError` (p-retry 8) so they are not retried; the final message must NOT suggest a fallback provider for published videos (D-03). Write audio atomically like `edge.ts` line 39 (`rename` into place) — download to `narration.raw.mp3.tmp`, then rename.

**Analog 2 — injected fetch + deps object:** `apps/pipeline/src/adapters/llm/anthropic.ts` lines 19-25:
```ts
export interface AnthropicLlmDeps {
  apiKey: string;
  prompts: { script: LoadedPrompt; factcheck: LoadedPrompt };
  logger: Logger;
  /** Injectable fetch (tests mock HTTP with it). */
  fetch?: typeof fetch;
}
```
and child logger (line 50): `const log = deps.logger.child({ adapter: 'llm.anthropic' });` -> use `{ adapter: 'tts.fal' }`. Log only `request_id`, chars, duration, cost (Pitfall 11), like the `log.debug({ role, model, stopReason, usage }, ...)` at lines 69-72.

**Analog 3 — error sanitizing (never leak auth header or audio URL):** `apps/pipeline/src/adapters/publish/youtube.ts` lines 81-95 (`sanitizeGoogleError`): rebuild errors from status + short reason, `.replace(/Bearer\s+\S+/gi, '[REDACTED]')`, `.slice(0, 500)`. For fal redact `Key\s+\S+` and any `https://*.fal.media/...` URL.

**Validate response with Zod** (schema in RESEARCH Pattern 7), enforce download URL `https:` + host ending `.fal.media`, size cap (~20 MB), and use `status_url`/`response_url` from the submit response (Pitfall 10).

### `apps/pipeline/src/adapters/tts/index.ts` (factory)

**Analog:** `apps/pipeline/src/adapters/llm/index.ts` lines 12-22 (env-key check, error names variable only):
```ts
case 'anthropic': {
  // T-01-15: the key comes from env only; the error names the variable, never a value.
  const apiKey = deps.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new ConfigError('ANTHROPIC_API_KEY is required when llm.provider=anthropic');
  ...
}
```
Add `case 'fal'` reading `deps.env.FAL_KEY` (the literal `deps.env.FAL_KEY` form is what `real-config.test.ts` lines 83-89 scan for, so `.env.example` MUST gain `FAL_KEY=`). Keep the `never` exhaustiveness default (lines 13-16 of `tts/index.ts`).

### `apps/pipeline/src/adapters/tts/fake.ts` (modify)

**Analog:** itself lines 19-47. Keep the deterministic blip WAV; change default `msPerWord` to 340 via config (Pitfall 2) and add a config flag (e.g. `tooLongFactor`/`msPerWordOverrideOnce`) so `duration.test.ts` can force a too-long take, mirroring `FakeLlmConfigSchema.failFactCheck` (`schemas/config/llm.ts` lines 3-7).

---

### `apps/pipeline/src/adapters/music/library.ts` (adapter, file-I/O, new)

**Analog:** `apps/pipeline/src/adapters/topics/seed-file.ts` lines 11-20 (validated read of a committed, owner-edited JSON on every call):
```ts
/** T-01-10: the operator-editable seeds file is validated on every read. */
async function readSeeds(seedsFile: string): Promise<Seed[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(seedsFile, 'utf8'));
  } catch (e) {
    throw new Error(`could not read seeds file (${(e as Error).name}: ${(e as Error).message})`);
  }
  return SeedFileSchema.parse(raw);
}
```
and factory signature (lines 6-9, 26): `createXSource({ manifestFile, repoRoot, repo })`. Resolve `file` against the repo root and re-check it stays inside `music/` after `path.resolve`. Pick deterministically with a seeded PRNG (seed = sha256(jobId)) — same seeding approach as the variation picker.

### `apps/pipeline/src/adapters/music/fake.ts` + `index.ts` (new)

**Analogs:** `apps/pipeline/src/adapters/topics/fake.ts` (15 lines, deterministic constant) and `apps/pipeline/src/adapters/topics/index.ts` lines 7-17:
```ts
export function createTopicSource(cfg: AppConfig['topics'], deps: AdapterDeps): TopicSource {
  switch (cfg.provider) {
    case 'fake':
      return createFakeTopicSource();
    case 'seed-file':
      return createSeedFileTopicSource({ seedsFile: deps.config.paths.seedsFile, repo: deps.repo });
    default: {
      const unreachable: never = cfg;
      throw new ConfigError(`unknown topics.provider: ${String((unreachable as { provider: unknown }).provider)}`);
    }
  }
}
```
Fake music writes a short tone bed with `writeWav` from `apps/pipeline/src/adapters/tts/wav.ts` (same as `tts/fake.ts` line 44) into the job dir, so the mix test runs without committed music. Wire in `container.ts` lines 15-20 / 45-53 as `music: MusicSource`.

---

### `apps/pipeline/src/adapters/llm/anthropic.ts` (modify)

**Analog:** itself. All new calls go through the existing generic `call<T>()` (lines 52-79) — do not add another `messages.parse` site:
```ts
async function call<T>(spec: CallSpec<T>): Promise<LlmResult<T>> {
  let msg;
  try {
    msg = await client.messages.parse({
      model: spec.model,
      max_tokens: cfg.maxTokens,
      system: spec.prompt.text,
      messages: [{ role: 'user', content: spec.user }],
      output_config: { format: zodOutputFormat(spec.schema), effort: spec.effort },
    });
  } catch (e) {
    if (e instanceof Anthropic.APIError) throw e;
    ...
    throw new LlmOutputError('parse_error', spec.role, ...);
  }
  if (msg.stop_reason !== 'end_turn' || msg.parsed_output == null) {
    throw new LlmOutputError(msg.stop_reason ?? null, spec.role);
  }
  ...
}
```
User-message builder to extend (lines 82-98) — add `Structure`, `Hook style`, `Analogy world`, `Target words: {min}-{max}`, and on revisions `Previous script (JSON)` + per-kind feedback blocks (RESEARCH Pattern 2):
```ts
writeScript({ question, category, feedback }): Promise<LlmResult<Script>> {
  const parts = [`Question: ${question}`, `Category: ${category}`];
  if (feedback) {
    parts.push('', 'This is a revision. ...', feedback);
  }
  return call({ role: 'writer', model: cfg.writerModel, effort: cfg.writerEffort, prompt: deps.prompts.script, user: parts.join('\n'), schema: ScriptSchema });
},
```
`classifyTopic` / `sameQuestion`: `role: 'classifier'`, model `cfg.writerModel` (Haiku) or a new `classifierModel`, effort `low`. Never pass `temperature/top_p/top_k` (test enforces, `anthropic.test.ts` line 19 + 64). `deps.prompts` gains `topicSafety`, `topicDedupe`.

### `apps/pipeline/src/adapters/llm/prompts.ts` (modify)

**Analog:** itself lines 12-23:
```ts
export function loadPrompt(promptsDir: string, name: 'script' | 'factcheck'): LoadedPrompt {
  const file = path.join(promptsDir, `${name}.md`);
  ...
  return { text, version: createHash('sha256').update(text).digest('hex').slice(0, 12) };
}
```
Widen the name union (`'topic-safety' | 'topic-dedupe'`). For `{{placeholders}}` (banned list from `jargon.yaml`, min/max words): render placeholders BEFORE hashing so `promptVersion` reflects the effective prompt, or hash template + jargon file together. Add `loadJargon(promptsDir)` using the `readYaml` approach from `config.ts` lines 68-79 (parse with `yaml`, ConfigError naming the file only) and a Zod `JargonConfigSchema` from core. Same jargon object is passed to `lintScript` (D-06 single source).

### `apps/pipeline/src/adapters/llm/fake.ts` (modify)

**Analog:** itself (lines 13-63): deterministic outputs, `meta` constant (line 7), config-driven failure switch (`cfg.failFactCheck`, lines 52-59). Replace the 3-beat script with a fixed lint-passing ~220-word beat script (copy of `sky-blue-example.json` without `onScreenText`; Pitfall 2), `classifyTopic` -> `{ verdict: 'ok' }`, `sameQuestion` -> `{ same: false }` (RESEARCH Pattern 4 step 5). On a length revision with `previous`, return a shortened/extended deterministic variant so `duration.test.ts` can converge.

### `apps/pipeline/src/adapters/topics/seed-file.ts` (modify)

**Analog:** itself lines 26-45. Keep the CLI override branch (lines 29-33) and the CR-02 by-question lookup (lines 36-41); replace `seeds.find(...)` (file order) with category rotation (D-11):
```ts
const seeds = await readSeeds(seedsFile);
const status = await repo.topics.getStatusMap();
// CR-02: a seed's question may already be stored under another id (an earlier --topic run).
const byQuestion = await repo.topics.getStatusByQuestion();
const seed = seeds.find((s) => {
  const st = status.get(s.id) ?? byQuestion.get(s.question);
  return st === undefined || st === 'new';
});
if (!seed) throw new TopicsExhaustedError(`all ${seeds.length} seeds are used or rejected`);
```
"Last category" comes from a new repo query (most recent `in_progress|used|rejected|duplicate` seed topic by `updatedAt`). Export an `unusedCount()` (status absent or `new`) for the D-14 low-water alert. Dedupe and safety are NOT done inside the source; they are topic-loop stages (so they are checkpointed and resumable).

---

### `apps/pipeline/src/audio/ffmpeg.ts` (utility, subprocess, new)

**Analog:** `apps/pipeline/test/helpers/ffprobe.ts` lines 1-49 (promote to src and extend):
```ts
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);

/** Probe a media file with ffprobe (must be on PATH) and return its key properties. */
export async function probe(path: string): Promise<ProbeResult> {
  const { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path]);
  const json = JSON.parse(stdout) as FfprobeJson;
  ...
  const duration = json.format?.duration ? Number(json.format.duration) : null;
  return { ..., durationSec: duration !== null && Number.isFinite(duration) ? duration : null };
}
```
Rules: `execFile` with argument arrays only (no shell; RESEARCH "Don't Hand-Roll" + threat table), write outputs to `<file>.tmp` then rename (same atomic idea as `checkpoint.ts` `writeJsonAtomic` lines 32-37), and surface errors with the last few stderr lines only. Functions: `probe`, `timeStretch(in, out, factor, engine)`, `measureLoudness(file)` (`ebur128`/`loudnorm print_format=json`), `mixMusic({ video, narration, track, startSec, gainDb, durationSec, out })` with the exact filter graph in RESEARCH Pattern 10. Have the test helper re-export from src afterwards to avoid two copies.

---

### `apps/pipeline/src/stages/safety.ts`, `lint.ts` (stage, new)

**Analog:** `apps/pipeline/src/stages/factcheck.ts` lines 1-15 — thin stage over a port, re-validate untrusted output, compute verdict in code:
```ts
import { FactCheckSchema, factCheckPasses, type FactCheck, type LlmResult, type Script, type Topic } from '@eli5/core';
import type { Deps } from '../container.js';

export interface FactCheckStageResult {
  result: LlmResult<FactCheck>;
  factCheck: FactCheck;
  /** D-09: computed in code from the claim labels, never taken from the verifier. */
  passed: boolean;
}

export async function factCheckScript(deps: Deps, topic: Topic, script: Script): Promise<FactCheckStageResult> {
  const res = await deps.llm.factCheck({ question: topic.question, script });
  const factCheck = FactCheckSchema.parse(res.output);
  return { result: { ...res, output: factCheck }, factCheck, passed: factCheckPasses(factCheck) };
}
```
`safety.ts`: prefilter (core) first, then `deps.llm.classifyTopic`; read/write the cached verdict on the topic row via repo; `LlmOutputError` => fail closed for this run but leave topic `new` (RESEARCH Pattern 5.2). `lint.ts`: pure call to `lintScript` with config-derived word targets; no LLM.

### `apps/pipeline/src/stages/variation.ts` (stage, new)

**Analog:** `apps/pipeline/src/stages/script.ts` (Deps-first signature) + `db/repo.ts` query style (`orderBy(desc(...))`, line 101). Signature `pickVariation(deps, { jobId, topicId }): Promise<Variation>`; read last 5 from `repo.variations.recent(5)`, write via `repo.variations.record(...)` when the `variation.tN` stage completes. Seeded PRNG from `createHash('sha256').update(jobId + topicId)` (same `node:crypto` usage as `seed-file.ts` line 31).

### `apps/pipeline/src/stages/speed.ts` (stage, new)

**Analog:** `apps/pipeline/src/stages/tts.ts` lines 1-10 + `stages/props.ts` lines 10-25 (works on files in `jobDir`, returns a schema-validated artifact):
```ts
export async function synthesizeNarration(deps: Deps, script: Script, jobDir: string): Promise<TtsResult> {
  const res = await deps.tts.synthesize({ text: scriptToNarration(script), outDir: jobDir });
  const captions = z.array(CaptionSchema).min(1).parse(res.captions);
  return { ...res, captions };
}
```
Output artifact: `{ audioFile: 'narration.wav', captions (scaled by 1/f), factor, engine, durationMs }`. `factor: 1.0` skips ffmpeg but still converts to WAV (one code path for the mix).

### `apps/pipeline/src/stages/duration.ts` (stage/policy, new)

**Analog:** the revision loop in `orchestrator/topic-loop.ts` lines 86-129 (bounded `for (let rev = 0; rev <= maxRevisions; rev++)`, stage key suffixes, `reason` accumulated then `markRejected`). Keep the policy pure (`checkDuration(durationMs, cfg) => 'ok' | { nudge: f' } | { revise: 'tighten'|'extend', words: N }`) so it is unit-testable; the orchestrator executes it.

### `apps/pipeline/src/stages/mix.ts` (stage, new)

**Analog:** `apps/pipeline/src/stages/render.ts` lines 28-81 (input/result interfaces, timing with `performance.now()`, `logger.info({ stage, ... })`):
```ts
export interface RenderVideoInput { jobDir: string; props: RenderProps; logger: Logger; }
export interface RenderVideoResult { videoPath: string; bundleMs: number; renderMs: number; }
...
const t1 = performance.now();
...
const renderMs = Math.round(performance.now() - t1);
logger.info({ stage: 'render', renderMs, ... }, 'rendered video');
```
Result: `{ videoPath: 'video.mp4', videoSha256, trackId, gainDb, measuredLufs, mixMs }`. No track -> warn + copy voice master (RESEARCH: music must not block core value). Requires `render.ts` line 50 to output `video.voice.mp4` instead of `video.mp4`.

### `apps/pipeline/src/stages/metadata.ts` (modify)

**Analog:** itself (see limits.ts above). Keep it a pure function called from `run.ts` line 159; it now takes `(script, topic, musicTrack, config)` and delegates to core builders. Title = `topic.question` (D-17), no emoji.

### `apps/pipeline/src/stages/props.ts` (modify)

**Analog:** itself lines 10-25. Change `hook: script.hook` (line 15) to the first beat's narration (or the question), `audioFile` to the sped `narration.wav`, captions to the aligned+scaled captions, and `durationMs: last.endMs + deps.config.render.tailMs` (line 18) stays the duration source used by the D-08 gate.

---

### `apps/pipeline/src/orchestrator/checkpoint.ts` (modify — WR-04)

**Analog:** itself lines 21-24 and 54-78:
```ts
export interface RunStageOptions<T> {
  /** Extra check on a cached value (e.g. a referenced media file still exists). False re-runs the stage. */
  isValid?: (value: T) => Promise<boolean>;
}
...
if (row?.status === 'done' && row.sha256) {
  const cached = await loadCached(file, row.sha256, schema);
  if (cached !== null && (!opts.isValid || (await opts.isValid(cached)))) {
    ctx.logger.info({ stage, checkpoint: 'hit' }, 'stage already done, reusing artifact');
    return cached;
  }
  ctx.logger.warn({ stage, checkpoint: 'stale' }, 'stage artifact missing or changed, re-running');
}
await ctx.repo.stages.markRunning(ctx.jobId, stage);
const { value, meta } = await fn();
const out = schema.parse(value);
await writeJsonAtomic(file, out);
await ctx.repo.stages.markDone(ctx.jobId, stage, { artifactPath: file, sha256: await sha256File(file), ...meta });
```
Add `inputSha?: string` to `RunStageOptions`, compare against `row.inputSha` in the hit condition, pass it to `markDone`. Add a `sha256Json(value)` helper next to `sha256File` (line 27-29) for hashing upstream values (script JSON, narration text + voice + model, factor). Extend `StageMeta`/`StageDone` in `db/repo.ts` lines 20-29 with `inputSha` and optional `costUsd` / `extra` JSON (D-04 cost, measured LUFS).

### `apps/pipeline/src/orchestrator/topic-loop.ts` (modify)

**Analog:** itself. Preserve these patterns verbatim:
- stage-per-step with `runStage(ctx, \`script.${key}\`, ScriptSchema, async () => { ...; return { value: res.output, meta: res }; })` (lines 93-96)
- `crash(\`...\`)` after each stage (lines 84, 104, 117) for the resume tests
- LlmOutputError handling: writer => reject topic (lines 97-101); verifier => failed check stored as a value (lines 107-116)
- rejection bookkeeping `repo.topics.markRejected(topic.id, reason.slice(0, MAX_REASON))` + `rejected.push` (lines 131-133)
- exhausted handling via `TopicsExhaustedError` (lines 72-79)
New order and keys: RESEARCH Pattern 2 (`topic.tN`, `safety.tN`, `variation.tN`, `script.tN`, `lint.tN`, `script.tN.lint1`, `factcheck.tN`, `script.tN.rev1`, `tts.tN.v1`, `speed.tN.v1`, `script.tN.len1`, ...). TTS/speed/duration move INTO the loop (they currently live in `run.ts` lines 120-131). Safety/dedupe rejections do not consume `maxTopicsPerRun`; bound with `maxCandidatesPerRun`. `TopicLoopResult` (lines 25-27) gains `tts`/`speed` artifacts and a third status `'tts_failed'` (D-03 skip + alert).

### `apps/pipeline/src/orchestrator/run.ts` (modify)

**Analog:** itself. Reuse the stage + `isValid` file-exists pattern (lines 120-129, 142-153) for `mix`, the `notifier.alert` + `setStatus` + early `return` pattern for skip-slot outcomes (lines 105-116):
```ts
if (loop.status === 'exhausted') {
  const n = loop.rejected.length;
  await repo.jobs.setStatus(jobId, 'exhausted', `all ${n} topics failed fact-check`);
  log.warn({ stage: 'factcheck', rejected: loop.rejected }, 'all topics failed fact-check');
  await notifier.alert({ level: 'error', stage: 'factcheck', jobId, message: `All ${n} topics failed fact-check; slot skipped` });
  return { outcome: 'exhausted', jobId, videoPath: null, timings: null, uploads: [] };
}
```
Add: TTS failure (stage `tts`, outcome `failed`), low-topic warn (`level: 'warn', stage: 'topic'`), duplicates list (`level: 'warn'`). `TtsArtifactSchema` (lines 53-58) moves/extends for the new artifacts. Upload uses the mixed `video.mp4` from the mix stage; `video.voice.mp4` kept as master.

---

### `apps/pipeline/src/db/schema.ts` + migration (modify)

**Analog:** itself. Enum-as-const pattern (lines 5-6) — add `'duplicate'` to `TOPIC_STATUSES`; composite PK table pattern (lines 46-61):
```ts
export const jobStages = sqliteTable('job_stages', {
  jobId: text().notNull(),
  stage: text().notNull(),
  status: text({ enum: ['running', 'done'] }).notNull(),
  ...
}, (t) => [primaryKey({ columns: [t.jobId, t.stage] })]);
```
New: `jobStages.inputSha text()`, `jobStages.meta text()` (JSON for cost/LUFS), `topics.safety text()`, `topics.safetyReason text()`, `topics.duplicateOf text()`, table `job_variations(jobId PK, topicId, structure, hookStyle, analogyWorld, musicTrackId, createdAt)`, table `topic_pairs(a, b, verdict, reason, updatedAt, PK(a,b))`. Generate `apps/pipeline/drizzle/0001_*.sql` with `pnpm db:generate` (see `drizzle.config.ts`; never hand-write tables — `db/client.ts` line 26 comment). All new columns nullable so Phase 1 rows stay valid.

### `apps/pipeline/src/db/repo.ts` (modify)

**Analog:** itself. Namespaced object per table (`topics`, `jobs`, `stages`, ...) inside `createRepo` (lines 34-199), upsert via `onConflictDoUpdate` (lines 61-64, 150-153), `now()` ISO timestamps (line 18), `.get() ?? null` reads (line 47). Add `variations: { record, recent(n), lastMusicTrackId }`, `pairs: { get(a,b), set }`, `topics.setSafety`, `topics.markDuplicate(id, otherId)`, `topics.lastRotationCategory()`, `topics.comparisonSet()` (status in used/in_progress/rejected). Extend `markRunning`/`markDone` `set` objects (lines 125-134, 141-149) with `inputSha`/`meta`.

### `apps/pipeline/src/cli.ts` (modify)

**Analog:** itself — `USAGE` string (lines 15-26), positional dispatch booleans (lines 36-43), and the short non-run command branch (lines 63-69):
```ts
if (isMigrate) {
  // openDb always applies pending migrations.
  const { close } = await openDb(config.db);
  close();
  process.stdout.write(JSON.stringify({ migrated: true }) + '\n');
  return 0;
}
```
Add `seeds check` (prints grey/duplicate pairs + prefilter hits, no LLM unless a flag), `music scan` (ffprobe + loudness -> rewrite manifest atomically), `voice-sample --factors 1.00,1.05,1.07 --engines atempo,rubberband --input <mp3>` (no paid call). New `parseArgs` options must be declared in the `options` map (line 34, `strict: true`). Errors go through the existing top-level handler (lines 108-113, message + class only).

### `config/prompts/*.md`, `config/prompts/jargon.yaml`, `config/variation.yaml`, `config/default.yaml`, `music/manifest.json`

- `script.md` / `factcheck.md`: content from `.planning/research/video-quality/script-audit.md` §2 / §4.5; loaded by `prompts.ts` (any byte change bumps `promptVersion`, which `anthropic.test.ts` lines 46-47 compute with `sha12`).
- `default.yaml`: follow the existing comment-per-key style (lines 20-30, 52-57) citing the decision id (D-xx). `tts.provider` stays `fake` in default.yaml (FND-01: fresh clone runs all-fake); real `fal` goes in `config/real.example.yaml` / `local.yaml`.
- `music/manifest.json`: committed like `seeds/seeds.json`; empty array `[]` until the owner checkpoint, so the library adapter must handle "no tracks" (warn, voice-only).
- `.env.example`: add under "Secrets" with a one-line comment, value empty (test `commits names only`).

---

## Shared Patterns

### Port + factory + fake (FND-02)
**Source:** `apps/pipeline/src/adapters/deps.ts` lines 5-15, `adapters/*/index.ts` switch with `never` default.
**Apply to:** fal TTS, music library/fake, any new LLM methods.
```ts
/** FND-02 factory contract: every adapter factory is createX(cfg, deps: AdapterDeps).
 * Adapters read secrets only from deps.env and paths only from deps.config.paths (already absolute). */
```

### Secrets never in messages or logs (T-01-09 / T-01-15 / T-01-22)
**Source:** `adapters/llm/index.ts` line 13-15; `publish/youtube.ts` lines 81-95; `db/client.ts` line 38; `cli.ts` lines 108-113; `config.ts` lines 152-159.
**Apply to:** fal adapter (`FAL_KEY`, `Authorization: Key ...`, fal media URLs), ffmpeg wrapper (no full command lines with paths from untrusted sources in alerts), config errors.

### Checkpointed stages with resume (FND-03, WR-04)
**Source:** `orchestrator/checkpoint.ts` `runStage` lines 54-78; usage `run.ts` lines 120-153.
**Apply to:** every new stage (safety, variation, lint, tts.vK, speed.vK, mix). Media-producing stages pass `isValid` checking the file exists (and sha for videos, `run.ts` line 151). All consuming stages pass `inputSha`.

### Verdicts computed in code; LLM output is untrusted
**Source:** `schemas/factcheck.ts` lines 20-34; `stages/factcheck.ts` line 13 (`Schema.parse(res.output)`); `anthropic.ts` lines 73-78.
**Apply to:** lint, safety classifier, dedupe tie-break, word counts (WR-06), duration gate.

### Bounded retries with p-retry
**Source:** `adapters/tts/edge.ts` lines 57-60 (`retries`, `minTimeout` injectable for tests).
**Apply to:** fal submit/poll/result/download (3 retries, exp from 2 s, honour `Retry-After`, `AbortError` for 401/403/422).

### Alerts via the notifier port
**Source:** `ports/notifier.ts` lines 1-10; `adapters/notify/console.ts`; usage `run.ts` lines 109-114, `stages/upload.ts` line 79.
**Apply to:** TTS exhausted (error), low topics < 20 (warn, once per run), duplicates found (warn, list ids), no music track (warn), length_out_of_range rejections (included in exhausted message).

### Atomic file writes
**Source:** `checkpoint.ts` `writeJsonAtomic` lines 31-37; `edge.ts` line 39 `rename`.
**Apply to:** fal audio download, speed WAV, mixed MP4, `music scan` manifest rewrite.

### Hermetic tests
**Source:** `test/helpers/deps.ts` `makeTestDeps` (lines 31-49: tmp dir, isolated DB, explicit env so no `.env`/`local.yaml` leaks); `anthropic.test.ts` `mockFetch` (lines 26-35); `topic-loop.test.ts` render mock (lines 12-18) and `stubLlm` (lines 54-67); opt-in live tests `edge-live.test.ts` line 10 (`describe.skipIf(!process.env.EDGE_LIVE)`) -> `ELI5_LIVE_FAL`.
**Apply to:** all new tests. Note `stubLlm` must gain the new LlmClient methods or TypeScript will fail.

### Env var registry
**Source:** `.env.example` + `test/real-config.test.ts` lines 63-101 (scans `env.NAME` / `env['NAME']` in `apps/pipeline/src` and `ENV_OVERRIDES` keys in `config.ts` lines 17-29).
**Apply to:** `FAL_KEY`, and any new `ELI5_*` override (e.g. `ELI5_MUSIC_PROVIDER`, `ELI5_LIVE_FAL` is test-only and lives outside `src`, so not required).

---

## No Analog Found

| File | Role | Data Flow | Reason / Source to use instead |
|---|---|---|---|
| `packages/core/src/script/readability.ts` | utility | transform | No readability code in repo. Port `scratchpad/tools/readability.py` (referenced in RESEARCH; calibration t1 6.3, rev1 5.1, example 1.8) and script-audit §4.2 thresholds. |
| `apps/pipeline/src/audio/ffmpeg.ts` mix/time-stretch functions | utility | subprocess | Only `ffprobe` exists (test helper). Use RESEARCH Pattern 8 (atempo/rubberband args) and Pattern 10 (exact filter graph, Pitfalls 6-8). |
| Variation PRNG / picker algorithm | utility | transform | No seeded PRNG in repo. Use RESEARCH Pattern 3 (sha256(jobId+topicId) seed, exclusion rules, `wrong_answer` only with `B-myth-first`). |
| `config/prompts/topic-safety.md`, `topic-dedupe.md` | prompt | n/a | Only script/factcheck prompts exist; content from RESEARCH Patterns 4.3 and 5.2 (explicit D-13 wording). |
| `voice-sample` CLI command | controller | file-I/O | No media-utility CLI yet; compose from `audio/ffmpeg.ts` + `cli.ts` command-branch pattern. Rubberband only in Docker (`eli5:dev`). |

## Metadata

**Analog search scope:** `packages/core/src/**`, `packages/core/test/**`, `apps/pipeline/src/**`, `apps/pipeline/test/**`, `apps/pipeline/drizzle/**`, `apps/video/src/**`, `config/**`, `.env.example` (names only), prototype worktree `.claude/worktrees/agent-ae3732b01cbe8780a/apps/video/src/proto3d/Overlay.tsx`.
**Files scanned:** ~70 (all pipeline/core source files read; tests read selectively).
**Pattern extraction date:** 2026-12-02
