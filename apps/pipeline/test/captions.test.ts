import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TtsConfigSchema, TtsError } from '@eli5/core';
import { edgeToCaptions, type EdgeMetadata } from '../src/adapters/tts/edge-captions.js';
import { xmlEscape } from '../src/adapters/tts/xml-escape.js';

const fixture: EdgeMetadata = JSON.parse(
  readFileSync(new URL('./fixtures/edge-metadata.json', import.meta.url), 'utf8'),
);

// vi.mock is hoisted, so the mock state lives in vi.hoisted.
const edge = vi.hoisted(() => ({
  inputs: [] as string[],
  setMetadata: [] as unknown[][],
  closed: 0,
  fail: 0,
  metadata: null as unknown,
}));

vi.mock('msedge-tts', async () => {
  const fs = await import('node:fs/promises');
  const p = await import('node:path');
  class MsEdgeTTS {
    async setMetadata(...args: unknown[]): Promise<void> {
      edge.setMetadata.push(args);
    }
    async toFile(dir: string, input: string) {
      edge.inputs.push(input);
      if (edge.fail > 0) {
        edge.fail--;
        throw new Error('403 Forbidden');
      }
      await fs.mkdir(dir, { recursive: true });
      const audioFilePath = p.join(dir, 'audio.mp3');
      const metadataFilePath = p.join(dir, 'metadata.json');
      await fs.writeFile(audioFilePath, Buffer.from('ID3fake-mp3'));
      await fs.writeFile(metadataFilePath, JSON.stringify(edge.metadata));
      return { audioFilePath, metadataFilePath };
    }
    close(): void {
      edge.closed++;
    }
  }
  return { MsEdgeTTS, OUTPUT_FORMAT: { AUDIO_24KHZ_48KBITRATE_MONO_MP3: 'audio-24khz-48kbitrate-mono-mp3' } };
});

describe('edgeToCaptions (golden)', () => {
  it('1: converts 100-ns ticks to ms with the leading-space rule', () => {
    const caps = edgeToCaptions(fixture);
    expect(caps).toHaveLength(12);
    expect(caps[0]).toEqual({ text: 'Why', startMs: 100, endMs: 237.5, timestampMs: 168.75, confidence: null });
    expect(caps[1]).toMatchObject({ text: ' is', startMs: 237.5 });
    expect(caps.slice(1).every((c) => c.text.startsWith(' '))).toBe(true);
    expect(caps[0]!.text.startsWith(' ')).toBe(false);
    for (const c of caps) {
      expect(c.timestampMs).toBe((c.startMs + c.endMs) / 2);
      expect(c.endMs).toBeGreaterThanOrEqual(c.startMs);
    }
    for (let i = 1; i < caps.length; i++) expect(caps[i]!.startMs).toBeGreaterThanOrEqual(caps[i - 1]!.startMs);
    expect(caps.map((c) => c.text).join('')).toBe("Why is the sky blue It's sunlight scattered by tiny air molecules");
  });

  it('2: accepts an array of metadata objects and ignores non-WordBoundary entries', () => {
    const word = (t: string, off: number) => ({
      Type: 'WordBoundary',
      Data: { Offset: off, Duration: 1_000_000, text: { Text: t, Length: t.length, BoundaryType: 'WordBoundary' } },
    });
    const caps = edgeToCaptions([
      { Metadata: [word('Hello', 0), { Type: 'SentenceBoundary', Data: { Offset: 0, Duration: 5, text: { Text: 'x' } } }] },
      { Metadata: [{ Type: 'SessionEnd', Data: { Offset: 1 } }, word('there', 2_000_000)] },
    ] as EdgeMetadata[]);
    expect(caps.map((c) => c.text)).toEqual(['Hello', ' there']);
    expect(caps[1]).toMatchObject({ startMs: 200, endMs: 300 });
  });
});

describe('xmlEscape', () => {
  it('3: escapes &, <, >, " and \'', () => {
    expect(xmlEscape('Salt & <pepper> "ok" it\'s')).toBe('Salt &amp; &lt;pepper&gt; &quot;ok&quot; it&apos;s');
    expect(xmlEscape('&amp;')).toBe('&amp;amp;');
  });
});

describe('edge TTS adapter (mocked msedge-tts)', () => {
  let out: string;
  beforeEach(async () => {
    out = await mkdtemp(path.join(os.tmpdir(), 'eli5-edge-'));
    edge.inputs = [];
    edge.setMetadata = [];
    edge.closed = 0;
    edge.fail = 0;
    edge.metadata = fixture;
  });
  afterEach(async () => {
    await rm(out, { recursive: true, force: true });
  });

  async function provider() {
    const { createEdgeTtsProvider } = await import('../src/adapters/tts/edge.js');
    const cfg = TtsConfigSchema.parse({ provider: 'edge' });
    if (cfg.provider !== 'edge') throw new Error('unreachable');
    return createEdgeTtsProvider(cfg, { retryMinTimeoutMs: 1 });
  }

  it('4: sends xml-escaped text with word boundaries enabled and returns narration.mp3 in outDir', async () => {
    const tts = await provider();
    const res = await tts.synthesize({ text: 'Salt & <pepper> "ok"', outDir: out });
    expect(edge.inputs).toEqual(['Salt &amp; &lt;pepper&gt; &quot;ok&quot;']);
    expect(edge.setMetadata[0]).toEqual([
      'en-US-AndrewMultilingualNeural',
      'audio-24khz-48kbitrate-mono-mp3',
      { wordBoundaryEnabled: true },
    ]);
    expect(res).toMatchObject({ audioFile: 'narration.mp3', provider: 'edge', voice: 'en-US-AndrewMultilingualNeural' });
    expect(existsSync(path.join(out, 'narration.mp3'))).toBe(true);
    expect(res.captions).toHaveLength(12);
    expect(edge.closed).toBeGreaterThanOrEqual(1);
  });

  it('retries a transient failure, then succeeds', async () => {
    edge.fail = 1;
    const tts = await provider();
    const res = await tts.synthesize({ text: 'Why is the sky blue?', outDir: out });
    expect(edge.inputs).toHaveLength(2);
    expect(res.captions.length).toBeGreaterThan(0);
  });

  it('a persistent failure throws TtsError naming the fake fallback', async () => {
    edge.fail = 10;
    const tts = await provider();
    const err = await tts.synthesize({ text: 'Why?', outDir: out }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TtsError);
    expect((err as Error).message).toMatch(/Edge TTS failed: .*tts\.provider: fake/);
    expect(edge.inputs).toHaveLength(3);
  });

  it('empty word boundaries throw TtsError', async () => {
    edge.metadata = { Metadata: [] };
    const tts = await provider();
    await expect(tts.synthesize({ text: 'Why?', outDir: out })).rejects.toBeInstanceOf(TtsError);
  });

  it('a stale .edge-tts dir from a killed run does not break synthesis', async () => {
    await mkdir(path.join(out, '.edge-tts'), { recursive: true });
    await writeFile(path.join(out, '.edge-tts', 'audio.mp3'), 'old');
    const tts = await provider();
    const res = await tts.synthesize({ text: 'Why?', outDir: out });
    expect(res.audioFile).toBe('narration.mp3');
  });
});
