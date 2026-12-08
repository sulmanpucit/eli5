import { stat } from 'node:fs/promises';
import path from 'node:path';
import { renderStill, selectComposition } from '@remotion/renderer';
import { CoverPropsSchema, coverWords, type CoverProps } from '@eli5/core';
import { z } from 'zod';
import type { Logger } from 'pino';
import { sha256File } from '../orchestrator/checkpoint.js';

export const COVER_COMPOSITION_ID = 'Cover';
export const COVER_FILE = 'cover.jpg';
/** thumbnails.set single-part upload limit (Pattern 8: invalidImage above 2 MiB). */
export const COVER_MAX_BYTES = 2 * 1024 * 1024;
const COVER_JPEG_QUALITY = 90;
const COVER_JPEG_QUALITY_FALLBACK = 75;

export const CoverArtifactSchema = z.object({
  coverPath: z.string(),
  coverSha256: z.string(),
  bytes: z.number().int().positive(),
});
export type CoverArtifact = z.infer<typeof CoverArtifactSchema>;

const STOPWORDS = new Set(
  (
    'a an the and or but if so of to in on at by for from with about into over under up down out off as is are was were be been being am ' +
    'do does did done doing have has had having can could will would should shall may might must why how what when where who whom whose ' +
    'which that this these those it its it’s it\'s i you he she we they me him her us them my your our their there here than then too very ' +
    'not no yes just only also all any some such more most much many own same other each every both few'
  ).split(/\s+/),
);

/**
 * D-19: the cover's coloured word. The question word that best matches the hook's emphasis (the longest
 * non-stopword the emphasis contains), else the question's longest non-stopword (first on ties).
 * Always returns a word of the question (CoverPropsSchema checks this), as written in the question.
 */
export function coverKeyWord(question: string, emphasis: string): string {
  const words = coverWords(question);
  if (words.length === 0) throw new Error('cover question has no words');
  const content = words.filter((w) => !STOPWORDS.has(w.toLowerCase()));
  const pool = content.length > 0 ? content : words;
  const longest = (ws: string[]) => ws.reduce((best, w) => (w.length > best.length ? w : best));
  const emph = new Set(coverWords(emphasis).map((w) => w.toLowerCase()));
  const hits = pool.filter((w) => emph.has(w.toLowerCase()));
  return longest(hits.length > 0 ? hits : pool);
}

export interface RenderCoverInput {
  jobDir: string;
  /** The video's bundle (Pattern 8: no second webpack bundle). */
  serveUrl: string;
  props: CoverProps;
  gl: 'angle' | 'swangle';
  logger: Logger;
}

/**
 * VID-05 / D-19: render the Cover composition to <jobDir>/cover.jpg (1080x1920 JPEG). Above 2 MiB it is
 * re-rendered once at a lower quality; still too large is an error (the caller treats it as non-fatal).
 */
export async function renderCover({ jobDir, serveUrl, props, gl, logger }: RenderCoverInput): Promise<CoverArtifact> {
  const inputProps = CoverPropsSchema.parse(props);
  const output = path.join(jobDir, COVER_FILE);
  const chromiumOptions = { gl };
  const composition = await selectComposition({ serveUrl, id: COVER_COMPOSITION_ID, inputProps, chromiumOptions });

  const t0 = performance.now();
  let bytes = 0;
  for (const jpegQuality of [COVER_JPEG_QUALITY, COVER_JPEG_QUALITY_FALLBACK]) {
    await renderStill({
      composition,
      serveUrl,
      output,
      inputProps,
      frame: 0,
      imageFormat: 'jpeg',
      jpegQuality,
      chromiumOptions,
      overwrite: true,
      licenseKey: 'free-license',
    });
    bytes = (await stat(output)).size;
    if (bytes <= COVER_MAX_BYTES) {
      const coverMs = Math.round(performance.now() - t0);
      logger.info({ stage: 'cover', coverPath: output, bytes, jpegQuality, keyWord: inputProps.keyWord, pipPose: inputProps.pipPose, coverMs }, 'rendered cover');
      return { coverPath: output, coverSha256: await sha256File(output), bytes };
    }
    logger.warn({ stage: 'cover', bytes, jpegQuality }, 'cover above 2 MiB; re-rendering at a lower quality');
  }
  throw new Error(`cover is ${bytes} bytes, above the ${COVER_MAX_BYTES}-byte thumbnail limit`);
}
