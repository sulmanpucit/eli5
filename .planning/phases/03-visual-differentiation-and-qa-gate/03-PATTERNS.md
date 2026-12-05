# Phase 3: Visual Differentiation and QA Gate - Pattern Map

**Mapped:** 2026-12-05
**Files analyzed:** 52 new or modified files (grouped below)
**Analogs found:** 47 / 52. The remaining 5 have only partial analogs or none (see "No Analog Found").

Spike code is cited as `3c32f5a:<path>`. Read it with `git show 3c32f5a:<path>` and never check that branch out. The proto3d timeline helpers are cited as `ae3732b:<path>`, which is branch `worktree-agent-ae3732b01cbe8780a`.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `packages/core/src/schemas/script.ts` (M: DiagramSchema, CutawaySchema, CastMember.emoji) | model | transform | itself (`VisualSchema`, `CastMemberSchema` L43-68) | exact |
| `packages/core/src/script/lint.ts` (M: 7 new codes) | utility (pure) | transform | itself, per-beat checks L146-162 | exact |
| `packages/core/src/script/numbers.ts` (N) | utility (pure) | transform | `lint.ts` `phraseRe`/`escapeRe` L81-89 | role-match |
| `packages/core/src/schemas/render-props.ts` (M: RenderProps v2) | model | transform | itself L1-32 | exact |
| `packages/core/src/schemas/style.ts` (N: StyleSeed, StyleCatalog + contrast superRefine) | model/config | transform | `packages/core/src/schemas/variation.ts` | exact |
| `packages/core/src/style/pick.ts` (N) | utility (pure) | transform | `packages/core/src/script/variation-pick.ts` | exact |
| `packages/core/src/style/contrast.ts` (N) | utility (pure) | transform | none (W3C formula) | no analog |
| `packages/core/src/timeline/beats.ts` (N) | utility (pure) | transform | `packages/core/src/captions/align.ts` (`normWord`, 1:1 loop) | role-match |
| `packages/core/src/qa/coverage.ts` (N) | utility (pure) | transform | `3c32f5a:apps/video/spike03/check-captions.ts` + `captions/pages.ts` | exact (port) |
| `packages/core/src/qa/drift.ts` (N) | utility (pure) | transform | RESEARCH code example "Onset drift" | no repo analog |
| `packages/core/src/schemas/config/index.ts` (M: render.gl/concurrency/x264Preset, qa.*, stock.*, style file path) | config | transform | itself `RenderConfigSchema` L45-50 | exact |
| `packages/core/src/ports/stock-media.ts` (M) | port | request-response | itself + `ports/publisher.ts` | exact |
| `packages/core/src/ports/publisher.ts` (M: optional `setThumbnail`) | port | request-response | itself | exact |
| `packages/core/src/metadata/limits.ts` (M: `creditLines[]`) | utility (pure) | transform | itself `buildYouTubeMetadata` L56-78 | exact |
| `packages/core/src/index.ts` (M: exports) | barrel | n/a | itself | exact |
| `config/style.yaml` (N) | config | n/a | `config/variation.yaml` | exact |
| `config/default.yaml` (M) | config | n/a | itself | exact |
| `config/prompts/script.md`, `config/prompts/factcheck.md` (M) | config/prompt | n/a | themselves | exact |
| `apps/pipeline/src/adapters/llm/fake-script.ts` (M) | test fake | n/a | itself | exact |
| `apps/pipeline/src/adapters/llm/prompts.ts` (M: `loadStyleCatalog`) | config loader | file-I/O | `loadVariationCatalog` L63-83 | exact |
| `apps/pipeline/src/stages/style.ts` (N) | stage | CRUD | `apps/pipeline/src/stages/variation.ts` | exact |
| `apps/pipeline/src/stages/stock.ts` (N) | stage | request-response + file-I/O | `apps/pipeline/src/stages/mix.ts` (warn-and-fallback) | role-match |
| `apps/pipeline/src/adapters/stock/pexels.ts`, `pixabay.ts` (N) | adapter | request-response | `apps/pipeline/src/adapters/tts/fal.ts` | exact (HTTP, retry, redact, download guard) |
| `apps/pipeline/src/adapters/stock/fake.ts` (N) | adapter (fake) | file-I/O | `apps/pipeline/src/adapters/music/fake.ts` | exact |
| `apps/pipeline/src/adapters/stock/index.ts` (N) | factory | n/a | `apps/pipeline/src/adapters/tts/index.ts` | exact |
| `apps/pipeline/src/container.ts` (M: `stock` port) | composition root | n/a | itself L43-64 | exact |
| `apps/pipeline/src/stages/props.ts` (M: v2 props, emoji→SVG, clips) | stage | transform + file-I/O | itself | exact |
| `apps/pipeline/src/stages/render.ts` (M: gl, jpeg, concurrency, x264Preset, shared serveUrl) | stage | batch | itself | exact |
| `apps/pipeline/src/stages/cover.ts` (N) | stage | batch | `apps/pipeline/src/stages/render.ts` | exact |
| `apps/pipeline/src/stages/qa.ts` (N) | stage | batch/transform | `apps/pipeline/src/stages/mix.ts` | role-match |
| `apps/pipeline/src/audio/ffmpeg.ts` (M: detectVideo, speechOnsets, transcodeClip, grabFrame, contactSheet, probe r_frame_rate/pix_fmt) | utility | file-I/O | itself `measureLoudness` L141-164, `run` L47-54 | exact |
| `apps/pipeline/src/stages/metadata.ts` (M: footage credits) | stage | transform | itself | exact |
| `apps/pipeline/src/adapters/publish/youtube.ts` (M: `setThumbnail`) | adapter | request-response | itself (status read-back L169-186) | exact |
| `apps/pipeline/src/adapters/publish/fake.ts` (M) | adapter (fake) | n/a | itself | exact |
| `apps/pipeline/src/stages/upload.ts` (M: thumbnail after posted) | stage | request-response | itself | exact |
| `apps/pipeline/src/orchestrator/run.ts` (M: style, stock, cover, qa, retry/block) | orchestrator | pipeline | itself (props/render/mix L171-237, tts_failed L134-147) | exact |
| `apps/pipeline/src/db/schema.ts` (M: `job_variations.style`, `stock_clips`, `stock_search_cache`, `qa_failed`) | model | CRUD | itself `jobVariations` L86-96, `uploads` L98-114 | exact |
| `apps/pipeline/drizzle/0003_*.sql` + meta (N) | migration | n/a | `apps/pipeline/drizzle/0002_motionless_raider.sql` | exact |
| `apps/pipeline/src/db/repo.ts` (M: `variations.setStyle/recentStyles`, `stock.*`) | repository | CRUD | itself `variations` L235-274 | exact |
| `apps/pipeline/src/bench.ts` + `cli.ts` (M: `bench` cmd) | CLI | batch | `cli.ts` `isMusicScan`/`isVoiceSample` branches L63-98 | role-match |
| `apps/video/src/Root.tsx` (M: fps from props, Cover composition) | config/component | n/a | itself | exact |
| `apps/video/src/Eli5Short.tsx` (M: v2 Sequence per beat) | component | event-driven (frame) | itself + `3c32f5a:.../hybrid/SpikeHybrid.tsx` | exact |
| `apps/video/src/Cover.tsx` (N) | component | n/a | `apps/video/src/TitleCard.tsx` + SpikeHybrid mini-Pip | role-match |
| `apps/video/src/timeline.ts` (N) | utility | transform | `ae3732b:apps/video/src/proto3d/timeline.ts` L102-128 | exact (port) |
| `apps/video/src/three/{Toon,PipLite,Island,CameraRig,ContactShadow,props}.tsx` (N) | component (3D) | frame-driven | `3c32f5a:.../toon.tsx`, `lite/PipLite.tsx`, `lite/WorldLite.tsx` | exact (port) |
| `apps/video/src/paper/{paper,Icon}.tsx` (N) | component (2D) | frame-driven | `3c32f5a:.../hybrid/paper.tsx` | exact (port) |
| `apps/video/src/scenes/{Scene3D,LabeledDiagram,ProcessFlow,Comparison,ScaleZoom,Cutaway,PaperWipe,KeywordCard}.tsx` (N) | component | frame-driven | `3c32f5a:.../hybrid/Scenes2D.tsx` (motion feel only), `SpikeHybrid.tsx` | partial |
| `apps/video/src/captions/CaptionPage.tsx` (M: 4 styles x 2 positions, stroke) | component | frame-driven | itself + `3c32f5a:.../spike03/Captions.tsx` | exact |
| `apps/video/package.json` (M: three, r3f, @remotion/three) | config | n/a | itself | exact |
| `apps/video/fixtures/bench/*` (N) | fixture | n/a | Phase 2 job `j_20261203095426_0ee289` artifacts | data source |
| `.github/workflows/render-benchmark.yml` (N) | CI config | batch | none in repo (RESEARCH yaml) + `3c32f5a:apps/video/spike03/bench-docker.sh` | partial |
| `scripts/docker-smoke.sh` (M) | script | batch | itself | exact |
| `.env.example`, `docs/SETUP.md`, `.planning/REQUIREMENTS.md`, `.planning/ROADMAP.md` (M) | docs | n/a | themselves | exact |
| Tests: `packages/core/test/{style,contrast,beats,coverage,drift,numbers,lint}.test.ts`, `apps/pipeline/test/{stock,qa,cover,style}.test.ts` (N/M) | test | n/a | `packages/core/test/variation.test.ts`, `apps/pipeline/test/mix.test.ts` | exact |

