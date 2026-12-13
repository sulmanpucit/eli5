import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RenderPropsSchema, RunSummarySchema, ScriptSchema } from '@eli5/core';
import type { Deps } from '../src/container.js';
import { openDb } from '../src/db/client.js';
import { createRepo } from '../src/db/repo.js';
import { measureLoudness } from '../src/audio/ffmpeg.js';
import { EXIT_CODES } from '../src/exit-codes.js';
import { SimulatedCrash, runPipeline } from '../src/orchestrator/run.js';
import { QA_CHECK_IDS, QaArtifactSchema, type QaArtifact } from '../src/stages/qa.js';
import { makeTestDeps, type TestDeps } from './helpers/deps.js';
import { probe } from './helpers/ffprobe.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], env: NodeJS.ProcessEnv): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('pnpm', ['eli5', ...args], { cwd: repoRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

/** Process plumbing the child (pnpm → tsx → node, Remotion's headless Chrome) may need. Nothing app-specific. */
const PASSTHROUGH = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TMPDIR',
  'TMP',
  'TEMP',
  'LANG',
  'LC_ALL',
  'TERM',
  'CI',
  'NODE_OPTIONS',
  'PNPM_HOME',
  'COREPACK_HOME',
  'XDG_CACHE_HOME',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
];

/**
 * WR-09: an allowlisted env, never `...process.env`, so no developer secret or provider override
 * reaches the "fake" run. ELI5_NO_DOTENV stops the CLI from refilling values from .env, and the
 * overlay is pinned to default.yaml so config/local.yaml is never merged in.
 */
function hermeticEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const k of PASSTHROUGH) if (process.env[k] !== undefined) env[k] = process.env[k];
  return { ...env, ELI5_NO_DOTENV: '1', ELI5_CONFIG_FILE: 'config/default.yaml', ...extra };
}

