import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { captionCoverage, onsetDrift, type Caption, type CaptionPagingOptions } from '@eli5/core';
import { z } from 'zod';
import { contactSheet, detectVideo, grabFrame, measureLoudness, probe, speechOnsets } from '../audio/ffmpeg.js';
import type { Deps } from '../container.js';
import type { Logger } from '../logger.js';
import { sha256File } from '../orchestrator/checkpoint.js';

/**
 * IN-08: bump whenever a QA check's logic changes so a pass cached under older logic is re-checked on
 * resume. 1 = 03-02 gate, 2 = CR-01 dead-air clamp + drift end check (03-11).
 */
export const QA_LOGIC_VERSION = 2;

/** VID-06 / D-18 check ids, in the order they are run and reported. */
export const QA_CHECK_IDS = [
  'resolution',
  'duration',
  'loudness',
  'true_peak',
  'audio_format',
  'black',
  'freeze',
  'dead_air',
  'drift',
  'coverage',
] as const;
export type QaCheckId = (typeof QA_CHECK_IDS)[number];

export const QaCheckSchema = z.object({
  id: z.enum(QA_CHECK_IDS),
  passed: z.boolean(),
  /** The measured value, human-readable (also used in the alert). */
  value: z.string(),
  /** The pass rule the value was held to. */
  rule: z.string(),
  /** Seconds into the video where a time-based failure happens (frame grabs are taken there). */
  atSec: z.array(z.number()).default([]),
});
export type QaCheck = z.infer<typeof QaCheckSchema>;

export const QaArtifactSchema = z.object({
  passed: z.boolean(),
  checks: z.array(QaCheckSchema),
  videoSha256: z.string(),
  qaMs: z.number(),
  /** <jobDir>/qa when the attempt failed (frame grabs + contact.jpg), else null. */
  grabsDir: z.string().nullable(),
});
export type QaArtifact = z.infer<typeof QaArtifactSchema>;

/** D-17 retry classes: re-mix only, re-render then re-mix, or block (would need a paid re-voice). */
export type QaFailureClass = 'pass' | 'audio' | 'video' | 'block';

const AUDIO_CHECKS: ReadonlySet<QaCheckId> = new Set(['loudness', 'true_peak', 'audio_format']);
const BLOCK_CHECKS: ReadonlySet<QaCheckId> = new Set(['duration', 'dead_air']);

/**
 * D-17: duration or dead air → 'block' (narration content; fixing it needs a paid re-voice); any
 * video/caption failure (black, freeze, resolution, drift, coverage) → 'video' (re-render, then
 * re-mix); only loudness / true peak / audio format → 'audio' (re-mix). No failure → 'pass'.
 */
export function classifyQaFailures(checks: readonly Pick<QaCheck, 'id' | 'passed'>[]): QaFailureClass {
  const failed = checks.filter((c) => !c.passed).map((c) => c.id);
  if (failed.length === 0) return 'pass';
  if (failed.some((id) => BLOCK_CHECKS.has(id))) return 'block';
  if (failed.some((id) => !AUDIO_CHECKS.has(id))) return 'video';
  return 'audio';
}

export interface RunQaInput {
  jobDir: string;
  /** The video that would be uploaded (mixed, mastered). */
  videoPath: string;
  /** Voice-only render (dead air and drift are measured on the voice without the music bed). */
  voiceVideoPath: string;
  /** Captions as rendered (props.captions). */
  captions: readonly Caption[];
  /** The approved narration (scriptToNarration). */
  narration: string;
  /** The renderer's caption paging (RENDER_CAPTION_PAGING). */
  paging: CaptionPagingOptions;
  /** WR-03: captions are hidden while the title card shows the hook. */
  hiddenUntilMs: number;
  logger?: Logger;
}

const MAX_GRABS_PER_CHECK = 3;
const EOF_EPSILON_SEC = 0.05;
const r1 = (n: number): string => (Math.round(n * 10) / 10).toFixed(1);
const r2 = (n: number): string => (Math.round(n * 100) / 100).toFixed(2);

/**
 * VID-06 / D-18 (RESEARCH Pattern 7): every check on the video that would be uploaded. Pure measurement:
 * it never changes the video. On failure, frame grabs for time-based checks and a contact sheet are
 * written to <jobDir>/qa/ (D-17).
 */
