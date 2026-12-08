import { cp, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { bundle, type WebpackOverrideFn } from '@remotion/bundler';
import { ensureBrowser, renderMedia, selectComposition } from '@remotion/renderer';
import { RenderPropsSchema, type RenderConfig, type RenderProps } from '@eli5/core';
import type { Logger } from 'pino';

const require = createRequire(import.meta.url);

export const COMPOSITION_ID = 'Eli5Short';
/** Voice-only render output; the music mix (stages/mix.ts) writes the published video.mp4 next to it. */
export const VOICE_VIDEO_FILE = 'video.voice.mp4';

/**
 * @eli5/core uses nodenext-style `./x.js` specifiers for its TS sources. tsx and Node resolve them,
 * webpack does not, so map `.js` to `.ts`/`.tsx` first (falling back to real `.js` files).
 */
const withTsExtensionAlias: WebpackOverrideFn = (config) => ({
  ...config,
  resolve: {
    ...config.resolve,
    extensionAlias: {
      ...config.resolve?.extensionAlias,
      '.js': ['.ts', '.tsx', '.js'],
    },
  },
});

export interface RenderVideoInput {
  /** Absolute job directory; the caller has already copied the narration into <jobDir>/public/. */
  jobDir: string;
  props: RenderProps;
  logger: Logger;
  /** D-03: render tuning (config.render). */
  render: RenderSettings;
  /** Output file name inside jobDir (default video.voice.mp4; the D-17 QA re-render writes its own file). */
  outFile?: string;
  /** Reuse a bundle (e.g. for the cover still); bundled here when absent. */
  serveUrl?: string;
}

export type RenderSettings = Pick<RenderConfig, 'gl' | 'concurrency' | 'x264Preset' | 'jpegQuality'>;

/** Pitfall 4: three.js needs an explicit gl backend. auto = angle on macOS, swangle elsewhere (no GPU). */
export function resolveGl(gl: RenderConfig['gl'], platform: NodeJS.Platform = process.platform): 'angle' | 'swangle' {
  if (gl !== 'auto') return gl;
  return platform === 'darwin' ? 'angle' : 'swangle';
}

/**
 * Bundle the @eli5/video entry with the job's public dir (fonts and other static assets of the
 * composition are copied in; the job's publicDir replaces apps/video/public).
 */
export async function bundleComposition(jobDir: string, logger: Logger): Promise<{ serveUrl: string; bundleMs: number }> {
  const entryPoint = require.resolve('@eli5/video');
  const videoDir = path.dirname(require.resolve('@eli5/video/package.json'));
  const publicDir = path.join(jobDir, 'public');
  await mkdir(publicDir, { recursive: true });
  await cp(path.join(videoDir, 'public'), publicDir, { recursive: true });

  const t0 = performance.now();
  const serveUrl = await bundle({ entryPoint, publicDir, webpackOverride: withTsExtensionAlias });
  const bundleMs = Math.round(performance.now() - t0);
  logger.info({ stage: 'render', bundleMs }, 'bundled composition');
  return { serveUrl, bundleMs };
}

export interface RenderVideoResult {
  videoPath: string;
  bundleMs: number;
  renderMs: number;
  /** The bundle used (given or made here), so the cover still can reuse it (Pattern 8). */
  serveUrl: string;
}

/**
 * RESEARCH Pattern 5: bundle the @eli5/video entry with a per-job publicDir, then render
 * Eli5Short to <jobDir>/video.voice.mp4 (H.264 + AAC, voice only). Props are re-validated here (T-01-03).
 */
export async function renderVideo({
  jobDir,
  props,
  logger,
  render,
  outFile = VOICE_VIDEO_FILE,
  serveUrl: givenServeUrl,
}: RenderVideoInput): Promise<RenderVideoResult> {
  const inputProps = RenderPropsSchema.parse(props);
  if (path.basename(outFile) !== outFile) throw new Error(`render output must be a plain file name, got ${outFile}`);
  // The voice-only master (kept for Phase 6 per-platform remixes); the mix stage writes video.mp4.
  const outputLocation = path.join(jobDir, outFile);

  await ensureBrowser();

  let serveUrl = givenServeUrl;
  let bundleMs = 0;
  if (serveUrl === undefined) ({ serveUrl, bundleMs } = await bundleComposition(jobDir, logger));

  // D-03 / Pattern 9: explicit gl (three.js is blank without it), jpeg frames, bounded concurrency.
  const gl = resolveGl(render.gl);
  const chromiumOptions = { gl, enableMultiProcessOnLinux: true };
  const t1 = performance.now();
  const composition = await selectComposition({ serveUrl, id: COMPOSITION_ID, inputProps, chromiumOptions });
  await renderMedia({
    composition,
    serveUrl,
    codec: 'h264',
    outputLocation,
    inputProps,
    licenseKey: 'free-license',
    imageFormat: 'jpeg',
    jpegQuality: render.jpegQuality,
    concurrency: render.concurrency,
    x264Preset: render.x264Preset,
    chromiumOptions,
  });
  const renderMs = Math.round(performance.now() - t1);
  logger.info(
    { stage: 'render', renderMs, gl, concurrency: render.concurrency, x264Preset: render.x264Preset, durationInFrames: composition.durationInFrames, videoPath: outputLocation },
    'rendered video',
  );

  return { videoPath: outputLocation, bundleMs, renderMs, serveUrl };
}