---

## Pattern Assignments

### `packages/core/src/schemas/script.ts` (model, modified)

**Analog:** itself. Add to the existing objects; do not create a parallel schema.

**Existing shape to extend** (L43-68):
```typescript
const CastId = z.string().regex(/^[a-z][a-zA-Z0-9]{1,23}$/);

export const CastMemberSchema = z.object({
  id: CastId.describe('camelCase id reused by beats, e.g. "blueWave"'),
  label: z.string().describe('Short name, 1-3 words'),
  look: z.string().describe('One line: how it should be drawn, flat explainer style'),
});                        // += emoji: z.string().describe('ONE emoji that best pictures it, e.g. "🧂"')

export const VisualSchema = z.object({
  scene: SceneTypeSchema..., cast: z.array(CastId)..., motion: MotionSchema..., 
  labels: z.array(z.string()).describe('D-09: up to 4 short on-diagram labels...'),
  emphasis: z.string()...,
});                        // += diagram: DiagramSchema.nullable()

export const BeatSchema = z.object({ id, role, narration, visual });   // += cutaway: CutawaySchema.nullable()
```
**Conventions:** every field has a `.describe()` (the LLM reads it). Use `.nullable()`, never `.optional()`. Put no `min`/`max` in the schema, because numeric rules belong in `lintScript` (header comment L3-7). Reuse `CastId` for `DiagramItem.cast` and `Diagram.subject`. `DIAGRAM_SCENES` (L23) is the single list for the "diagram required" rule.

**Word counting for beat timing:** do not use `countWords` (L95-97) for beat ranges. Use `normWord` from `captions/align.ts` (RESEARCH Pitfall 3).

---

### `packages/core/src/script/lint.ts` (pure utility, modified) and `script/numbers.ts` (new)

**Analog:** the per-beat loop in `lint.ts` L146-162.

**Code list pattern** (L11-34): append the new codes to the `LINT_CODES` `as const` array: `'diagram_missing', 'diagram_shape', 'diagram_value', 'cutaway_count', 'cutaway_hook', 'cutaway_query', 'cast_emoji'`. Add any limits to `LINT_LIMITS` (L61-77), for example `maxCutaways: 2` and `cutawayQueryWords: [2, 4]`.

**Per-beat check pattern** (L146-162):
```typescript
const castIds = new Set(script.cast.map((c) => c.id));
for (const b of beats) {
  for (const id of b.visual.cast) {
    if (!castIds.has(id)) err('cast_missing', b.id, `visual cast id "${id}" is not defined in the top-level cast`);
  }
  ...
  for (const label of b.visual.labels) {
    if (countWords(label) > L.maxLabelWords || countWords(label) === 0) {
      err('labels', b.id, `label "${label}" must be 1 to ${L.maxLabelWords} words`);
    }
  }
}
```
**Error helper** (L106-111): use `err(code, beatId, message, say?)` for errors and `warn(...)` for warnings. Messages are written as instructions to the writer ("use at most ..."), because `lintFeedback` (L285) sends them back to the writer.

**`numbers.ts`:** use whole-word matching. Copy the `escapeRe`/`phraseRe` idea (L81-89):
```typescript
function phraseRe(phrase: string, suffix = ''): RegExp {
  const body = phrase.trim().split(/\s+/).map(escapeRe).join('\\s+');
  return new RegExp(`(?<![A-Za-z0-9])${body}${suffix}(?![A-Za-z0-9])`, 'i');
}
```
Export these two helpers from `lint.ts` or move them to a shared module; do not duplicate them. `numbers.ts` stays pure, with no node imports.

---

### `packages/core/src/schemas/style.ts` (model, new)

**Analog:** `packages/core/src/schemas/variation.ts` (whole file, 21 lines)
```typescript
import { z } from 'zod';
import { BeatRoleSchema } from './script.js';

/** CONT-06 / D-07: the per-video pick, chosen in code and recorded on the job. */
export const VariationSchema = z.object({
  structure: z.string().min(1), hookStyle: z.string().min(1), analogyWorld: z.string().min(1),
});
export type Variation = z.infer<typeof VariationSchema>;

/** config/variation.yaml: ... */
export const VariationCatalogSchema = z
  .object({ structures: z.record(...), hookStyles: z.array(z.string().min(1)).min(1), ... })
  .refine((c) => Object.keys(c.structures).length > 0, { message: 'at least one structure is required' });
export type VariationCatalog = z.infer<typeof VariationCatalogSchema>;
```
**Apply:** `StyleSeedSchema` mirrors `VariationSchema`: one flat object of ids and enums, recorded on the job. `StyleCatalogSchema` mirrors `VariationCatalogSchema`, but uses `.superRefine` (instead of `.refine`) so it can emit one issue per failing palette x caption-style pair (D-16). The `ctx.addIssue` path should name the palette, for example `['palettes', i, 'captionText']`. `loadValidatedYaml` (prompts.ts L63-73) reports issue **paths** only, so the path is what the owner sees in the `ConfigError`.

---

### `packages/core/src/style/pick.ts` (pure utility, new)