export async function runQa(deps: Pick<Deps, 'config' | 'logger'>, input: RunQaInput): Promise<QaArtifact> {
  const qa = deps.config.qa;
  const log = input.logger ?? deps.logger;
  const t0 = performance.now();
  const checks: QaCheck[] = [];
  const add = (c: Omit<QaCheck, 'atSec'> & { atSec?: number[] }): void => {
    checks.push({ ...c, atSec: c.atSec ?? [] });
  };

  const lastCaptionEndSec = (input.captions.at(-1)?.endMs ?? 0) / 1000;

  // resolution / codec / frame rate / pixel format
  const p = await probe(input.videoPath);
  const fps = `${deps.config.render.fps}/1`;
  add({
    id: 'resolution',
    passed: p.width === 1080 && p.height === 1920 && p.videoCodec === 'h264' && p.frameRate === fps && p.pixFmt === 'yuv420p',
    value: `${p.width}x${p.height} ${p.videoCodec} ${p.frameRate} ${p.pixFmt}`,
    rule: `1080x1920 h264 ${fps} yuv420p`,
  });

  // duration
  const [minSec, maxSec] = qa.durationSec;
  const dur = p.durationSec ?? 0;
  add({ id: 'duration', passed: dur >= minSec && dur <= maxSec, value: `${r2(dur)} s`, rule: `${minSec}-${maxSec} s` });

  // loudness + true peak
  const loud = await measureLoudness(input.videoPath);
  add({
    id: 'loudness',
    passed: Number.isFinite(loud.integratedLufs) && Math.abs(loud.integratedLufs - qa.lufsTarget) <= qa.lufsTolerance,
    value: `${r1(loud.integratedLufs)} LUFS`,
    rule: `${qa.lufsTarget} +/- ${qa.lufsTolerance} LUFS`,
  });
  add({ id: 'true_peak', passed: loud.truePeakDb <= qa.maxTruePeakDb, value: `${r1(loud.truePeakDb)} dBTP`, rule: `<= ${qa.maxTruePeakDb} dBTP` });

  // stereo AAC 48 kHz
  add({
    id: 'audio_format',
    passed: p.audioCodec === 'aac' && p.channels === 2 && p.sampleRate === 48000,
    value: `${p.audioCodec} ${p.channels} ch ${p.sampleRate} Hz`,
    rule: 'aac 2 ch 48000 Hz',
  });

  // black + freeze (one decode pass)
  const det = await detectVideo(input.videoPath, { black: qa.black, freeze: qa.freeze });
  add({
    id: 'black',
    passed: det.black.length === 0,
    value: det.black.length === 0 ? 'none' : det.black.map((b) => `${r2(b.start)}-${b.end === null ? 'end' : r2(b.end)} s`).join(', '),
    rule: `no black >= ${qa.black.minSec} s (pix_th ${qa.black.pixTh})`,
    atSec: det.black.map((b) => b.start),
  });
  // Pitfall 2: a freeze that starts after the last caption ends is the end tail, not a defect.
  const badFreezes = det.freezes.filter((f) => f.start < lastCaptionEndSec);
  add({
    id: 'freeze',
    passed: badFreezes.length === 0,
    value: badFreezes.length === 0 ? `none before ${r2(lastCaptionEndSec)} s (${det.freezes.length} after)` : badFreezes.map((f) => `${r2(f.start)} s`).join(', '),
    rule: `no freeze >= ${qa.freeze.minSec} s starting before the last caption ends`,
    atSec: badFreezes.map((f) => f.start),
  });

  // dead air (voice only): long silences before the last caption ends. CR-01: each silence is clamped
  // to the speech window [start, min(end, lastCaptionEnd)], so a dropout that runs from mid-narration
  // to EOF is measured; only the tail after the last caption end is excluded.
  const long = await speechOnsets(input.voiceVideoPath, { noiseDb: qa.deadAir.noiseDb, minSilenceSec: qa.deadAir.maxSec });
  const gaps = long.silences
    .map((s) => ({ start: s.start, end: Math.min(s.end, lastCaptionEndSec) }))
    .filter((s) => s.start < lastCaptionEndSec && s.end - s.start > qa.deadAir.maxSec);
  // Short-silence pass (also the drift onsets): the lead silence before the first word.
  const short = await speechOnsets(input.voiceVideoPath, { noiseDb: qa.drift.noiseDb, minSilenceSec: qa.drift.minSilenceSec });
  const first = short.silences[0];
  const leadSec = first && first.start <= EOF_EPSILON_SEC ? first.end : 0;
  add({
    id: 'dead_air',
    passed: gaps.length === 0 && leadSec <= qa.deadAir.maxLeadSec,
    value: `lead ${r2(leadSec)} s; gaps ${gaps.length === 0 ? 'none' : gaps.map((g) => `${r2(g.start)}-${r2(g.end)} s`).join(', ')}`,
    rule: `no silence > ${qa.deadAir.maxSec} s (${qa.deadAir.noiseDb} dB) before the last caption ends; lead <= ${qa.deadAir.maxLeadSec} s`,
    atSec: [...(leadSec > qa.deadAir.maxLeadSec ? [0] : []), ...gaps.map((g) => g.start)],
  });

  // caption-audio drift
  const drift = onsetDrift(
    short.onsets.map((s) => s * 1000),
    input.captions,
  );
  const tail = short.silences.find((s) => s.end >= short.durationSec - EOF_EPSILON_SEC);
  const voiceEndSec = tail ? tail.start : short.durationSec;
  const endMs = Math.abs(lastCaptionEndSec - voiceEndSec) * 1000;
  const d = qa.drift;
  const driftRule = `median <= ${d.maxMedianMs} ms, p90 <= ${d.maxP90Ms} ms, |trend| <= ${d.maxTrendMs} ms (when >= ${d.minOnsets} onsets); |end| <= ${d.maxEndMs} ms (always)`;
  // CR-01: the end check (voice end vs last caption end) always decides, even with too few onsets.
  const endOk = endMs <= d.maxEndMs;
  if (drift.n < d.minOnsets) {
    log.warn(
      { stage: 'qa', onsets: drift.n, minOnsets: d.minOnsets },
      'too few speech onsets to measure caption drift; median/p90/trend checks skipped, only the end check ran',
    );
    add({ id: 'drift', passed: endOk, value: `insufficient onsets (${drift.n}), end ${Math.round(endMs)} ms`, rule: driftRule, atSec: endOk ? [] : [voiceEndSec] });
  } else {
    const ok = drift.medianAbsMs <= d.maxMedianMs && drift.p90AbsMs <= d.maxP90Ms && Math.abs(drift.trendMs) <= d.maxTrendMs && endOk;
    add({
      id: 'drift',
      passed: ok,
      value: `n ${drift.n}, median ${Math.round(drift.medianAbsMs)} ms, p90 ${Math.round(drift.p90AbsMs)} ms, trend ${Math.round(drift.trendMs)} ms, end ${Math.round(endMs)} ms`,
      rule: driftRule,
      atSec: ok ? [] : [voiceEndSec],
    });
  }

  // every-word caption coverage
  const cov = captionCoverage(input.narration, input.captions, input.paging, input.hiddenUntilMs);
  const covOk = cov.missing.length === 0 && cov.matched === cov.total && cov.visible === cov.total;
  add({
    id: 'coverage',
    passed: covOk,
    value: `${cov.visible}/${cov.total} visible, ${cov.matched} matched${cov.missing.length ? `; missing word ${cov.missing.slice(0, 10).join(', ')}` : ''}`,
    rule: '100% of narration words captioned and on screen while spoken',
    atSec: cov.missing
      .slice(0, MAX_GRABS_PER_CHECK)
      .map((i) => (input.captions[i]?.startMs ?? 0) / 1000),
  });

  const passed = checks.every((c) => c.passed);
  let grabsDir: string | null = null;
  if (!passed) {
    grabsDir = path.join(input.jobDir, 'qa');
    await mkdir(grabsDir, { recursive: true });
    const videoEnd = Math.max(0, dur - 0.1);
    for (const c of checks) {
      if (c.passed) continue;
      for (const sec of c.atSec.slice(0, MAX_GRABS_PER_CHECK)) {
        const at = Math.min(Math.max(0, sec), videoEnd);
        try {
          await grabFrame(input.videoPath, at, path.join(grabsDir, `grab-${c.id}-${r2(at)}.jpg`));
        } catch (e) {
          log.warn({ stage: 'qa', check: c.id, sec: at, error: (e as Error).message }, 'frame grab failed');
        }
      }
    }
    try {
      await contactSheet(input.videoPath, path.join(grabsDir, 'contact.jpg'));
    } catch (e) {
      log.warn({ stage: 'qa', error: (e as Error).message }, 'contact sheet failed');
    }
  }

  const qaMs = Math.round(performance.now() - t0);
  const failed = checks.filter((c) => !c.passed).map((c) => c.id);
  if (passed) log.info({ stage: 'qa', qaMs }, 'QA passed');
  else log.warn({ stage: 'qa', failed, grabsDir, qaMs }, 'QA failed');
  return { passed, checks, videoSha256: await sha256File(input.videoPath), qaMs, grabsDir };
}

/** Short alert text for the failed checks: "duration (95.10 s; rule 62-88 s), black (...)". */
export function describeQaFailures(q: Pick<QaArtifact, 'checks'>): string {
  return q.checks
    .filter((c) => !c.passed)
    .map((c) => `${c.id} (${c.value}; rule ${c.rule})`)
    .join(', ');
}
