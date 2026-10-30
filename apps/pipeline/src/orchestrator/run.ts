import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { failingClaims, type RunSummary } from '@eli5/core';
import type { Deps } from '../container.js';
import { factCheckScript } from '../stages/factcheck.js';
import { buildRenderProps } from '../stages/props.js';
import { renderVideo } from '../stages/render.js';
import { writeScript } from '../stages/script.js';
import { synthesizeNarration } from '../stages/tts.js';

export interface RunOptions {
  /** CLI `--topic`: use this question instead of asking the topic source. */
  topicOverride?: string | null;
}

/** j_<yyyyMMddHHmmss UTC>_<6 hex>. */
export function newJobId(now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  return `j_${stamp}_${randomBytes(3).toString('hex')}`;
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await writeFile(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

/**
 * Walking-skeleton run: topic → script → factcheck gate → tts → props → render.
 * Ports only; adapters are chosen by the container. Checkpoint/resume arrives in Plan 03.
 */
export async function runPipeline(deps: Deps, opts: RunOptions = {}): Promise<RunSummary> {
  const { logger, notifier, config } = deps;
  const jobId = newJobId();
  const jobDir = path.join(config.paths.runsDir, jobId);
  await mkdir(jobDir, { recursive: true });
  const log = logger.child({ jobId });

  const topic = await deps.topics.next({ override: opts.topicOverride ?? null });
  log.info({ stage: 'topic', topicId: topic.id, source: topic.source, question: topic.question }, 'topic selected');

  const script = await writeScript(deps, topic);
  await writeJson(path.join(jobDir, 'script.json'), script);
  log.info({ stage: 'script', provider: script.provider, words: script.output.estimatedWords }, 'script written');

  const fc = await factCheckScript(deps, topic, script.output);
  await writeJson(path.join(jobDir, 'factcheck.json'), { ...fc.result, passed: fc.passed });
  if (!fc.passed) {
    // D-09 / D-11: a failing script never reaches TTS.
    const failing = failingClaims(fc.factCheck).length;
    log.warn({ stage: 'factcheck', failing, claims: fc.factCheck.claims.length }, 'fact-check failed');
    await notifier.alert({
      level: 'error',
      stage: 'factcheck',
      jobId,
      message: `Fact-check failed (${failing} failing claim(s)) for topic ${topic.id}; nothing rendered.`,
    });
    return { outcome: 'exhausted', jobId, videoPath: null, timings: null, uploads: [] };
  }
  log.info({ stage: 'factcheck', claims: fc.factCheck.claims.length }, 'fact-check passed');

  const tts = await synthesizeNarration(deps, script.output, jobDir);
  log.info({ stage: 'tts', provider: tts.provider, voice: tts.voice, words: tts.captions.length }, 'narration ready');

  const props = await buildRenderProps(deps, script.output, tts, jobDir);
  await writeJson(path.join(jobDir, 'props.json'), props);

  const rendered = await renderVideo({ jobDir, props, logger: log });
  return {
    outcome: 'rendered',
    jobId,
    videoPath: rendered.videoPath,
    timings: { bundleMs: rendered.bundleMs, renderMs: rendered.renderMs },
    uploads: [],
  };
}