**Analog:** `packages/core/src/script/variation-pick.ts` (66 lines).

**Export the PRNG; do not copy it.** In `variation-pick.ts`, `hashSeed` (L7-18) and `mulberry32` (L21-28) are module-private today. Change both to `export function` and import them from `../script/variation-pick.js`.

**Filter and relax pattern** (L45-66):
```typescript
const recent = new Set(history.slice(0, VARIATION_HISTORY).map(key));
const prev = history[0];
const notRecent = (v: Variation): boolean => !recent.has(key(v));
const notLikePrev = (v: Variation): boolean => !prev || v.structure !== prev.structure || v.hookStyle !== prev.hookStyle;

let candidates = all.filter((v) => notRecent(v) && notLikePrev(v));
if (candidates.length === 0) candidates = all.filter(notRecent);
if (candidates.length === 0) candidates = all;

const rand = mulberry32(hashSeed(seed));
return { ...candidates[Math.floor(rand() * candidates.length)]! };
```
**Apply:** the hard filter is that palette, setting and captionStyle each differ from `history[0]` (D-13). The soft filter is that the triple key is not in the last 5. Relax in the same order. Add topic scoring (tag overlap) before the PRNG pick. Keep the "newest first" history convention, and use one `rand` stream for all sub-picks (pipSide, layout, prop, camera) so a seed gives one reproducible result.

---

### `packages/core/src/timeline/beats.ts`, `qa/coverage.ts`, `qa/drift.ts` (pure utilities, new)

**Analog for word filtering:** `packages/core/src/captions/align.ts` L5 `normWord` and L19:
```typescript
const words = narration.split(/\s+/).filter((w) => normWord(w) !== '');
```
`beatRanges` must use this exact filter per beat and assert `idx === captions.length` at the end, throwing on a mismatch (RESEARCH Pattern 1 sketch).

**Analog for coverage:** port `3c32f5a:apps/video/spike03/check-captions.ts` L29-42, but page with the real `toCaptionPages(captions, { mode: 'sentence' })` (as `apps/video/src/captions/CaptionPage.tsx` L34 does) instead of re-implementing pagination. Copy the visibility rule exactly from `CaptionPage.tsx` `activePage` (L9-19), including `LAST_PAGE_HOLD_MS`, and the `hiddenUntilMs` from `captionsHiddenUntilMs` (pages.ts L140):
```typescript
pages.forEach((p, i) => {
  const on = p[0]!.fromMs - 60;
  const off = pages[i + 1] ? pages[i + 1]![0]!.fromMs - 60 : p[p.length - 1]!.toMs + 1500;
  for (const w of p) { const mid = w.fromMs; if (mid >= on && mid < off) shown++; else bad++; }
});
```
**Important:** the visible-window constants must come from one shared place that both `CaptionPage.tsx` and `coverage.ts` import. Export `LAST_PAGE_HOLD_MS` and an `activePage` helper from core, so the QA check cannot drift from the renderer.

**Drift:** no repo analog; use the RESEARCH "Onset drift (pure, core)" code verbatim. Keep it Node-free.

---

### `packages/core/src/schemas/render-props.ts` (model, modified)

**Analog:** itself (L1-32). Keep `StaticFileNameSchema` (L17-22) and apply it to **every** file name in props: `audioFile`, each `clips[beatId].file`, and the cover output. Its error messages say "audioFile"; generalize the text to "file".
```typescript
export const StaticFileNameSchema = z.string().min(1)
  .refine((s) => !/^[a-z][a-z0-9+.-]*:/i.test(s), 'audioFile must not be a URL')
  .refine((s) => !s.startsWith('/') && ... , 'audioFile must be relative')
  .refine((s) => !s.split(/[\\/]/).includes('..'), 'audioFile must not contain ".."');
```
**WR-10:** add `fps` and `captionPaging` (the shape of `CaptionPagingConfigSchema`, config/index.ts L39-43, plus `mode`). `ThemeSchema` (L4-11) is replaced by `style: StyleSeed + resolved Palette`. Keep `fontFamily` fixed (D-13). Icon SVG bodies go in props as strings keyed by cast id. This is the only data that may use `dangerouslySetInnerHTML`.

---

### `packages/core/src/schemas/config/index.ts` (config, modified)

**Analog:** `RenderConfigSchema` (L45-50) and `MusicConfigSchema` (L32-35):
```typescript
export const RenderConfigSchema = z.object({
  fps: z.number().int().positive().default(30),
  tailMs: z.number().nonnegative().default(1200),
  theme: ThemeSchema.prefault({}),
  captions: CaptionPagingConfigSchema.prefault({}),
});
```
**Apply:** add `gl: z.enum(['auto','swangle','angle']).default('auto')`, `concurrency` (default 2), `x264Preset`, `imageFormat: 'jpeg'` and `jpegQuality` to `render`. Add a new `QaConfigSchema` (thresholds as config, per RESEARCH A5), a `StockConfigSchema` (`provider: z.enum(['pexels','fake'])` and so on, the same shape as `MusicConfigSchema`), and `paths.styleFile`. Wire every new section into `AppConfigSchema` (L91-104) with `.prefault({})`. Env overrides go in `apps/pipeline/src/config.ts` `ENV_OVERRIDES` (L17), for example `ELI5_RENDER_CONCURRENCY`, `ELI5_X264_PRESET` and `ELI5_STOCK_PROVIDER`, which the benchmark workflow uses.

---

### `config/style.yaml` (config, new)

**Analog:** `config/variation.yaml`: a header comment that states the rule and the D-ids, then pools as YAML lists and maps, with short inline `#` comments per entry:
```yaml
# CONT-06 / D-07: per-video variety chosen in code (packages/core pickVariation). The same
# structure + hook style + analogy world never repeats within the last 5 jobs, ...
hookStyles:
  - contrast          # "Why is the sky blue? Not green. Not pink. Blue."
analogyWorlds: [kitchen, sports, playground, ...]
```
Loaded by a new `loadStyleCatalog(file)` in `apps/pipeline/src/adapters/llm/prompts.ts`, a one-liner like L80-83:
```typescript
export function loadVariationCatalog(file: string): VariationCatalog {
  return loadValidatedYaml(file, VariationCatalogSchema);
}
```
(`loadValidatedYaml` L63-73 already throws `ConfigError` naming the file and the failing paths.)

---

### `apps/pipeline/src/stages/style.ts` (stage, new)

**Analog:** `apps/pipeline/src/stages/variation.ts` (whole file, 21 lines)
```typescript
export async function pickVariationStage(deps: Deps, ids: { jobId: string; topicId: string }): Promise<Variation> {
  const catalog = loadVariationCatalog(deps.config.paths.variationFile);
  const history = (await deps.repo.variations.recent(VARIATION_HISTORY + 1))
    .filter((r) => r.jobId !== ids.jobId)
    .slice(0, VARIATION_HISTORY)
    .map(({ structure, hookStyle, analogyWorld }) => ({ structure, hookStyle, analogyWorld }));
  const seed = createHash('sha256').update(ids.jobId + ids.topicId).digest('hex');
  const pick = pickVariation(catalog, history, seed);
  await deps.repo.variations.record({ ...ids, ...pick });
  return pick;
}
```
**Apply:** exclude this job's own row so a resume gives the same pick. Seed with sha256 of the job and topic ids. Record through `repo.variations.setStyle(jobId, style)`, modelled on `setMusicTrack` (repo.ts L271-273). Wrap it in `runStage(ctx, 'style', StyleSeedSchema, ...)` in run.ts so it is checkpointed. The cutaway nudge `cutawayTarget = hash(jobId) % 3` belongs in this variation stage (`pickVariationStage`) and the prompt vars, not in the style stage.

