import { existsSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig } from './config.js';
import { buildContainer } from './container.js';
import { MIGRATIONS_FOLDER, openDb } from './db/client.js';
import { MigrationBlockedError, findRunningJobsRaw, pendingMigrations } from './db/preflight.js';
import { AbandonRefusedError, abandonJob } from './db/abandon.js';
import { EXIT_CODES } from './exit-codes.js';
import { createLogger } from './logger.js';
import { runPipeline } from './orchestrator/run.js';
import { isDryRun, isKillSwitchOn } from './orchestrator/switches.js';
import { findRepoRoot } from './repo-root.js';
import { createRepo } from './db/repo.js';
import { readSeeds } from './adapters/topics/seed-file.js';
import { loadJargon } from './adapters/llm/prompts.js';
import { checkSeeds } from './seeds-check.js';
import { requireGoogleOAuthClient, runYoutubeOAuth } from './oauth/youtube-helper.js';
import { loadEncryptionKey } from './security/crypto.js';
import { createTokenStore } from './security/token-store.js';
import { scanMusic } from './music-scan.js';
import { makeVoiceSamples, parseEngines, parseFactors } from './voice-sample.js';
import { parseFrame, stockSearch } from './stock-search.js';
import { runBench, type BenchStock } from './bench.js';
import { formatTelegram, telegramFromEnv } from './adapters/notify/telegram.js';
import { JOB_ID_RE, youtubeFind, youtubeRecent } from './youtube-find.js';
import { createCompositeNotifier } from './adapters/notify/composite.js';
import { createConsoleNotifier } from './adapters/notify/console.js';
import { planRun, runSlot } from './ops/publish-run.js';
import { parseLogLast, runLogCommand } from './ops/video-log.js';
import { acquireLock, releaseLock } from './ops/lock.js';
import { UploadRetryRefusedError, collectPendingUploads, publishUpload } from './stages/publish-upload.js';
import { runHeartbeat } from './ops/heartbeat.js';
import { writeDump } from './ops/dump.js';
import { runTokenCheck } from './ops/token-health.js';

