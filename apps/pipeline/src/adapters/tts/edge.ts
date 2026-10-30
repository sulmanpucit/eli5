import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import pRetry from 'p-retry';
import { TtsError, type EdgeTtsConfigSchema, type TtsProvider, type TtsResult } from '@eli5/core';
import type { z } from 'zod';
import { edgeToCaptions, type EdgeMetadata } from './edge-captions.js';
import { xmlEscape } from './xml-escape.js';

type EdgeTtsConfig = z.infer<typeof EdgeTtsConfigSchema>;

export interface EdgeTtsOptions {
  /** p-retry minTimeout between attempts (tests shorten it). */
  retryMinTimeoutMs?: number;
}

const FORMATS: Record<EdgeTtsConfig['outputFormat'], OUTPUT_FORMAT> = {
  'audio-24khz-48kbitrate-mono-mp3': OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
};

const AUDIO_FILE = 'narration.mp3';
/** msedge-tts writes fixed names (audio.<ext>, metadata.json), so it gets its own scratch dir. */
const SCRATCH = '.edge-tts';

async function synthesizeOnce(cfg: EdgeTtsConfig, text: string, outDir: string): Promise<TtsResult> {
  const scratch = path.join(outDir, SCRATCH);
  await rm(scratch, { recursive: true, force: true });
  await mkdir(scratch, { recursive: true });

  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(cfg.voice, FORMATS[cfg.outputFormat], { wordBoundaryEnabled: true });
    // T-01-13: escaped before it reaches the SSML template.
    const { audioFilePath, metadataFilePath } = await tts.toFile(scratch, xmlEscape(text));
    if (!metadataFilePath) throw new TtsError('Edge TTS returned no word-boundary metadata');
    const meta = JSON.parse(await readFile(metadataFilePath, 'utf8')) as EdgeMetadata | EdgeMetadata[];
    const captions = edgeToCaptions(meta);
    if (captions.length === 0) throw new TtsError('Edge TTS returned no word boundaries');
    await rename(audioFilePath, path.join(outDir, AUDIO_FILE));
    return { audioFile: AUDIO_FILE, captions, provider: 'edge', voice: cfg.voice };
  } finally {
    tts.close();
    await rm(scratch, { recursive: true, force: true });
  }
}

/**
 * VID-01 timings: msedge-tts with wordBoundaryEnabled, WordBoundary ticks → Caption[].
 * The endpoint is unofficial (T-01-17): failures are retried twice, then surface as a TtsError that
 * names the fake fallback.
 */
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