---

### `apps/pipeline/src/adapters/stock/{pexels,pixabay}.ts` (adapter, new)

**Analog:** `apps/pipeline/src/adapters/tts/fal.ts`

**Deps injection** (L36-45, L80-86): `fetch`, `sleep` and `retryMinTimeoutMs` are injectable for tests, and the logger is a child logger:
```typescript
const doFetch = deps.fetch ?? fetch;
const sleep = deps.sleep ?? defaultSleep;
const log = deps.logger.child({ adapter: 'tts.fal' });
```
**Redaction** (L68-76): copy the shape as `redactPixabay(message, apiKey)`. Strip `key=<value>` from URLs as well as the raw key, and cap the length. Pexels sends its key in the `Authorization` header, as fal does with `Key ...`.
```typescript
export function redactFal(message: string, apiKey?: string): string {
  let out = message;
  if (apiKey) out = out.split(apiKey).join('[REDACTED]');
  return out.replace(/Key\s+\S+/g, 'Key [REDACTED]').replace(/https?:\/\/[^\s"'<>]*fal\.media[^\s"'<>]*/gi, '[media-url]').slice(0, MAX_MESSAGE);
}
```
**HTTP error classification and Retry-After** (L89-111): 401/403 → `AbortError`; 429/5xx → sleep `retry-after` (capped), then retry.
**p-retry wrapper** (L118-135): `pRetry(fn, { retries, minTimeout, factor: 2 })`. Network errors are retried. `AbortError` passes through.
**Download guard** (L194-244): copy this almost verbatim for clip downloads. Change the host check to an allowlist (`cdn.pixabay.com`, `videos.pexels.com`, `player.vimeo.com`, `*.vimeocdn.com`) and **also check `res.url` after redirects**. Keep `AbortSignal.timeout`, the content-length cap, the streamed byte cap, `.tmp` then `rename`, and `rm(tmp)` on failure:
```typescript
if (u.protocol !== 'https:' || !u.hostname.endsWith('.fal.media')) { throw err(`... rejected ...`, 'download'); }
const res = await doFetch(url, { method: 'GET', signal: AbortSignal.timeout(cfg.downloadTimeoutMs) });
const declared = Number(res.headers.get('content-length'));
if (Number.isFinite(declared) && declared > cfg.maxDownloadBytes) throw new AbortError(...);
... reader loop with bytes > cap → reader.cancel() + AbortError ...
await rename(tmp, final);
```
**Response validation:** use a Zod schema for the API JSON, as `fal.ts` L55-66 does (`z.object({ audio: z.object({ url: z.string().url(), ... }) })`).

The download guard and ranking could live in the stage rather than in each adapter. Recommendation: adapters only `search()`; `stages/stock.ts` owns rank, download, probe and transcode, so the guard exists once.

---

### `apps/pipeline/src/adapters/stock/fake.ts` and `index.ts` (fake and factory, new)

**Fake analog:** `apps/pipeline/src/adapters/music/fake.ts`. It is deterministic, writes a generated file into `<runsDir>/<seed>/`, and returns a fully populated record. For stock, generate the clip with ffmpeg `testsrc2` (no license question, matching the bench fixture), or return canned search results pointing at a local file.

**Factory analog:** `apps/pipeline/src/adapters/tts/index.ts` (L8-25). The env key is checked by name only:
```typescript
case 'fal': {
  // T-02-12: the key comes from env only; the error names the variable, never a value.
  const apiKey = deps.env.FAL_KEY;
  if (!apiKey) throw new ConfigError('FAL_KEY is required when tts.provider=fal');
  return createFalTtsProvider(cfg, { apiKey, logger: deps.logger });
}
default: { const unreachable: never = cfg; throw new ConfigError(`unknown tts.provider: ...`); }
```
Apply this with `PEXELS_API_KEY` and `PIXABAY_API_KEY`. Return a `{ primary, secondary }` pair or an ordered list (Pexels, then Pixabay).

**Container wiring:** `apps/pipeline/src/container.ts` L16-31 adds `stock: StockMediaSource[]` (or a chain) to `Deps`, and L48-58 adds `stock: createStockSources(config.stock, deps)`.

**Port:** `packages/core/src/ports/stock-media.ts` already exists (Phase 1 placeholder, L1-20). Extend `StockClip` with the attribution fields `pageUrl`, `author`, `authorUrl`, `license` and a renditions list `{ url, width, height, fps, fileType, sizeBytes }`. Keep it free of Node types (core is portable).

---

### `apps/pipeline/src/stages/stock.ts` (stage, new)

**Analog:** `apps/pipeline/src/stages/mix.ts`, using the CR-01 "warn, fall back, never block" pattern (L91-108):
```typescript
} catch (e) {
  // CR-01: a broken track (unreadable, corrupt) must not fail the job; retry once voice-only.
  const message = `music bed ${track.id} failed (${(e as Error).message.slice(0, 300)}); published voice-only`;
  logger.warn({ stage: 'mix', trackId: track.id, error: (e as Error).message }, 'music mix failed; retrying voice-only');
  await deps.notifier.alert({ level: 'warn', stage: 'mix', jobId, message });
  track = null;
```
**Apply (D-10):** for each cutaway beat, catch per beat, alert at `warn` with `stage: 'stock'`, and drop that cutaway from the artifact. The job continues. Artifact schema: copy the `MixArtifactSchema` style (L12-25), one Zod object with `clips: [{ beatId, file, provider, ... }]` and `skipped: [{ beatId, reason }]`. Transcode with a new `transcodeClip()` in `audio/ffmpeg.ts`. In run.ts, the `inputSha` = `sha256Json({ cutaways: script.beats.map(b => b.cutaway), stockCfg })`, and `isValid` checks that every clip file exists, as the props `isValid` does (run.ts L179).

---

### `apps/pipeline/src/stages/props.ts` (stage, modified)

**Analog:** itself (L12-30). Keep the flow: validate with `RenderPropsSchema.parse`, `mkdir(publicDir)`, `copyFile` into `<jobDir>/public/`.
```typescript
const props = RenderPropsSchema.parse({ hook: ..., audioFile, captions: speed.captions,
  durationMs: last.endMs + deps.config.render.tailMs, theme: deps.config.render.theme });
const publicDir = path.join(jobDir, 'public');
await mkdir(publicDir, { recursive: true });
await copyFile(path.join(jobDir, speed.audioFile), path.join(publicDir, audioFile));
```
**Apply:** the new inputs are `style` (StyleSeed + palette), the `stock` artifact (clip files already in `public/clips/`), and beat ranges from `beatRanges()`. Emoji → SVG is resolved here, through `@iconify-json/fluent-emoji-flat` `chars.json` then `icons.json`. Never import it in `apps/video`. Fill `fps` and `captionPaging` from `deps.config.render` (WR-10). In run.ts, extend the props `inputSha` (L178) to `sha256Json({ speed, style, stock })`.

---

### `apps/pipeline/src/stages/render.ts` (stage, modified) and `stages/cover.ts` (new)