const USAGE = `Usage: pnpm eli5 <command> [options]

Commands:
  run [--topic "<question>"] [--job <id>] [--dry-run]
                               Produce one video (fake adapters by default). Resumes the
                               latest unfinished job, or the job given by --job.
                               --dry-run renders but never publishes.
  db migrate [--force]         Apply pending database migrations and exit. Refuses (exit 1) while a
                               job is still running; finish it or run \`job abandon <id>\` first. --force skips
                               that check (not recommended).
  job abandon <id>             WR-13: mark a running, rendered or needs_attention job failed ('abandoned')
                               and hand its topic back if still in progress. Refuses an 'uploading' or
                               'posted' upload. Works while a migration is pending (never migrates).
  db status                    Read-only preflight: print pending migration tags and running job ids
                               as JSON. Never migrates.
  seeds check [--llm]          Report duplicate / near-duplicate seed pairs, safety prefilter hits
                               and kid-directed wording in seeds/seeds.json as JSON. Offline;
                               --llm also asks the configured LLM about near-duplicate pairs.
  voice-sample --input <audio> [--factors 1.00,1.05,1.07] [--engines atempo,rubberband] [--out <dir>]
                               D-05: write labelled sped-up samples (chris-<engine>-<factor>.wav) of an
                               existing narration. Offline, no paid call. Engines missing from the local
                               ffmpeg are listed as skipped with their filter string.
  music scan                   D-15: measure duration and loudness of music/*.mp3|*.m4a|*.wav and merge
                               them into music/manifest.json (new files get YouTube Audio Library
                               defaults; owner-edited fields are kept). Offline.
  stock search --query "<words>" [--frame phone|window|polaroid]
                               VID-03: search the configured stock sources (stock.provider fake by
                               default; real = Pexels then Pixabay, needs PEXELS_API_KEY and
                               PIXABAY_API_KEY) and print the ranked candidates as JSON. Never downloads.
  bench --fixture <dir> --out <dir> [--stock fixture|live] [--seed <s>]
                               D-05: render the committed real-run fixture (recorded narration and word
                               timings) through props, render, cover, mix and QA with no LLM, TTS or
                               paid call, in a throw-away DB. Writes bench.json and bench.md; exits 1
                               when the render takes over 30 min or QA fails. --stock live searches the
                               real stock sources (needs the stock keys) instead of the fixture clip.
  oauth youtube                One-time, host-only YouTube authorization (loopback + PKCE).
                               Needs GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET and
                               TOKEN_ENC_KEY. Stores the encrypted refresh token in the DB.
  notify test [--message "<text>"]  D-13: send one Telegram test message using TELEGRAM_BOT_TOKEN and
                               TELEGRAM_CHAT_ID; prints {telegram, ok}. Exit 1 when Telegram is
                               configured but the send failed.
  youtube find --job <id>      D-02: read-only; lists the channel's recent uploads (channels/playlistItems/
                               videos.list, ~3 quota units) and reports whether the job's video (tag
                               eli5job-<id> or the description marker) is there: {jobId, found, remoteId, ...}.
  youtube recent [--last N]    read-only; lists the channel's recent uploads (channels/playlistItems/
                               videos.list, ~3 quota units): id, privacy, publishAt and job tag of the
                               newest N (1-100, default 20). Shows whether private uploads are visible.
  slot plan [--slot auto|<i>] [--trigger "<cron>"] [--json]
                               OPS-01: cheap, no adapters or paid calls. Resolves the slot this tick serves
                               (D-07: slotsUtc, a run up to schedule.leadMinutes early serves it; D-11 catch-up
                               window), updates the ramp (D-09/D-10, alerts on change), records a pipeline_runs
                               row and prints {action: run|skip, reason, slot, rampLevel, killSwitch, runId}.
  publish [--slot auto|<i>] [--trigger "<cron>"] [--pending-dir <dir>]
                               OPS-01/OPS-02: take the pipeline lease (WR-02), serve the due slot (default auto)
                               and publish; a public config schedules it with publishAt = go-live (D-08). An
                               inactive slot (D-09) or a filled slot exits 0 before any paid call; a failed
                               catch-up marks the slot skipped and alerts (D-11, no backlog). Prints
                               {action, reason, slot, rampLevel, killSwitch, run} as the last line; exit code
                               follows run.outcome (0 when skipped). --slot <i> runs today's slot i now.
                               D-16: first finishes the pending uploads of the last 48 h once (check-first,
                               never re-rendered); --pending-dir holds their downloaded <jobId>/video.mp4.
  upload pending [--job <id>] [--json]
                               D-16: no adapters. Moves upload_pending jobs older than reconcile.lookbackHours
                               (48) to needs_attention (one alert each), then prints the pending uploads a
                               scheduled run finishes first as JSON [{jobId, status, artifactRunId,
                               artifactName}]; with --job, that job's record whatever its status.
  upload retry --job <id> --video <mp4> [--cover <jpg>]
                               D-16 / OPS-05: publish an already-rendered video without re-rendering, using the
                               title/description/tags from video_log. Refused (exit 1) unless the job is
                               upload_pending, failed or needs_attention and the file's sha256 matches the
                               logged one. Takes the pipeline lease and checks YouTube first (D-01..D-05), so
                               nothing is double-posted. Prints {outcome, jobId, via, upload} as the last line.
  heartbeat                    OPS-04 / D-15: read-only check of the state DB (no adapters, never migrates). Alerts
                               once (Telegram) when nothing was published or scheduled for heartbeat.silenceHours
                               (24) while publishing is on, or when no plan/publish/catch-up run happened for
                               heartbeat.maxRunGapHours (14); repeats at most every throttleHours (6). Records a
                               'heartbeat' run and prints {alert, reasons, suppressed, ...}. Exit 1 only when
                               the DB cannot be read.
  token check                  OPS-07 / D-17: force-refresh the stored YouTube grant and call channels.list(mine)
                               (1 quota unit). A rotated token is saved encrypted. On any failure (revoked grant,
                               missing token, wrong or missing TOKEN_ENC_KEY) sends one Telegram alert with the
                               re-auth command and exits 1; success only logs. Skipped (exit 0) when
                               publisher.youtube.provider is fake. Prints {ok, accountId, channelId, refreshed}.
  db dump --out <file.sql.gz>  OPS-08 / D-18: gzip SQL dump of the whole state DB (schema and rows, including
                               __drizzle_migrations), file mode 0600. Never migrates; prints {tables, rows,
                               bytes, out} without the DB URL. Restore steps: docs/SETUP.md "Backups and restore".
  log [--last N] [--json]  D-19: per-video metadata log (topic, hook, template, voice, theme, duration, fact-check, cost, post ids).
                               Read-only; newest first, N from 1 to 200 (default 10). --json prints the rows
                               with their uploads (post id, URL, visibility, publishAt).
`;


