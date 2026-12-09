import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  RenderPropsSchema,
  TITLE_CARD_MS,
  beatRanges,
  captionsHiddenUntilMs,
  cueMs,
  rendererFor,
  type Clip,
  type RenderBeat,
  type RenderProps,
  type ResolvedStyle,
  type Script,
} from '@eli5/core';
import type { Deps } from '../container.js';
import { resolveCastIcons } from './icons.js';
import type { SpeedArtifact } from './speed.js';

export interface BuildRenderPropsInput {
  script: Script;
  speed: SpeedArtifact;
  style: ResolvedStyle;
  /** VID-03: transcoded cutaway clips by beat id, from the stock stage (clipsForProps); {} when none. */
  clips: Record<string, Clip>;
}

/** Even reveal times for n items across [startMs, endMs] (used when an item label is not spoken). */
function spread(n: number, startMs: number, endMs: number): number[] {
  const span = Math.max(0, endMs - startMs);
  return Array.from({ length: n }, (_, i) => startMs + (span * (i + 1)) / (n + 1));
}

/**
 * RenderProps v2 from the winning sped-up take: beat ranges and cues from caption indices (Pattern 1),
 * the job's style, cast icons and fps/paging from config.render (WR-10). The narration is staged into
 * <jobDir>/public/ so the composition's staticFile(audioFile) resolves against the per-job publicDir (T-01-03).
 */
export async function buildRenderProps(deps: Deps, input: BuildRenderPropsInput, jobDir: string): Promise<RenderProps> {
  const { script, speed, style, clips } = input;
  const captions = speed.captions;
  const last = captions.at(-1);
  if (!last) throw new Error('speed stage returned no captions');
  const { render } = deps.config;
  const durationMs = last.endMs + render.tailMs;

  const labels = new Map(script.cast.map((c) => [c.id, c.label]));
  const ranges = beatRanges(script, captions, durationMs);
  const beats: RenderBeat[] = script.beats.map((b, i) => {
    const r = ranges[i]!;
    const diagram = b.visual.diagram;
    const items = diagram?.items ?? [];
    const even = spread(items.length, r.startMs, r.speechEndMs);
    return {
      id: b.id,
      role: b.role,
      scene: b.visual.scene,
      renderer: rendererFor(b.visual.scene),
      narration: b.narration,
      startMs: r.startMs,
      endMs: r.endMs,
      speechEndMs: r.speechEndMs,
      firstWord: r.firstWord,
      lastWord: r.lastWord,
      emphasis: b.visual.emphasis,
      emphasisMs: cueMs(captions, r, b.visual.emphasis),
      cast: b.visual.cast.filter((id) => labels.has(id)).map((id) => ({ id, label: labels.get(id)! })),
      diagram,
      itemCuesMs: items.map((it, k) => cueMs(captions, r, it.label) ?? even[k]!),
      cutaway: b.cutaway,
    };
  });

  // WR-03: a title_card first beat shows the hook question, so its words are not captioned twice.
  const first = script.beats[0];
  const hiddenUntilMs = first?.visual.scene === 'title_card' ? captionsHiddenUntilMs(first.narration, captions, TITLE_CARD_MS) : 0;

  const audioFile = path.basename(speed.audioFile);
  const props = RenderPropsSchema.parse({
    fps: render.fps,
    durationMs,
    audioFile,
    captions,
    captionPaging: { ...render.captions },
    hiddenUntilMs,
    beats,
    style,
    icons: resolveCastIcons(script.cast),
    clips,
    threeDpr: render.threeDpr,
  });

  const publicDir = path.join(jobDir, 'public');
  await mkdir(publicDir, { recursive: true });
  await copyFile(path.join(jobDir, speed.audioFile), path.join(publicDir, audioFile));
  return props;
}