**Analog:** `render.ts` L47-84.

**Render config change** (L67-76): today it is
```typescript
await renderMedia({ composition, serveUrl, codec: 'h264', outputLocation, inputProps,
  licenseKey: 'free-license', chromiumOptions: { enableMultiProcessOnLinux: true } });
```
Add `imageFormat: 'jpeg'`, `jpegQuality`, `concurrency`, `x264Preset`, and `chromiumOptions.gl` resolved from `render.gl` (`auto` → `process.platform === 'darwin' ? 'angle' : 'swangle'`). Pass the same `gl` to `selectComposition`.

**Shared bundle for cover:** split `bundle()` (L61-64, with `withTsExtensionAlias` L19-28 and the `public` copy L55-57) into an exported `bundleComposition(jobDir, logger) → { serveUrl, bundleMs }`, so `cover.ts` calls `renderStill({ serveUrl, composition: await selectComposition({ id: 'Cover', ... }), output: <jobDir>/cover.jpg, imageFormat: 'jpeg', jpegQuality: 90, chromiumOptions: { gl } })` without a second bundle. The cover artifact follows `RenderArtifactSchema` (run.ts L53-58): `{ coverPath, coverSha256, bytes }`, with `isValid` = file exists and the sha matches (run.ts L195-196 pattern). Assert `bytes <= 2 MiB`.

---

### `apps/pipeline/src/audio/ffmpeg.ts` (utility, modified)

**Analog:** itself.

**Runner** (L47-54): every new helper uses `run(bin, args[])`. It uses execFile arrays only (T-02-15) and its errors are tail-trimmed. Add `'-nostdin'` to the new detector calls (RESEARCH: ffmpeg hangs without it).
```typescript
async function run(bin: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  try { return await execFileAsync(bin, args, { maxBuffer: 32 * 1024 * 1024 }); }
  catch (e) { const err = e as Error & { stderr?: unknown; code?: unknown };
    throw new Error(`${bin} failed (${String(err.code ?? 'error')}): ${tail(err.stderr) || err.message}`); }
}
```
**stderr-parsing analog** (`measureLoudness` L145-164): run `-f null -`, parse stderr with regex, and throw if the parse fails:
```typescript
const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-map', '0:a:0', '-filter:a', 'ebur128=peak=true', '-f', 'null', '-']);
const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
const i = parseLevel(/\bI:\s+(-?(?:inf|[\d.]+))\s+LUFS/i.exec(summary)?.[1]);
```
`detectVideo()` and `speechOnsets()` follow this exactly (RESEARCH "Detector pass" code). **Probe extension** (L13-22, L57-74): add `frameRate` (from `r_frame_rate`) and `pixFmt` to `ProbeResult` and `FfprobeStream`; QA needs both. **Numeric validation** (L216-218 `assertNum`): validate every number interpolated into a filter string (transcode width, height and seconds; grab seconds). Use the `.tmp` + `rename` + `rm` in `finally` pattern from `timeStretch` (L117-124) for `transcodeClip` and `grabFrame`.

---

### `apps/pipeline/src/stages/qa.ts` (stage, new)

**Analog:** `apps/pipeline/src/stages/mix.ts` (artifact schema + Deps `Pick` + timing + logger fields).

**Signature pattern** (L73): `export async function runQa(deps: Pick<Deps, 'config' | 'notifier'>, input: QaInput): Promise<QaArtifact>`.
**Artifact pattern** (L12-25): a `QaArtifactSchema` z.object with `checks: z.array(z.object({ id, passed, value, rule }))`, `passed: z.boolean()`, `videoSha256`, `qaMs`.
**Out-of-band warning pattern** (L110-115), which QA promotes to a block:
```typescript
if (!res.withinTarget && narrationPath) {
  const message = `master ${res.integratedLufs.toFixed(1)} LUFS / ${res.truePeakDb.toFixed(1)} dBTP misses ...`;
  logger.warn({ stage: 'mix', ... }, message);
  await deps.notifier.alert({ level: 'warn', stage: 'mix', jobId, message });
}
```
**Never cache a failure as a pass:** `runStage` (checkpoint.ts L95-105) writes whatever `fn` returns and marks the row `done`. For QA, either (a) throw from `fn` on failure so the row is never marked done, or (b) set `isValid: async (q) => q.passed` so a cached failure always re-runs. Option (b) matches the existing API. `inputSha` = the mixed `videoSha256` + `sha256Json(config.qa)`.

**Drift and dead air** use `video.voice.mp4` (`VOICE_VIDEO_FILE`, render.ts L13), not the final mix. **Frame grabs and contact sheet:** port `3c32f5a:apps/video/spike03/verify.sh` L6-13 into `grabFrame()` and `contactSheet()` in `ffmpeg.ts` (execFile arrays, not a shell):
```bash
ffmpeg -loglevel error -y -i "$IN" -vf "select='not(mod(n\,$STEP))',scale=270:-1,tile=6x2" -frames:v 1 "$SHEET"
ffmpeg -loglevel error -y -ss "$s" -i "$IN" -frames:v 1 "$DIR/t$s.jpg"
```

---

### `apps/pipeline/src/orchestrator/run.ts` (orchestrator, modified)

**Analog:** itself.

**Stage insertion pattern** (L171-198): every new step is `await runStage(ctx, '<name>', Schema, async () => ({ value }), { inputSha, isValid })`, followed by `crashCheck('<name>')`. Order: `style` (before props) → `stock` (before props) → props → render → `cover` → mix → `qa` → upload.

**Block-and-hand-back pattern for `qa_failed`** (copy the `tts_failed` branch, L134-147):
```typescript
if (loop.status === 'tts_failed') {
  const msg = loop.error.message;
  await repo.topics.markNew(loop.topic.id);
  await repo.jobs.setStatus(jobId, 'failed', `tts: ${msg}`.slice(0, 1000));
  log.error({ stage: 'tts', kind: loop.error.kind, error: msg }, 'voice generation failed; slot skipped');
  await notifier.alert({ level: 'error', stage: 'tts', jobId, message: `...`.slice(0, 1000) });
  return { outcome: 'failed', jobId, videoPath: null, timings: null, uploads: [] };
}
```
Apply it with `setStatus(jobId, 'qa_failed', ...)`, the alert listing the failed checks and the grab dir, `markNew(topic.id)`, and **return before `uploadStage`** (L243-254). `RunOutcomeSchema` (`packages/core/src/schemas/job.ts` L3-10) and `EXIT_CODES` (`apps/pipeline/src/exit-codes.ts`) need a matching outcome (`'qa_failed'` or reuse `'failed'`). Decide this in the plan.

**Retry-once pattern:** there is no existing analog. Implement it as a loop of at most 2 attempts around `mixVideo`/`renderVideo` + `runQa`. The retry must bypass the checkpoint cache: call the stage functions directly, or use a distinct stage name such as `mix.r2` and `qa.r2`, mirroring the `tts.tN.vK` naming in topic-loop. A stage-name suffix keeps every attempt's artifact on disk, which D-17 wants.

**Music-pick warn pattern** (L206-213) is the model for "style or stock fetch failed → warn and continue".

---

### `apps/pipeline/src/db/schema.ts`, `repo.ts`, `drizzle/0003_*.sql` (model/repo/migration)