async function main(argv: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      topic: { type: 'string' },
      job: { type: 'string' },
      'dry-run': { type: 'boolean' },
      llm: { type: 'boolean' },
      input: { type: 'string' },
      factors: { type: 'string' },
      engines: { type: 'string' },
      out: { type: 'string' },
      force: { type: 'boolean' },
      query: { type: 'string' },
      frame: { type: 'string' },
      fixture: { type: 'string' },
      stock: { type: 'string' },
      seed: { type: 'string' },
      message: { type: 'string' },
      last: { type: 'string' },
      slot: { type: 'string' },
      trigger: { type: 'string' },
      json: { type: 'boolean' },
      video: { type: 'string' },
      cover: { type: 'string' },
      'pending-dir': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, sub, arg] = positionals;
  const isRun = command === 'run' && sub === undefined;
  const isMigrate = command === 'db' && sub === 'migrate';
  const isDbStatus = command === 'db' && sub === 'status';
  const isOauthYoutube = command === 'oauth' && sub === 'youtube';
  const isSeedsCheck = command === 'seeds' && sub === 'check';
  const isVoiceSample = command === 'voice-sample' && sub === undefined;
  const isMusicScan = command === 'music' && sub === 'scan';
  const isStockSearch = command === 'stock' && sub === 'search';
  const isBench = command === 'bench' && sub === undefined;
  const isJobAbandon = command === 'job' && sub === 'abandon';
  const isNotifyTest = command === 'notify' && sub === 'test';
  const isYoutubeFind = command === 'youtube' && sub === 'find';
  const isYoutubeRecent = command === 'youtube' && sub === 'recent';
  const isSlotPlan = command === 'slot' && sub === 'plan';
  const isPublish = command === 'publish' && sub === undefined;
  const isLog = command === 'log' && sub === undefined;
  const isUploadPending = command === 'upload' && sub === 'pending';
  const isUploadRetry = command === 'upload' && sub === 'retry';
  const isHeartbeat = command === 'heartbeat' && sub === undefined;
  const isDbDump = command === 'db' && sub === 'dump';
  const isTokenCheck = command === 'token' && sub === 'check';
  if (
    values.help ||
    (!isRun &&
      !isMigrate &&
      !isDbStatus &&
      !isOauthYoutube &&
      !isSeedsCheck &&
      !isVoiceSample &&
      !isMusicScan &&
      !isStockSearch &&
      !isBench &&
      !isJobAbandon &&
      !isNotifyTest &&
      !isYoutubeFind &&
      !isYoutubeRecent &&
      !isSlotPlan &&
      !isPublish &&
      !isLog &&
      !isUploadPending &&
      !isUploadRetry &&
      !isHeartbeat &&
      !isDbDump &&
      !isTokenCheck)
  ) {
    process.stderr.write(USAGE);
    return values.help ? 0 : 64;
  }

  // D-19: validate --last before loading config or opening the DB.
  const logLast = isLog ? parseLogLast(values.last) : null;
  if (isLog && logLast === null) {
    process.stderr.write('log --last must be an integer from 1 to 200\n');
    return 64;
  }

  // T-04-03-05: validate youtube arguments before loading config or touching the API.
  let youtubeLast = 20;
  if (isYoutubeFind && (values.job === undefined || !JOB_ID_RE.test(values.job))) {
    process.stderr.write('youtube find needs --job <id> matching ^j_\\d{14}_[0-9a-f]{6}$\n');
    return 64;
  }
  if (isYoutubeRecent && values.last !== undefined) {
    youtubeLast = /^\d+$/.test(values.last) ? Number.parseInt(values.last, 10) : Number.NaN;
    if (!Number.isInteger(youtubeLast) || youtubeLast < 1 || youtubeLast > 100) {
      process.stderr.write('youtube recent --last must be an integer from 1 to 100\n');
      return 64;
    }
  }

  // D-16 / T-04-08-02: validate the job id and the video path before loading config or touching the API.
  if (isUploadPending && values.job !== undefined && !JOB_ID_RE.test(values.job)) {
    process.stderr.write('upload pending --job must match ^j_\\d{14}_[0-9a-f]{6}$\n');
    return 64;
  }
  if (isUploadRetry) {
    if (values.job === undefined || !JOB_ID_RE.test(values.job)) {
      process.stderr.write('upload retry needs --job <id> matching ^j_\\d{14}_[0-9a-f]{6}$\n');
      return 64;
    }
    if (!values.video || !existsSync(values.video) || !statSync(values.video).isFile()) {
      process.stderr.write('upload retry needs --video <path> of an existing file\n');
      return 64;
    }
  }

  if (isDbDump && (values.out === undefined || values.out.trim() === '')) {
    process.stderr.write('db dump needs --out <file.sql.gz>\n');
    return 64;
  }

  // T-04-05-04: --slot is 'auto' or a small integer (range checked against schedule.slotsUtc after config
  // loads); --trigger is only logged and stored (capped at 40 chars), never used in a shell.
  const slotArg = values.slot ?? 'auto';
  if ((isSlotPlan || isPublish) && slotArg !== 'auto' && !/^\d{1,2}$/.test(slotArg)) {
    process.stderr.write('--slot must be auto or a slot index (0, 1, ...)\n');
    return 64;
  }
  if ((isSlotPlan || isPublish) && values.trigger !== undefined && values.trigger.length > 40) {
    process.stderr.write('--trigger must be at most 40 characters\n');
    return 64;
  }

  if (isVoiceSample) {
    if (!values.input) {
      process.stderr.write('voice-sample needs --input <audio file>\n');
      return 64;
    }
    const report = await makeVoiceSamples({
      input: path.resolve(values.input),
      factors: parseFactors(values.factors ?? '1.00,1.05,1.07'),
      engines: parseEngines(values.engines ?? 'atempo,rubberband'),
      outDir: path.resolve(values.out ?? path.join(os.homedir(), 'Desktop', 'TinyBigQuestions-speed-samples')),
    });
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    return 0;
  }

  const root = findRepoRoot();
  const config = loadConfig({ root });
  const logger = createLogger();

  let explicitIndex: number | undefined;
  if ((isSlotPlan || isPublish) && slotArg !== 'auto') {
    explicitIndex = Number.parseInt(slotArg, 10);
    if (explicitIndex >= config.schedule.slotsUtc.length) {
      process.stderr.write(`--slot must be auto or 0..${config.schedule.slotsUtc.length - 1}\n`);
      return 64;
    }
  }

  if (isSlotPlan) {
    // OPS-01: no adapters (the cheap CI plan job needs only the DB and Telegram secrets). PlanReport is the
    // LAST stdout line (--json is accepted for clarity; the output is always JSON).
    const { db, close } = await openDb(config.db);
    try {
      const notifier = createCompositeNotifier(createConsoleNotifier(logger), telegramFromEnv(process.env, logger));
      const report = await planRun(
        { repo: createRepo(db), config, env: process.env, logger, notifier },
        { now: new Date(), ...(explicitIndex !== undefined ? { explicitIndex } : {}), trigger: values.trigger ?? null },
      );
      process.stdout.write(JSON.stringify(report) + '\n');
      return 0;
    } finally {
      close();
    }
  }

  if (isHeartbeat) {
    // OPS-04 / D-15: raw libSQL, no container or adapters; a DB error propagates (exit 1).
    const notifier = createCompositeNotifier(createConsoleNotifier(logger), telegramFromEnv(process.env, logger));
    const report = await runHeartbeat({ db: config.db, config, env: process.env, notifier, now: new Date() });
    process.stdout.write(JSON.stringify(report) + '\n');
    return 0;
  }

  if (isTokenCheck) {
    // OPS-07 / D-17: no container (no content adapters); every failure, including an unreachable DB, alerts
    // and exits 1. The report is the LAST stdout line and carries ids only (T-04-09-02).
    const notifier = createCompositeNotifier(createConsoleNotifier(logger), telegramFromEnv(process.env, logger));
    const result = await runTokenCheck({
      config,
      env: process.env,
      logger,
      notifier,
      makeStore: async (key) => {
        const { db, close } = await openDb(config.db);
        return { store: createTokenStore({ repo: createRepo(db), key, logger }), close };
      },
    });
    process.stdout.write(JSON.stringify(result.report) + '\n');
    return result.exitCode;
  }

  if (isDbDump) {
    // OPS-08 / D-18: raw libSQL, never migrates; prints counts and the output path only (T-04-09-01).
    const r = await writeDump(config.db, values.out as string);
    process.stdout.write(JSON.stringify(r) + '\n');
    return 0;
  }

  if (isLog) {
    // D-19: read-only listing, no adapters. Prints content metadata, costs and post ids only (T-04-07-03).
    const { db, close } = await openDb(config.db);
    try {
      const out = await runLogCommand(createRepo(db), { last: logLast as number, json: values.json ?? false });
      process.stdout.write(out + '\n');
      return 0;
    } finally {
      close();
    }
  }

  if (isUploadPending) {
    // D-16: no adapters (the retry workflow's Locate step needs only the DB and Telegram secrets).
    const { db, close } = await openDb(config.db);
    try {
      const repo = createRepo(db);
      const notifier = createCompositeNotifier(createConsoleNotifier(logger), telegramFromEnv(process.env, logger));
      const pending = await collectPendingUploads({ repo, config, notifier, logger }, new Date());
      if (values.job !== undefined) {
        const job = await repo.jobs.get(values.job);
        if (!job) {
          process.stderr.write(`eli5: no job with id ${values.job}\n`);
          return 1;
        }
        process.stdout.write(JSON.stringify({ jobId: job.id, status: job.status, artifactRunId: job.artifactRunId, artifactName: job.artifactName }) + '\n');
        return 0;
      }
      process.stdout.write(JSON.stringify(pending) + '\n');
      return 0;
    } finally {
      close();
    }
  }

  if (isUploadRetry) {
    const jobId = values.job as string;
    const deps = await buildContainer({ config, logger, env: process.env });
    // GITHUB_RUN_ID is set by Actions itself (not an owner setting, so not in .env.example).
    const { GITHUB_RUN_ID: ghaRunId } = process.env;
    const holder = ghaRunId ? `gha-${ghaRunId}` : `host-${process.pid}`;
    try {
      // WR-02 / T-04-08-03: never race a scheduled run (or another retry) on the same job.
      if (!(await acquireLock(deps.repo, holder, new Date(), config.schedule.lockTtlMinutes * 60_000))) {
        process.stderr.write('eli5: pipeline lock held by another run; try again when it finishes\n');
        return 1;
      }
      try {
        const result = await publishUpload(deps, {
          jobId,
          videoPath: path.resolve(values.video as string),
          coverPath: values.cover ? path.resolve(values.cover) : null,
          logger,
        });
        // The result is always the LAST stdout line.
        process.stdout.write(JSON.stringify(result) + '\n');
        return EXIT_CODES[result.outcome];
      } catch (e) {
        if (e instanceof UploadRetryRefusedError) {
          process.stderr.write(`eli5: upload retry refused: ${e.message}\n`);
          return 1;
        }
        throw e;
      } finally {
        await releaseLock(deps.repo, holder).catch(() => undefined);
      }
    } finally {
      deps.closeDb();
    }
  }

  if (isPublish) {
    logger.info({ slot: slotArg, trigger: values.trigger ?? null, killSwitch: isKillSwitchOn(config, process.env) }, 'eli5 publish starting');
    const deps = await buildContainer({ config, logger, env: process.env });
    let result;
    try {
      // D-16: downloaded artifacts of pending uploads (<dir>/<jobId>/video.mp4); repo-relative or absolute,
      // ignored when the directory does not exist (pending uploads are then reconciled only).
      const pendingDirArg = values['pending-dir'];
      const pendingDir = pendingDirArg ? path.resolve(root, pendingDirArg) : null;
      result = await runSlot(deps, {
        now: () => new Date(),
        ...(explicitIndex !== undefined ? { explicitIndex } : {}),
        trigger: values.trigger ?? null,
        pendingDir: pendingDir && existsSync(pendingDir) ? pendingDir : null,
      });
    } finally {
      deps.closeDb();
    }
    // The SlotRunSummary is always the LAST stdout line.
    process.stdout.write(JSON.stringify(result) + '\n');
    return result.run ? EXIT_CODES[result.run.outcome] : 0;
  }

  if (isNotifyTest) {
    // D-13: no DB. Prints only {telegram, ok, status?, description?}; the token never reaches stdout.
    const telegram = telegramFromEnv(process.env, logger);
    if (!telegram) {
      process.stdout.write(JSON.stringify({ telegram: false, ok: false, hint: 'set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID' }) + '\n');
      return 0;
    }
    const message = values.message ?? `Test alert from eli5 (${config.channel.name})`;
    const res = await telegram.send(formatTelegram({ level: 'info', kind: 'info', stage: 'notify test', message }, process.env));
    process.stdout.write(JSON.stringify({ telegram: true, ...res }) + '\n');
    return res.ok ? 0 : 1;
  }

  if (isJobAbandon) {
    // WR-13: raw libSQL, never openDb or the migrator, so it works while a migration is pending.
    // Prints job id, statuses and topic id only (never the DB URL or token, T-03-17-05).
    if (!arg) {
      process.stderr.write('job abandon needs a job id\n');
      return 64;
    }
    try {
      const r = await abandonJob(config.db, arg);
      process.stdout.write(JSON.stringify({ abandoned: true, ...r }) + '\n');
      return 0;
    } catch (e) {
      if (e instanceof AbandonRefusedError) {
        process.stderr.write(`eli5: ${e.message}\n`);
        return 1;
      }
      throw e;
    }
  }

  if (isMusicScan) {
    const report = await scanMusic({ musicDir: config.paths.musicDir, manifestFile: config.music.manifest });
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    return 0;
  }

  if (isBench) {
    if (!values.fixture || !values.out) {
      process.stderr.write('bench needs --fixture <dir> and --out <dir>\n');
      return 64;
    }
    const stock = values.stock ?? 'fixture';
    if (stock !== 'fixture' && stock !== 'live') {
      process.stderr.write('bench --stock must be fixture or live\n');
      return 64;
    }
    const result = await runBench({
      fixtureDir: path.resolve(values.fixture),
      outDir: path.resolve(values.out),
      stock: stock as BenchStock,
      ...(values.seed !== undefined ? { styleSeed: values.seed } : {}),
      config,
      logger,
      env: process.env,
    });
    const r = result.report;
    process.stdout.write(
      JSON.stringify({ passed: r.passed, qaPassed: r.qa.passed, withinBudget: r.withinBudget, bundleMs: r.bundleMs, renderMs: r.renderMs, frames: r.frames, sPerFrame: r.sPerFrame, outDir: result.outDir }) + '\n',
    );
    return result.exitCode;
  }

  if (isStockSearch) {
    if (!values.query || values.query.trim() === '') {
      process.stderr.write('stock search needs --query "<words>"\n');
      return 64;
    }
    const frame = parseFrame(values.frame);
    const deps = await buildContainer({ config, logger, env: process.env });
    try {
      const report = await stockSearch(deps.stock, {
        query: values.query,
        frame,
        needSec: config.stock.maxCutawaySec,
        maxBytes: config.stock.maxDownloadBytes,
      });
      process.stdout.write(JSON.stringify(report, null, 2) + '\n');
      return report.candidates.length > 0 || report.errors.length === 0 ? 0 : 1;
    } finally {
      deps.closeDb();
    }
  }

  if (isYoutubeFind || isYoutubeRecent) {
    // Read-only diagnostics (research Open Question 1): never uploads; prints ids, privacy and job tags only.
    const deps = await buildContainer({ config, logger, env: process.env });
    try {
      const youtube = deps.publishers.youtube;
      const report = isYoutubeFind ? await youtubeFind(youtube, values.job as string) : await youtubeRecent(youtube, youtubeLast);
      process.stdout.write(JSON.stringify(report, null, 2) + '\n');
      return 0;
    } finally {
      deps.closeDb();
    }
  }

  if (isOauthYoutube) {
    // Fail fast on missing secrets before opening anything.
    requireGoogleOAuthClient(process.env);
    const key = loadEncryptionKey(process.env);
    const { db, close } = await openDb(config.db);
    try {
      const tokenStore = createTokenStore({ repo: createRepo(db), key, logger });
      await runYoutubeOAuth({ env: process.env, tokenStore, logger });
    } finally {
      close();
    }
    return 0;
  }

  if (isSeedsCheck) {
    const seeds = await readSeeds(config.paths.seedsFile);
    const jargon = loadJargon(config.paths.promptsDir);
    let report;
    if (values.llm) {
      // Real LLM only when llm.provider is configured; the fake one answers "different".
      const deps = await buildContainer({ config, logger, env: process.env });
      try {
        report = await checkSeeds({ seeds, jargon, grey: config.topics.dedupe.grey, llm: deps.llm });
      } finally {
        deps.closeDb();
      }
    } else {
      report = await checkSeeds({ seeds, jargon, grey: config.topics.dedupe.grey });
    }
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    return 0;
  }

  if (isDbStatus) {
    // Read-only preflight (no migrator, nothing written): pending migration tags and running job ids.
    const pending = await pendingMigrations(config.db, MIGRATIONS_FOLDER);
    const runningJobs = await findRunningJobsRaw(config.db);
    process.stdout.write(JSON.stringify({ pending, runningJobs, safeToMigrate: runningJobs.length === 0 }) + '\n');
    return 0;
  }

  if (isMigrate) {
    // Pitfall 6 / T-03-06: never migrate under an in-flight job unless --force. Read-only preflight
    // (no migrator); prints job ids and tags only, never the DB URL or token.
    const force = values.force ?? false;
    const pending = await pendingMigrations(config.db, MIGRATIONS_FOLDER);
    if (pending.length > 0 && !force) {
      const running = await findRunningJobsRaw(config.db);
      if (running.length > 0) {
        process.stderr.write(`eli5: ${new MigrationBlockedError(running, pending).message} (or pass --force)\n`);
        return 1;
      }
    }
    // openDb always applies pending migrations.
    const { close } = await openDb(config.db, { force });
    close();
    process.stdout.write(JSON.stringify({ migrated: true }) + '\n');
    return 0;
  }

  logger.info(
    {
      channel: config.channel.name,
      providers: {
        topics: config.topics.provider,
        llm: config.llm.provider,
        tts: config.tts.provider,
        music: config.music.provider,
        stock: config.stock.provider,
        'publisher.youtube': config.publisher.youtube.provider,
      },
      dryRun: isDryRun(config, process.env, values['dry-run'] ?? false),
      allowFakeContent: config.pipeline.allowFakeContent,
      killSwitch: isKillSwitchOn(config, process.env),
      runsDir: config.paths.runsDir,
    },
    'eli5 run starting',
  );

  const deps = await buildContainer({ config, logger, env: process.env });
  let summary;
  try {
    summary = await runPipeline(deps, {
      topicOverride: values.topic ?? null,
      jobId: values.job ?? null,
      dryRun: values['dry-run'] ?? false,
    });
  } finally {
    deps.closeDb();
  }
  logger.info({ outcome: summary.outcome, jobId: summary.jobId, timings: summary.timings }, 'eli5 run finished');
  // The RunSummary is always the LAST stdout line.
  process.stdout.write(JSON.stringify(summary) + '\n');
  return EXIT_CODES[summary.outcome];
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    // T-01-02: message and error class only (no stack payloads, headers or config values).
    const e = err instanceof Error ? err : new Error(String(err));
    process.stderr.write(`eli5: ${e.name}: ${e.message}\n`);
    process.exitCode = 1;
  },
);
