import { parseArgs } from 'node:util';
import { loadConfig } from './config.js';
import { buildContainer } from './container.js';
import { openDb } from './db/client.js';
import { EXIT_CODES } from './exit-codes.js';
import { createLogger } from './logger.js';
import { runPipeline } from './orchestrator/run.js';
import { isDryRun, isKillSwitchOn } from './orchestrator/switches.js';
import { findRepoRoot } from './repo-root.js';

const USAGE = `Usage: pnpm eli5 <command> [options]

Commands:
  run [--topic "<question>"] [--job <id>] [--dry-run]
                               Produce one video (fake adapters by default). Resumes the
                               latest unfinished job, or the job given by --job.
                               --dry-run renders but never publishes.
  db migrate                   Apply pending database migrations and exit
`;


async function main(argv: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: { topic: { type: 'string' }, job: { type: 'string' }, 'dry-run': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  });
  const [command, sub] = positionals;
  const isRun = command === 'run' && sub === undefined;
  const isMigrate = command === 'db' && sub === 'migrate';
  if (values.help || (!isRun && !isMigrate)) {
    process.stderr.write(USAGE);
    return values.help ? 0 : 64;
  }

  const root = findRepoRoot();
  const config = loadConfig({ root });
  const logger = createLogger();

  if (isMigrate) {
    // openDb always applies pending migrations.
    const { close } = await openDb(config.db);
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
        'publisher.youtube': config.publisher.youtube.provider,
      },
      dryRun: isDryRun(config, process.env, values['dry-run'] ?? false),
      killSwitch: isKillSwitchOn(config),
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