**Enum extension** (schema.ts L8-16): add `'qa_failed'` to `JOB_STATUSES`. The `text({ enum })` column has no DB CHECK, so the migration needs no change for this. Confirm with `drizzle-kit generate`.

**Column add** (schema.ts L86-96): add `style: text()` (JSON) to `jobVariations`, next to `musicTrackId` and with the same comment style.

**New tables:** use the `uploads` (L98-114) composite-PK style for `stock_clips (jobId, beatId)` and `stock_search_cache (provider, queryNorm)`, with ISO-string timestamps (header comment L3).

**Migration:** generate it with drizzle-kit, like `0002_motionless_raider.sql` (`ALTER TABLE ... ADD ...;--> statement-breakpoint`). Do not hand-write it, so `meta/_journal.json` and the snapshot stay consistent. `openDb` applies pending migrations automatically (cli.ts L133-138 comment).

**Repo methods** (repo.ts L235-274): copy `setMusicTrack` for `setStyle`:
```typescript
async setMusicTrack(jobId: string, trackId: string | null): Promise<void> {
  await db.update(jobVariations).set({ musicTrackId: trackId }).where(eq(jobVariations.jobId, jobId));
},
```
`recentStyles(n)` copies `recent(n)` (L254-256) with `orderBy(desc(createdAt)).limit(n)` and parses the JSON through `StyleSeedSchema.safeParse`, dropping invalid rows. The cache and attribution repos use `onConflictDoUpdate`, as `variations.record` does (L245-248).

**Caveat:** the `job_variations` row is written by `pickVariationStage` inside the topic loop, so it exists before the style stage runs. `setStyle` is an UPDATE, the same as `setMusicTrack`.

---

### `apps/pipeline/src/stages/metadata.ts` + `packages/core/src/metadata/limits.ts` (modified)

**Analog:** `buildYouTubeMetadata` (limits.ts L61-78). Credits go in the `tail` and only the summary is truncated:
```typescript
const credit = creditLine ? clean(creditLine) : '';
const tail = [credit, AI_VOICE_LINE].filter(Boolean).join('\n') + '\n\n' + hashtags;
const budget = LIMITS.youtube.descriptionBytes - utf8Bytes('\n\n' + tail);
const body = truncateBytes(clean(summary), Math.max(0, budget));
```
**Apply:** change `creditLine: string | null` to `creditLines: string[]` (the music line plus deduplicated `Footage: <Author> / Pexels (pexels.com)` lines), and put them all in `tail`. `clean()` (L54) strips `<>` and emoji from author names, which is the existing injection guard. `stages/metadata.ts` (L7-14) gains a `stockClips` argument.

---

### `apps/pipeline/src/adapters/publish/youtube.ts` + `stages/upload.ts` (thumbnail)

**Analog:** the non-fatal status read-back in `youtube.ts` L169-186:
```typescript
// D-15: read back what YouTube actually applied. Non-fatal: the insert already succeeded.
try {
  const st = await yt.videos.list({ part: ['status'], id: [id] });
  ...
} catch (e) {
  log.warn({ jobId, remoteId: id, err: sanitizeGoogleError(e).message }, 'youtube status read-back failed');
}
```
**Apply:** a new `setThumbnail(videoId, coverPath)` on the `Publisher` port (optional method). Extend the `YoutubeClients` test seam (L21-35) with `thumbnails.set` and with `videos.list` accepting `part: ['processingDetails']`. Poll with an injectable `sleep`, as fal.ts does. All errors go through `sanitizeGoogleError` (L82-95). A 403 means `'unsupported'`; 429 or a timeout means `'pending'`; nothing is thrown. In `upload.ts`, call it after the `posted` row is persisted (after L101-109) in its own try/catch, so a thumbnail failure can never flip a posted upload to failed. Record the result in the `uploads` row (new nullable `thumbnail` column) or in the upload log. The fake publisher (`adapters/publish/fake.ts`) implements it as a no-op that returns `'set'`.

---

### `apps/pipeline/src/bench.ts` + `cli.ts` `bench` command

**Analog:** the cli.ts subcommand branches (L63-98):
```typescript
const isMusicScan = command === 'music' && sub === 'scan';
if (values.help || (!isRun && ... && !isMusicScan)) { process.stderr.write(USAGE); return values.help ? 0 : 64; }
...
if (isMusicScan) {
  const report = await scanMusic({ musicDir: config.paths.musicDir, manifestFile: config.music.manifest });
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  return 0;
}
```
**Apply:** `isBench = command === 'bench'`, with `--fixture` and `--out` options added to the `parseArgs` options block (above L60). Update `USAGE` (L22). `bench.ts` calls `bundleComposition`, `renderVideo`, `renderCover`, `mixVideo` and `runQa` directly on fixture props, with no container LLM or TTS. Write `bench.json` with `writeJsonAtomic` (checkpoint.ts L51-56) and `bench.md`. Return non-zero when `renderMs > 30 min` or QA fails.

---

### `apps/video/src/Root.tsx` (modified)

**Analog:** itself (L21-35). Change `calculateMetadata` (L31-33) to return `{ fps: props.fps, durationInFrames: Math.max(1, Math.ceil(props.durationMs / 1000 * props.fps)) }` (WR-10). Register a second `<Composition id="Cover" durationInFrames={1} ... schema={CoverPropsSchema}>` in a `<>` fragment. Update `defaultProps` (L13-19) for the v2 shape. Studio needs it, and `selectComposition` validates against `schema`.

---

### `apps/video/src/Eli5Short.tsx` (component, modified)

**Analogs:** itself (L15-26) for the layer order, and `3c32f5a:apps/video/src/spike03/hybrid/SpikeHybrid.tsx` L50-84 for the 2D + mini-Pip composition.

**Layer order to keep** (Eli5Short L18-25): background, then scenes, then captions, then `<Audio>` at absolute time outside every `<Sequence>`:
```tsx
<AbsoluteFill style={{ backgroundColor: theme.bgFrom }}>
  <Background .../>
  <TitleCard hook={hook} theme={theme} />
  <CaptionPage captions={captions} theme={theme} hiddenUntilMs={hiddenUntilMs} />
  {audioFile !== null ? <Audio src={staticFile(audioFile)} /> : null}
</AbsoluteFill>
```
**Mini-Pip canvas pattern** (SpikeHybrid L20-32, L69-77): a 360x440 box at `dpr={1}`, `gl={{ antialias: true, alpha: true, preserveDrawingBuffer: true }}`, with a `MiniCam` that sets the camera in `useLayoutEffect`:
```tsx
const PIP_BOX = { left: 35, top: 1060, w: 360, h: 440 };
const MiniCam: React.FC = () => {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  useLayoutEffect(() => { camera.position.set(...MINI_CAM); camera.fov = 30; camera.lookAt(0, 0.6, 0); camera.updateProjectionMatrix(); }, [camera]);
  return null;
};
<ThreeCanvas width={PIP_BOX.w} height={PIP_BOX.h} dpr={1} flat gl={{ antialias: true, alpha: true, preserveDrawingBuffer: true }}>
  <MiniCam /> <hemisphereLight args={['#FFF6E8', '#D9B48F', 1.25]} /> <directionalLight .../> <PipLite ... maxAway={0.7} />
</ThreeCanvas>
```
**Full 3D canvas pattern** (SpikeLite3D L27-36): `dpr={0.75}`, `flat`, `camera={{ fov: 46, near: 0.1, far: 200, position: [0, 6, 27] }}`.
**Rules:** a 3D beat never mounts the mini canvas (Pitfall 10). `pipSide` places `PIP_BOX` at x ≤ 900. Inside `<ThreeCanvas>`, use `<Sequence layout="none">`. Use no `useFrame`; everything derives from `useCurrentFrame()`. Wrap each beat scene in an ErrorBoundary that falls back to `KeywordCard`.