// FND-01: a fresh clone with zero API keys renders a 1080x1920 H.264/AAC MP4.
// RED at the end of Plan 01 (apps/pipeline/src/cli.ts does not exist yet); Plan 02 turns it GREEN.
describe('e2e: pnpm eli5 run with fakes', () => {
  let tmp: string;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-e2e-'));
  });

  afterAll(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  it(
    'renders a vertical MP4 and prints a RunSummary as the last stdout line',
    async () => {
      const env = hermeticEnv({
        ELI5_RUNS_DIR: path.join(tmp, 'runs'),
        DATABASE_URL: `file:${path.join(tmp, 'state.db')}`,
      });
      expect(Object.keys(env).filter((k) => /KEY|TOKEN|SECRET|PROVIDER/.test(k))).toEqual([]);

      const res = await runCli(['run'], env);
      expect(res.code, `stderr:\n${res.stderr.slice(-4000)}`).toBe(0);

      const lines = res.stdout.trim().split('\n').filter(Boolean);
      const summary = RunSummarySchema.parse(JSON.parse(lines.at(-1) ?? 'null'));
      // The default config ends at the fake publisher (Plan 03); 'rendered' stays acceptable.
      expect(['published', 'rendered']).toContain(summary.outcome);
      expect(summary.videoPath).toBeTruthy();
      expect(existsSync(summary.videoPath!)).toBe(true);

      const info = await probe(summary.videoPath!);
      expect(info.width).toBe(1080);
      expect(info.height).toBe(1920);
      expect(info.videoCodec).toBe('h264');
      expect(info.audioCodec).toBe('aac');
      // WR-10: the render runs at config.render.fps (default 30), taken from the props.
      expect(info.frameRate).toBe('30/1');

      // VID-02: one timed beat (Sequence) per script beat, tiling the whole video and every caption.
      const props = RenderPropsSchema.parse(JSON.parse(await readFile(path.join(path.dirname(summary.videoPath!), 'props.json'), 'utf8')));
      const script = ScriptSchema.parse(JSON.parse(await readFile(path.join(path.dirname(summary.videoPath!), 'script.t1.json'), 'utf8')));
      expect(props.fps).toBe(30);
      expect(props.beats.map((b) => b.id)).toEqual(script.beats.map((b) => b.id));
      expect(props.beats[0]!.startMs).toBe(0);
      for (let i = 1; i < props.beats.length; i++) expect(props.beats[i]!.startMs).toBe(props.beats[i - 1]!.endMs);
      expect(props.beats.at(-1)!.endMs).toBe(props.durationMs);
      expect(props.beats.at(-1)!.lastWord).toBe(props.captions.length - 1);
      // VID-02 / D-01: the fake script mixes lite-3D island beats and 2D labeled diagrams; the 3D canvas
      // scale comes from config.render.threeDpr (D-03).
      expect(props.beats.some((b) => b.renderer === '3d' && b.scene === 'title_card')).toBe(true);
      expect(props.beats.some((b) => b.scene === 'labeled_diagram' && (b.diagram?.items.length ?? 0) >= 2)).toBe(true);
      expect(props.threeDpr).toBe(0.75);
      // VID-03 / D-07: the fake script's cutaway beat (b5) shows a local transcoded clip in its frame card
      // for min(5 s, 60%) of the beat; the clip is a file in the job's public dir, never a URL.
      const b5 = props.beats.find((b) => b.id === 'b5')!;
      expect(b5.cutaway).not.toBeNull();
      expect(props.clips).toEqual({
        b5: { file: 'clips/b5.mp4', width: 720, height: 540, frame: 'window', label: b5.cutaway!.label, showMs: expect.any(Number) },
      });
      expect(props.clips.b5!.showMs).toBe(Math.floor(Math.min(5000, 0.6 * (b5.endMs - b5.startMs))));
      const clipInfo = await probe(path.join(path.dirname(summary.videoPath!), 'public', 'clips', 'b5.mp4'));
      expect([clipInfo.videoCodec, clipInfo.width, clipInfo.height, clipInfo.audioCodec]).toEqual(['h264', 720, 540, null]);
      expect(existsSync(path.join(path.dirname(summary.videoPath!), 'stock.json'))).toBe(true);
      // AUD-03 / D-08: the final video is 62-88 s (fake 220-word script, sped up by audio.speed.factor).
      expect(info.durationSec ?? 0).toBeGreaterThanOrEqual(62);
      expect(info.durationSec ?? 0).toBeLessThanOrEqual(88);

      // CONT-06: the job records its variation pick; the new lint stage ran before the fact-check.
      const jobDir = path.dirname(summary.videoPath!);
      expect(existsSync(path.join(jobDir, 'variation.t1.json'))).toBe(true);
      expect(existsSync(path.join(jobDir, 'lint.t1.json'))).toBe(true);
      expect(existsSync(path.join(jobDir, 'tts.t1.v1.json'))).toBe(true);
      expect(existsSync(path.join(jobDir, 'speed.t1.v1.json'))).toBe(true);
      // AUD-04: the voice-only master is kept next to the mixed, mastered video.mp4 that is published.
      expect(path.basename(summary.videoPath!)).toBe('video.mp4');
      expect(existsSync(path.join(jobDir, 'video.voice.mp4'))).toBe(true);
      expect(existsSync(path.join(jobDir, 'mix.json'))).toBe(true);
      // VID-05: the cover card is rendered next to the video (1080x1920 JPEG, at most 2 MiB).
      const cover = await probe(path.join(jobDir, 'cover.jpg'));
      expect([cover.width, cover.height]).toEqual([1080, 1920]);
      expect(statSync(path.join(jobDir, 'cover.jpg')).size).toBeLessThanOrEqual(2097152);
      expect(existsSync(path.join(jobDir, 'cover.json'))).toBe(true);
      const voiceInfo = await probe(path.join(jobDir, 'video.voice.mp4'));
      expect(Math.abs((voiceInfo.durationSec ?? 0) - (info.durationSec ?? 0))).toBeLessThan(0.2);
      expect(info.sampleRate).toBe(48000);
      const loud = await measureLoudness(summary.videoPath!);
      expect(Math.abs(loud.integratedLufs + 14)).toBeLessThanOrEqual(0.5);
      expect(loud.truePeakDb).toBeLessThanOrEqual(-1.0);
      const { db, close } = await openDb({ url: `file:${path.join(tmp, 'state.db')}` });
      try {
        const row = await createRepo(db).variations.get(summary.jobId);
        expect(row).not.toBeNull();
        expect(row!.structure).toMatch(/^[A-D]-/);
        expect(row!.musicTrackId).toBe('fake-bed');
        // D-11: attribution recorded for the clip used on the cutaway beat.
        const stockRows = await createRepo(db).stockClips.listForJob(summary.jobId);
        expect(stockRows.map((r) => [r.beatId, r.provider, r.query])).toEqual([['b5', 'fake', 'ocean waves beach']]);
        expect(stockRows[0]!.fileSha256).toMatch(/^[0-9a-f]{64}$/);
        // VID-05 / D-19: the fake publisher accepted the cover as the thumbnail.
        if (summary.outcome === 'published') expect((await createRepo(db).uploads.get(summary.jobId, 'youtube'))?.thumbnail).toBe('set');
      } finally {
        close();
      }

      // VID-06: the fake output passes every QA check before the (fake) upload.
      const qa = QaArtifactSchema.parse(JSON.parse(await readFile(path.join(jobDir, 'qa.json'), 'utf8')));
      expect(qa.checks.map((c) => c.id)).toEqual([...QA_CHECK_IDS]);
      expect(qa.checks.filter((c) => !c.passed)).toEqual([]);
      expect(qa.passed).toBe(true);
      expect(qa.grabsDir).toBeNull();
      expect(existsSync(path.join(jobDir, 'qa.r2.json'))).toBe(false);
    },
    300_000,
  );
});

