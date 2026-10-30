import { parseArgs } from 'node:util';
import type { RunOutcome } from '@eli5/core';
import { loadConfig } from './config.js';
import { buildContainer } from './container.js';
import { createLogger } from './logger.js';
import { runPipeline } from './orchestrator/run.js';
import { findRepoRoot } from './repo-root.js';

const USAGE = `Usage: pnpm eli5 <command> [options]

Commands:
  run [--topic "<question>"]   Produce one video (fake adapters by default)
`;

const EXIT_CODES: Record<RunOutcome, number> = {
  rendered: 0,
  published: 0,
  dry_run_complete: 0,
  blocked_kill_switch: 0,
  exhausted: 2,
  failed: 1,
};

async function main(argv: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: { topic: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  const [command] = positionals;
  if (values.help || command !== 'run') {
    process.stderr.write(USAGE);
    return values.help ? 0 : 64;
  }

  const root = findRepoRoot();
  const config = loadConfig({ root });
  const logger = createLogger();
  logger.info(
    {
      channel: config.channel.name,
      providers: { topics: config.topics.provider, llm: config.llm.provider, tts: config.tts.provider },
      runsDir: config.paths.runsDir,
    },
    'eli5 run starting',
  );

  const deps = buildContainer({ config, logger, env: process.env });
  const summary = await runPipeline(deps, { topicOverride: values.topic ?? null });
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
