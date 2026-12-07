import path from 'node:path';
import type { AudioMixConfig, MusicTrack } from '@eli5/core';
import { z } from 'zod';
import { measureLoudness, mixMusic, musicGainDb, probe } from '../audio/ffmpeg.js';
import type { Deps } from '../container.js';
import type { Logger } from '../logger.js';
import { sha256File, sha256Json } from '../orchestrator/checkpoint.js';

/** The published, music-mixed video (the render stage writes video.voice.mp4). */
export const MIXED_VIDEO_FILE = 'video.mp4';

export const MixArtifactSchema = z.object({
  videoPath: z.string(),
  videoSha256: z.string(),
  trackId: z.string().nullable(),
  attributionRequired: z.boolean(),
  creditLine: z.string().nullable(),
  gainDb: z.number().nullable(),
  voiceLufs: z.number().nullable(),
  integratedLufs: z.number(),
  truePeakDb: z.number(),
  passes: z.number().int(),
  mixMs: z.number(),
});
export type MixArtifact = z.infer<typeof MixArtifactSchema>;

/**
 * D-16: choose the bed for this job: long enough for the rendered video, seeded by the job id, never
 * the previous job's track (this job's own earlier pick is ignored, so a resume picks the same track).
 */
export async function chooseTrack(deps: Pick<Deps, 'music' | 'repo'>, jobId: string, voiceVideoPath: string): Promise<MusicTrack | null> {
  const durationSec = (await probe(voiceVideoPath)).durationSec;
  if (durationSec === null) throw new Error('could not probe the rendered video duration');
  return deps.music.pick({
    minDurationSec: durationSec,
    excludeTrackId: await deps.repo.variations.lastMusicTrackId(jobId),
    platform: 'youtube',
    seed: jobId,
  });
}

/** WR-04 input of the mix stage: a different render, mix setting, music provider or track re-mixes. */
export function mixInputSha(input: { videoSha: string; mix: AudioMixConfig; musicProvider: string; track: MusicTrack | null }): string {
  const t = input.track;
  return sha256Json({
    videoSha: input.videoSha,
    mix: input.mix,
    musicProvider: input.musicProvider,
    track: t && { id: t.id, file: t.file, startSec: t.startSec, loudnessLufs: t.loudnessLufs },
  });
}

export interface MixVideoInput {
  jobDir: string;
  jobId: string;
  /** Voice-only render. */
  voiceVideoPath: string;
  /** Narration WAV used as the voice input (null when the video has no narration). */
  narrationPath: string | null;
  /** Already picked by the caller (chooseTrack), so the choice feeds the stage's inputSha. */
  track: MusicTrack | null;
  logger: Logger;
  /** D-17 QA audio retry: added to audio.mix.limiterDb (e.g. -0.5). Default 0. */
  limiterOffsetDb?: number;
  /** Output file name inside jobDir (default video.mp4; QA retries write their own file). */
  outFile?: string;
}

const finite = (n: number): number | null => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);

/**
 * AUD-04 / D-16 / D-19: duck the bed about 17 dB under the voice, fade it, master to -14 LUFS with a
 * gentle limiter and write video.mp4 (video stream copied). With no usable track the voice is still
 * mastered and a warn alert is sent: music never blocks publishing (T-02-22). CR-01: a track that fails
 * to measure or mix falls back to a voice-only master (warn alert) instead of failing the job.
 */