---

### `apps/video/src/timeline.ts` (new)

**Analog:** `ae3732b:apps/video/src/proto3d/timeline.ts` L102-128. Port `ramp`, `pop`, `life`, `lerp`, `lerp3`, `Vec3` and `mixHex` verbatim:
```typescript
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
export const ramp = (t: number, t0: number, dur = 0.5) => interpolate(t, [t0, t0 + dur], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
export const pop  = (t: number, t0: number, dur = 0.45) => interpolate(t, [t0, t0 + dur], [0, 1], { ...clamp, easing: Easing.out(Easing.back(2.2)) });
export const life = (t: number, t0: number, t1: number, inDur = 0.45, outDur = 0.3) => Math.min(pop(t, t0, inDur), 1 - ramp(t, t1, outDur));
```
**Leave behind:** `WORDS`, `at()`, `T` (L9-100) and `PAL` (L131+). The palette comes from props.

---

### `apps/video/src/three/*` (3D components, new)

**Analogs (port and parameterize):**
- `Toon.tsx` ← `3c32f5a:apps/video/src/spike03/toon.tsx` (whole file, 36 lines). `TOON_GRADIENT` is a 3-step `DataTexture` with `NearestFilter`. `Glow` is `meshBasicMaterial`. Copy it unchanged.
- `PipLite.tsx` ← `3c32f5a:.../lite/PipLite.tsx` (118 lines). Replace the `PAL.*` imports with a `colors` prop (Pip's own colors stay fixed per D-13, so use a constant `PIP_COLORS`). Keep the face-camera clamp (L24-31), the seeded blink using `random('pip-blink-i')` (L34-39), and the spark, squint and wave props. The contact-shadow disc is at L111-115. Add a `prop` slot (hat, goggles and so on) as a child group on the head (`<group rotation={[pitch,0,0]} position={[0,0.62,0]}>`, L59).
- `ContactShadow`, `Tree`, `Cloud`, `Island` ← `3c32f5a:.../lite/WorldLite.tsx` L154-271. Generalize `Island` into `Island({ setting, palette })`, with decor chosen by `setting.decor[]` (tree, palm, rock, snowman, and so on) and colors from the palette instead of `PAL`. Drop the pond-ripple `T` cues and the sky dome `sky(t)`.
- `CameraRig.tsx` ← WorldLite L59-71 (`useLayoutEffect` sets the camera from a pure fn of `t`). Replace `cameraAt(t)` with preset generators `orbit | pushIn | overhead(range, t)`.
- Lighting rig ← WorldLite L521-526 (hemisphere + warm key + cool fill, no shadows).

---

### `apps/video/src/paper/paper.tsx`, `Icon.tsx` (2D primitives, new)

**Analog:** `3c32f5a:apps/video/src/spike03/hybrid/paper.tsx` (133 lines). Port `Paper` (L15-25, a shadow copy plus the ink-outlined shape), `PCircle`, `Strip`, `PArrow`, `Pill` (L90-121, HTML pill with a solid offset `boxShadow`, no blur) and `wavePath`. Replace the module constants `INK = PAL.ink` and `PAL.paper` (L9-12, L96) with palette props or a React context fed from `style`.
```tsx
export const Paper: React.FC<{ shape: (fill: string, stroke: string, sw: number) => React.ReactNode; fill: string; sw?: number; shadow?: boolean }> =
  ({ shape, fill, sw = 6, shadow = true }) => (<>
    {shadow && <g transform={`translate(${SH_DX},${SH_DY})`}>{shape(SHADOW, 'none', 0)}</g>}
    {shape(fill, INK, sw)}
  </>);
```
**Fixes to bake in (D-04):** draw beams as one `<path>` with `strokeLinejoin="round"`, not chained `Strip`s (no seams). Clamp `Pill` positions into the x 60-900, y 240-1420 box. `Icon` renders the package SVG body (the only `dangerouslySetInnerHTML`) inside `Paper`.

---

### `apps/video/src/scenes/*` (scene templates, new)

**Partial analog:** `3c32f5a:apps/video/src/spike03/hybrid/Scenes2D.tsx` (507 lines). It is story-specific, so use it only for motion feel (paper-flip entrance `rotate -4°→0°, scale 0.9→1`, `PaperBackground`). Every template takes `{ beat, range, cues, style, icons }`. Cues come from `cueMs()` with an even-spread fallback, and diagram text comes only from `beat.visual.diagram.items[].label/value`. Look at Scenes2D for layout coordinates, never for timing constants (`T.*`, `SCENES.*`). `Cutaway.tsx` uses `@remotion/media` `<Video src={staticFile(clip.file)} muted />` inside a framed card on the 2D background, and mounts the mini-Pip.

---

### `apps/video/src/captions/CaptionPage.tsx` (modified)

**Analogs:** itself (L29-77: paging via `toCaptionPages`, `hiddenUntilMs`, `activePage`) and `3c32f5a:apps/video/src/spike03/Captions.tsx` L50-70 for the no-blur stroke:
```tsx
<span style={{ display: 'inline-block', fontWeight: active || col ? 900 : 700,
  color: col ?? (active ? PAL.coral : PAL.ink), opacity: spoken ? 1 : 0.4,
  transform: `scale(${active ? 1.08 : 1})`,
  WebkitTextStroke: `12px ${PAL.paper}`, paintOrder: 'stroke fill' }}>
```
**Apply:** replace the current blurred `OUTLINE` text-shadow (L21-22, it includes a `0 8px 24px` blur) with the stroke technique. Add the `captionStyle` variants: `color` (the current behaviour), `pill` (`pillBg` behind the active word), `underline` and `pop` (the scale above). Add `captionPosition`: `top` ≈ 270 (the spike value) or `middle` ≈ 1150 (the current value). Read paging options from props (`captionPaging`), not defaults (WR-10, L34). Keep the paging logic shared with `core/qa/coverage.ts`.

---

### `apps/video/src/Cover.tsx` (new)

**Analogs:** `apps/video/src/TitleCard.tsx` for the text sizing step-down (`titleFontSize` L12-18) and the centered, padded layout (L34-48), and the SpikeHybrid mini-Pip canvas for the reacting Pip. It is a static frame: no `interpolate` fades. Color the key word with `palette.captionHi`. Size text with `fitText` or the `titleFontSize` step-down.

---

### `apps/video/package.json` (modified)

**Analog:** itself (L13-23). All `@remotion/*` versions are pinned exactly to `4.0.539`. Add `"@remotion/three": "4.0.539"`, `"three": "0.187.0"` and `"@react-three/fiber": "9.8.2"`, plus `"@types/three": "0.187.0"` in devDependencies. Copy the versions from the spike lockfile with `git show 3c32f5a:apps/video/package.json`. A human-verify checkpoint must come first (RESEARCH Package Audit).

---

### `.github/workflows/render-benchmark.yml` (new) and `scripts/docker-smoke.sh` (modified)

**Analogs:** `3c32f5a:apps/video/spike03/bench-docker.sh` (L14-20: `docker create --cpus=2 --memory=7g`, `docker cp` in and out, then `docker rm`) and the existing `scripts/docker-smoke.sh` helpers (`start_helper`/`stop_helper` L55-63, the `json()` helper L66, numbered sections such as `# 1b.` L83). The workflow YAML comes from the RESEARCH "Benchmark workflow" block; there is no `.github/` in the repo yet. Extend docker-smoke with a new numbered section that runs `bench` and asserts `qa.passed` through the `json()` helper. Do not copy the spike's hard-coded `~/.nvm/.../v24.11.1` PATH (`stills.sh`); use `.nvmrc` (Pitfall 9).

---

### Tests

**Core pure-function analog:** `packages/core/test/variation.test.ts`:
```typescript
import { describe, expect, it } from 'vitest';
import { VariationCatalogSchema, isCompatible, pickVariation, type Variation } from '../src/index.js';
const catalog = VariationCatalogSchema.parse(CATALOG);
it('50 runs: never repeats a combo from the previous 5 ...', () => {
  const history: Variation[] = [];
  for (let i = 0; i < 50; i++) { const pick = pickVariation(catalog, history, `j_${i}:topic_${i % 7}`); ...; history.unshift(pick); }
});
```
Mirror it for `pickStyle` (determinism, spread, no back-to-back repeats, relaxation, topic match), and add a contrast test that loads the real `config/style.yaml`, in the style of `apps/pipeline/test/real-config.test.ts`.

**ffmpeg and stage analog:** `apps/pipeline/test/mix.test.ts` (L1-40): `mkdtemp` tmp dir, generate media with `ff([...lavfi...])`, `makeTestDeps`, `silent` logger, `probe` from `./helpers/ffprobe.js`. Use it for the QA detector tests (lavfi `color=c=<bg>` black test per palette, Pitfall 1; frozen tail; silence), transcode and grabs.

**HTTP adapter analog:** `apps/pipeline/test/fal.test.ts`, which injects `fetch` and `sleep`. Use it for Pexels/Pixabay (redaction, Retry-After, host allowlist after redirect, byte cap).

**YouTube thumbnail:** `apps/pipeline/test/youtube.test.ts` with the `clientFactory` seam.

**E2E:** `apps/pipeline/test/e2e-fake.test.ts`. Add a QA-fail → no-upload case. `crashAfter` names must include the new stages.

---

## Shared Patterns

### Checkpointed stage
**Source:** `apps/pipeline/src/orchestrator/checkpoint.ts` L74-106, called as in run.ts L171-198
**Apply to:** style, stock, props, render, cover, mix, qa
```typescript
const x = await runStage(ctx, 'name', XArtifactSchema, async () => ({ value: await doX(...), meta: { meta: {...} } }), {
  inputSha: sha256Json({ ...upstream }),          // WR-04: upstream change re-runs
  isValid: async (v) => (await exists(v.path)) && (await sha256File(v.path)) === v.sha256,
});
crashCheck('name');
```

### Warn, fall back, never block (CR-01)
**Source:** `apps/pipeline/src/stages/mix.ts` L97-108; run.ts L206-213
**Apply to:** stock fetch per cutaway (D-10), style catalog issues at runtime, thumbnail set (D-19)
```typescript
logger.warn({ stage: 'x', error: (e as Error).message }, '...; falling back');
await deps.notifier.alert({ level: 'warn', stage: 'x', jobId, message: `... (${(e as Error).message.slice(0, 300)}); ...` });
```

### Block, keep artifacts, alert, hand topic back
**Source:** run.ts L134-147 (`tts_failed`)
**Apply to:** the QA gate's final failure (D-17)

### Config load with ConfigError naming the file
**Source:** `apps/pipeline/src/adapters/llm/prompts.ts` L63-73 (`loadValidatedYaml`), `apps/pipeline/src/config.ts` L9-10 and L157-162
**Apply to:** `config/style.yaml` (with the contrast `superRefine`), new `qa`/`stock`/`render` config keys

### Secrets from env, checked by name
**Source:** `apps/pipeline/src/adapters/tts/index.ts` L14-19
**Apply to:** `PEXELS_API_KEY`, `PIXABAY_API_KEY` (also add them to `.env.example` and `docs/SETUP.md`)

### External HTTP: retry, Retry-After, redaction, download guard
**Source:** `apps/pipeline/src/adapters/tts/fal.ts` L68-135, L194-244
**Apply to:** Pexels/Pixabay search, clip download

### Subprocess safety
**Source:** `apps/pipeline/src/audio/ffmpeg.ts` L5-9, L47-54, L216-218
**Apply to:** every new ffmpeg/ffprobe helper. Use execFile arrays only, `assertNum` on interpolated numbers, and `-nostdin` on detector runs.

### Static files only, no URLs in the composition
**Source:** `packages/core/src/schemas/render-props.ts` L13-22 (`StaticFileNameSchema`), `apps/pipeline/src/stages/props.ts` L26-28 (copy into `<jobDir>/public`), `apps/pipeline/src/stages/render.ts` L55-57 (`public` assets copied per job)
**Apply to:** clips, icons (inline SVG strings, not files), cover output, fonts

### Determinism in the composition
**Source:** `apps/video/src/Eli5Short.tsx` L8-13 (frame-only animation), `3c32f5a:.../lite/PipLite.tsx` L36-39 (`random('seed')` from remotion)
**Apply to:** all scenes. Never use `Math.random`, `Date` or `useFrame`.

### Seeded PRNG
**Source:** `packages/core/src/script/variation-pick.ts` L7-28
**Apply to:** `pickStyle`, the stock tie-break, the jittered-grid particle fields. **Export `hashSeed` and `mulberry32`; do not duplicate them.**

---

## No Analog Found

| File | Role | Data Flow | Reason / Source to use |
|---|---|---|---|
| `packages/core/src/style/contrast.ts` | utility | transform | No color math in the repo. Use the WCAG formula from RESEARCH Pattern 5b (about 15 lines). |
| `packages/core/src/qa/drift.ts` | utility | transform | New math. Use the RESEARCH "Onset drift" code. |
| `.github/workflows/render-benchmark.yml` | CI | batch | No `.github/` directory exists. Use the RESEARCH workflow block and the bench-docker.sh `--cpus=2` pattern. |
| QA retry-once loop in `run.ts` | orchestrator | pipeline | No existing retry-then-block stage loop. Use attempt-suffixed stage names (`mix.r2`, `qa.r2`) like topic-loop's `tts.tN.vK`. |
| Generic 3D scene composition (`scenes/Scene3D.tsx`) | component | frame-driven | The spike WorldLite is story-specific. Only its building blocks port (Pitfall 11). Owner review is required. |

## Metadata

**Analog search scope:** `packages/core/src/**`, `apps/pipeline/src/**`, `apps/pipeline/test/**`, `apps/video/src/**`, `config/**`, `scripts/`, `apps/pipeline/drizzle/`, spike commit `3c32f5a` (`apps/video/src/spike03/**`, `apps/video/spike03/**`), proto3d branch `ae3732b` (`timeline.ts`)
**Files scanned:** about 45 read or grepped
**Pattern extraction date:** 2026-12-05