/** VID-06 / D-17: the QA gate in front of the upload (in-process, fake adapters). */
describe('e2e: QA gate (VID-06, D-17)', () => {
  const QUESTION = 'Why does the moon change shape?';
  let t: TestDeps | undefined;
  afterAll(async () => {
    await t?.cleanup();
  });

  function spies(deps: Deps) {
    return {
      publish: vi.spyOn(deps.publishers.youtube, 'publish'),
      alert: vi.spyOn(deps.notifier, 'alert'),
      thumbnail: vi.spyOn(deps.publishers.youtube as Required<Deps['publishers']['youtube']>, 'setThumbnail'),
    };
  }

  it(
    'a duration failure blocks the upload (qa_failed, exit 3), keeps grabs, hands the topic back; a second failure parks it',
    async () => {
      t = await makeTestDeps({ config: (c) => void (c.qa.durationSec = [200, 300]) });
      const { deps } = t;
      const s = spies(deps);

      const first = await runPipeline(deps, { topicOverride: QUESTION });
      expect(first.outcome).toBe('qa_failed');
      expect(EXIT_CODES[first.outcome]).toBe(3);
      expect(first.uploads).toEqual([]);
      expect(s.publish).not.toHaveBeenCalled();
      expect((await deps.repo.jobs.get(first.jobId))?.status).toBe('qa_failed');
      const job = (await deps.repo.jobs.get(first.jobId))!;
      const topicId = job.topicId!;
      expect((await deps.repo.topics.get(topicId))?.status).toBe('new');
      expect(existsSync(path.join(job.dir, 'qa', 'contact.jpg'))).toBe(true);
      // Duration blocks immediately: no retry attempt (no paid or free re-run).
      expect(existsSync(path.join(job.dir, 'mix.r2.json'))).toBe(false);
      expect(existsSync(path.join(job.dir, 'qa.r2.json'))).toBe(false);
      const errors = s.alert.mock.calls.map((c) => c[0]).filter((e) => e.level === 'error' && e.stage === 'qa');
      expect(errors).toHaveLength(1);
      expect(errors[0]!.message).toContain('duration');
      expect(errors[0]!.message).toContain(path.join(job.dir, 'qa'));
      expect(errors[0]!.message).toContain('handed back (1/2 QA failures)');

      // T-03-07: resuming the job re-runs the (failed) QA instead of reusing it as a pass; still blocked.
      const qaRow = await deps.repo.stages.get(first.jobId, 'qa');
      await new Promise((r) => setTimeout(r, 5));
      const resumed = await runPipeline(deps, { jobId: first.jobId });
      expect(resumed.outcome).toBe('qa_failed');
      expect((await deps.repo.stages.get(first.jobId, 'qa'))?.finishedAt).not.toBe(qaRow?.finishedAt);
      expect(s.publish).not.toHaveBeenCalled();

      // A second qa_failed job on the same topic parks it.
      s.alert.mockClear();
      const second = await runPipeline(deps, { topicOverride: QUESTION });
      expect(second.jobId).not.toBe(first.jobId);
      expect(second.outcome).toBe('qa_failed');
      expect(s.publish).not.toHaveBeenCalled();
      expect(await deps.repo.topics.get(topicId)).toMatchObject({ status: 'rejected', rejectReason: 'qa_parked' });
      const parked = s.alert.mock.calls.map((c) => c[0]).filter((e) => e.level === 'error' && e.stage === 'qa');
      expect(parked).toHaveLength(1);
      expect(parked[0]!.message).toContain('parked after 2 QA failures');
    },
    600_000,
  );

  it(
    'an audio failure re-mixes once (mix.r2, qa.r2), then passes and uploads the retry video',
    async () => {
      await t?.cleanup();
      t = await makeTestDeps();
      const { deps } = t;
      const s = spies(deps);
      const hook = (stage: string, q: QaArtifact): QaArtifact => {
        if (stage !== 'qa') return q;
        const checks = q.checks.map((c) => (c.id === 'loudness' ? { ...c, passed: false, value: '-15.2 LUFS (test hook)' } : c));
        return { ...q, checks, passed: false };
      };
      const summary = await runPipeline(deps, { topicOverride: QUESTION, qaTestHook: hook });
      expect(summary.outcome).toBe('published');
      const job = (await deps.repo.jobs.get(summary.jobId))!;
      for (const stage of ['qa', 'mix.r2', 'qa.r2']) expect((await deps.repo.stages.get(job.id, stage))?.status).toBe('done');
      expect(await deps.repo.stages.get(job.id, 'render.r2')).toBeNull();
      expect(path.basename(summary.videoPath!)).toBe('video.r2.mp4');
      expect(s.publish).toHaveBeenCalledTimes(1);
      expect(s.publish.mock.calls[0]![0].videoPath).toBe(summary.videoPath);
      // D-11: the cutaway clip is credited once in the description (no on-screen credit).
      const description = s.publish.mock.calls[0]![0].metadata.description;
      expect(description.split('\n').filter((l) => l.startsWith('Footage: '))).toEqual(['Footage: ELI5 test pattern (test clip)']);
      // VID-05: the cover became the (fake) thumbnail after the upload; its status is on the upload row.
      expect(s.thumbnail).toHaveBeenCalledTimes(1);
      expect(s.thumbnail.mock.calls[0]).toEqual([`fake_${job.id}`, path.join(job.dir, 'cover.jpg')]);
      expect((await deps.repo.uploads.get(job.id, 'youtube'))?.thumbnail).toBe('set');
      expect(summary.uploads[0]?.status).toBe('posted');
      const first = QaArtifactSchema.parse(JSON.parse(await readFile(path.join(job.dir, 'qa.json'), 'utf8')));
      const retry = QaArtifactSchema.parse(JSON.parse(await readFile(path.join(job.dir, 'qa.r2.json'), 'utf8')));
      expect(first.passed).toBe(false);
      expect(retry.passed).toBe(true);
      expect(retry.checks.map((c) => c.id)).toEqual([...QA_CHECK_IDS]);
    },
    600_000,
  );

  it(
    'a crash after each QA retry stage resumes without repeating finished stages',
    async () => {
      await t?.cleanup();
      t = await makeTestDeps();
      const { deps } = t;
      const hook = (stage: string, q: QaArtifact): QaArtifact => {
        if (stage !== 'qa') return q;
        return { ...q, passed: false, checks: q.checks.map((c) => (c.id === 'black' ? { ...c, passed: false, value: 'test hook' } : c)) };
      };
      await expect(runPipeline(deps, { topicOverride: QUESTION, qaTestHook: hook, crashAfter: 'qa' })).rejects.toBeInstanceOf(SimulatedCrash);
      // The job is 'rendered' after the render stage; it is resumed explicitly by id here (a no-jobId run would also resume it, WR-01).
      const jobId = await latestJobId(deps);
      const renderRow = await deps.repo.stages.get(jobId, 'render');
      for (const crashAfter of ['render.r2', 'mix.r2', 'qa.r2']) {
        await expect(runPipeline(deps, { jobId, qaTestHook: hook, crashAfter })).rejects.toBeInstanceOf(SimulatedCrash);
        expect((await deps.repo.stages.get(jobId, crashAfter))?.status).toBe('done');
      }
      const r2Row = await deps.repo.stages.get(jobId, 'render.r2');
      const summary = await runPipeline(deps, { jobId, qaTestHook: hook });
      // Finished renders were reused, not repeated.
      expect((await deps.repo.stages.get(jobId, 'render'))?.finishedAt).toBe(renderRow?.finishedAt);
      expect((await deps.repo.stages.get(jobId, 'render.r2'))?.finishedAt).toBe(r2Row?.finishedAt);
      expect(summary.outcome).toBe('published');
      expect(path.basename(summary.videoPath!)).toBe('video.r2.mp4');
      const job = (await deps.repo.jobs.get(jobId))!;
      expect(existsSync(path.join(job.dir, 'video.voice.r2.mp4'))).toBe(true);
    },
    600_000,
  );
});

async function latestJobId(deps: Deps): Promise<string> {
  const rows = await deps.repo.variations.recent(1);
  return rows[0]!.jobId;
}