export async function mixVideo(deps: Pick<Deps, 'config' | 'notifier' | 'repo'>, input: MixVideoInput): Promise<MixArtifact> {
  const { jobDir, jobId, voiceVideoPath, narrationPath, logger } = input;
  const limiterOffsetDb = input.limiterOffsetDb ?? 0;
  if (!Number.isFinite(limiterOffsetDb)) throw new RangeError(`invalid limiterOffsetDb ${limiterOffsetDb}`);
  const mixCfg = { ...deps.config.audio.mix, limiterDb: deps.config.audio.mix.limiterDb + limiterOffsetDb };
  const t0 = performance.now();
  const durationSec = (await probe(voiceVideoPath)).durationSec;
  if (durationSec === null) throw new Error('could not probe the rendered video duration');

  let voiceLufs: number | null = null;
  if (narrationPath) voiceLufs = finite((await measureLoudness(narrationPath)).integratedLufs);

  const outFile = input.outFile ?? MIXED_VIDEO_FILE;
  if (path.basename(outFile) !== outFile) throw new Error(`mix output must be a plain file name, got ${outFile}`);
  const out = path.join(jobDir, outFile);
  if (path.resolve(voiceVideoPath) === path.resolve(out)) throw new Error('the voice-only render must not be the mix output');
  const mixWith = (bed: { file: string; startSec: number; gainDb: number } | null) =>
    mixMusic({ video: voiceVideoPath, narration: narrationPath, track: bed, durationSec, mix: mixCfg, out });

  let track = input.track;
  let gainDb: number | null = null;
  let res: Awaited<ReturnType<typeof mixMusic>> | null = null;
  if (track) {
    try {
      const musicLufs = track.loudnessLufs ?? finite((await measureLoudness(track.filePath)).integratedLufs);
      // A silent narration has no level to sit under; use the target level instead.
      gainDb = musicGainDb(voiceLufs ?? mixCfg.targetLufs, musicLufs ?? mixCfg.targetLufs, mixCfg.musicUnderVoiceDb);
      res = await mixWith({ file: track.filePath, startSec: track.startSec, gainDb });
    } catch (e) {
      // CR-01: a broken track (unreadable, corrupt) must not fail the job; retry once voice-only.
      const message = `music bed ${track.id} failed (${(e as Error).message.slice(0, 300)}); published voice-only`;
      logger.warn({ stage: 'mix', trackId: track.id, error: (e as Error).message }, 'music mix failed; retrying voice-only');
      await deps.notifier.alert({ level: 'warn', stage: 'mix', jobId, message });
      track = null;
      gainDb = null;
    }
  } else {
    logger.warn({ stage: 'mix' }, 'no music track fits; publishing voice-only');
    await deps.notifier.alert({ level: 'warn', stage: 'mix', jobId, message: 'no music track fits; published voice-only' });
  }
  if (res === null) res = await mixWith(null);
  if (!res.withinTarget && narrationPath) {
    // WR-01 / WR-07: never ship an out-of-band master (loudness or true peak) silently.
    const message = `master ${res.integratedLufs.toFixed(1)} LUFS / ${res.truePeakDb.toFixed(1)} dBTP misses ${mixCfg.targetLufs} +/- ${mixCfg.lufsTolerance} LUFS, <= ${mixCfg.truePeakDb} dBTP after ${res.passes} passes`;
    logger.warn({ stage: 'mix', integratedLufs: res.integratedLufs, truePeakDb: res.truePeakDb, passes: res.passes }, message);
    await deps.notifier.alert({ level: 'warn', stage: 'mix', jobId, message });
  }
  await deps.repo.variations.setMusicTrack(jobId, track?.id ?? null);
  const mixMs = Math.round(performance.now() - t0);
  logger.info(
    { stage: 'mix', trackId: track?.id ?? null, gainDb, voiceLufs, integratedLufs: res.integratedLufs, truePeakDb: res.truePeakDb, passes: res.passes, mixMs },
    'mixed and mastered video',
  );
  return {
    videoPath: out,
    videoSha256: await sha256File(out),
    trackId: track?.id ?? null,
    attributionRequired: track?.attributionRequired ?? false,
    creditLine: track?.creditLine ?? null,
    gainDb,
    voiceLufs,
    integratedLufs: res.integratedLufs,
    truePeakDb: res.truePeakDb,
    passes: res.passes,
    mixMs,
  };
}
