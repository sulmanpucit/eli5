/**
 * Static checks for every GitHub Actions workflow (OPS-01). Workflows cannot be run in unit tests, so
 * the properties the schedule depends on are pinned here: crons match the slot config, one pipeline run
 * at a time, minimal token permissions, artifacts survive a timeout, and no untrusted string reaches a
 * shell script. Later plans (04-08 retry-upload, 04-09 heartbeat/token-health/backup) add a describe
 * block each.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { hhmmToMinutes } from '@eli5/core';
import { loadConfig } from '../src/config.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');
const workflowsDir = path.join(repoRoot, '.github/workflows');

interface Step {
  name?: string;
  id?: string;
  uses?: string;
  run?: string;
  if?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
  'timeout-minutes'?: number;
}
interface Job {
  needs?: string | string[];
  if?: string;
  'timeout-minutes'?: number;
  steps: Step[];
  outputs?: Record<string, string>;
}
interface Workflow {
  name: string;
  on: Record<string, unknown>;
  permissions?: Record<string, string>;
  concurrency?: { group: string; 'cancel-in-progress'?: boolean; queue?: string };
  env?: Record<string, string>;
  jobs: Record<string, Job>;
}

const readWorkflow = (file: string): Workflow =>
  parseYaml(readFileSync(path.join(workflowsDir, file), 'utf8')) as Workflow;

const workflowFiles = readdirSync(workflowsDir).filter((f) => /\.ya?ml$/.test(f));

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)],
  );
}

const allSteps = (wf: Workflow): Step[] => Object.values(wf.jobs).flatMap((j) => j.steps);

describe('every workflow', () => {
  it.each(workflowFiles)('%s: no run script interpolates inputs or event fields (T-04-06-02)', (file) => {
    for (const step of allSteps(readWorkflow(file))) {
      if (!step.run) continue;
      expect(step.run).not.toContain('${{ inputs.');
      expect(step.run).not.toContain('${{ github.event.');
    }
  });

  it.each(workflowFiles)('%s: every job has a timeout and checkout keeps no credentials', (file) => {
    const wf = readWorkflow(file);
    for (const job of Object.values(wf.jobs)) {
      expect(typeof job['timeout-minutes']).toBe('number');
      for (const step of job.steps) {
        if (step.uses?.startsWith('actions/checkout@')) expect(step.with?.['persist-credentials']).toBe(false);
      }
    }
  });

  it('no workflow or CI script writes secrets to an env file (T-04-06-01)', () => {
    const files = [...filesUnder(workflowsDir), ...filesUnder(path.join(repoRoot, 'scripts/ci'))];
    expect(files.length).toBeGreaterThan(2);
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toContain('--env-file');
  });

  it('no CI script traces commands (set -x would print values)', () => {
    for (const f of filesUnder(path.join(repoRoot, 'scripts/ci'))) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/set -[a-z]*x/);
    }
  });
});

describe('publish.yml (OPS-01, D-07, D-11, D-16)', () => {
  const wf = readWorkflow('publish.yml');
  const crons = ((wf.on.schedule as { cron: string }[] | undefined) ?? []).map((s) => s.cron);

  it('runs on the four off-the-hour crons and by hand', () => {
    expect(crons).toEqual(['17 12 * * *', '17 15 * * *', '17 20 * * *', '17 23 * * *']);
    for (const c of crons) expect(c.split(' ')[0]).not.toBe('0');
    expect(wf.on).toHaveProperty('workflow_dispatch');
  });

  it('the crons follow the schedule config (slot runs at slot - lead, catch-ups catchUpAfter later)', () => {
    const { schedule } = loadConfig({ root: repoRoot, env: {} });
    const expected = schedule.slotsUtc.flatMap((slot) => {
      const runStart = (hhmmToMinutes(slot) - schedule.leadMinutes + 1440) % 1440;
      const catchUp = (runStart + schedule.catchUpAfterMinutes) % 1440;
      return [runStart, catchUp].map((m) => `${17 + (m % 60)} ${Math.floor(m / 60)} * * *`);
    });
    expect([...crons].sort()).toEqual([...expected].sort());
    // Every cron fires inside the window it serves (the minute offset is below the window length).
    expect(schedule.leadMinutes).toBeGreaterThan(17);
  });

  it('serialises pipeline runs without cancelling pending ones (Pitfall 5)', () => {
    expect(wf.concurrency).toEqual({ group: 'pipeline', 'cancel-in-progress': false, queue: 'max' });
  });

  it('asks only for read permissions', () => {
    expect(wf.permissions).toEqual({ contents: 'read', actions: 'read' });
  });

  it('sets the owner switches from Actions variables with safe defaults (T-04-06-04)', () => {
    expect(wf.env?.ELI5_CONFIG_FILE).toBe('config/actions.yaml');
    expect(wf.env?.ELI5_KILL_SWITCH).toBe("${{ vars.ELI5_KILL_SWITCH || '0' }}");
    expect(wf.env?.ELI5_YOUTUBE_PRIVACY).toBe("${{ vars.ELI5_YOUTUBE_PRIVACY || 'private' }}");
    expect(wf.env?.ELI5_RECONCILE_AUTO_REUPLOAD).toBe("${{ vars.ELI5_RECONCILE_AUTO_REUPLOAD || '0' }}");
  });

  it('a cheap plan job gates the Docker publish job', () => {
    const plan = wf.jobs.plan!;
    expect(plan.outputs?.action).toBe('${{ steps.plan.outputs.action }}');
    expect(plan.steps.some((s) => s.uses?.startsWith('docker/'))).toBe(false);
    const planStep = plan.steps.find((s) => s.id === 'plan')!;
    expect(planStep.run).toContain('slot plan --json');
    expect(Object.keys(planStep.env ?? {}).sort()).toEqual(
      ['SLOT', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'TRIGGER', 'TURSO_AUTH_TOKEN', 'TURSO_DATABASE_URL'].sort(),
    );

    const publish = wf.jobs.publish!;
    expect(publish.needs).toBe('plan');
    expect(publish.if).toBe("needs.plan.outputs.action == 'run'");
  });

  it('runs publish --slot in the image through run-eli5.sh, with the step timeout below the job timeout (Pitfall 2)', () => {
    const publish = wf.jobs.publish!;
    const step = publish.steps.find((s) => s.name === 'Publish')!;
    expect(step.run).toContain('scripts/ci/run-eli5.sh eli5-run --');
    expect(step.run).toContain('publish --slot');
    expect(step['timeout-minutes']).toBeLessThan(publish['timeout-minutes']!);
    for (const name of ['ANTHROPIC_API_KEY', 'FAL_KEY', 'TOKEN_ENC_KEY', 'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN']) {
      expect(step.env?.[name]).toBe(`\${{ secrets.${name} }}`);
    }
    // Every secret the step receives is one run-eli5.sh passes into the container.
    const script = readFileSync(path.join(repoRoot, 'scripts/ci/run-eli5.sh'), 'utf8');
    for (const name of Object.keys(step.env ?? {}).filter((n) => !['SLOT', 'TRIGGER'].includes(n))) {
      expect(script, name).toMatch(new RegExp(`^\\s+${name}$`, 'm'));
    }
  });

  it('always collects the video and keeps it 14 days as video-<jobId> (D-16)', () => {
    const steps = wf.jobs.publish!.steps;
    const collect = steps.find((s) => s.id === 'collect')!;
    expect(collect.if).toContain('always()');
    expect(collect.run).toContain('scripts/ci/collect-artifact.sh eli5-run');
    const upload = steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'))!;
    expect(upload.if).toContain('always()');
    expect(upload.with?.['retention-days']).toBe(14);
    expect(String(upload.with?.name)).toMatch(/^video-/);
    expect(steps.indexOf(upload)).toBeGreaterThan(steps.indexOf(collect));
  });

  it('downloads pending videos (GH_TOKEN, validated ids, plan output via env) before Publish, which gets --pending-dir (D-16)', () => {
    expect(wf.jobs.plan!.outputs?.pending).toBe('${{ steps.plan.outputs.pending }}');
    expect(wf.jobs.plan!.steps.find((s) => s.id === 'plan')!.run).toContain("jq -c '.pending");
    const steps = wf.jobs.publish!.steps;
    const download = steps.find((s) => s.name === 'Download pending videos')!;
    const publish = steps.find((s) => s.name === 'Publish')!;
    expect(steps.indexOf(download)).toBeLessThan(steps.indexOf(publish));
    expect(download.env?.GH_TOKEN).toBe('${{ github.token }}');
    expect(download.env?.PENDING).toBe('${{ needs.plan.outputs.pending }}');
    expect(download.run).not.toContain('${{');
    expect(download.run).toContain('gh run download');
    expect(download.run).toContain('^j_[0-9]{14}_[0-9a-f]{6}$');
    expect(download.run).toContain('^[0-9]+$');
    expect(download.run).toContain('mkdir -p pending');
    expect(publish.run).toContain('--in pending:/app/pending');
    expect(publish.run).toContain('--pending-dir /app/pending');
  });
});

describe('retry-upload.yml (OPS-05, D-16)', () => {
  const wf = readWorkflow('retry-upload.yml');
  const job = wf.jobs.retry!;
  const steps = job.steps;

  it('is dispatched by hand with a required job_id', () => {
    expect(Object.keys(wf.on)).toEqual(['workflow_dispatch']);
    const inputs = (wf.on.workflow_dispatch as { inputs: Record<string, { required?: boolean; type?: string }> }).inputs;
    expect(inputs.job_id).toMatchObject({ required: true, type: 'string' });
  });

  it('shares the pipeline concurrency group with publish.yml (never runs next to a scheduled run)', () => {
    expect(wf.concurrency).toEqual({ group: 'pipeline', 'cancel-in-progress': false, queue: 'max' });
    expect(wf.concurrency?.group).toBe(readWorkflow('publish.yml').concurrency?.group);
  });

  it('asks only for read permissions (T-04-08-05)', () => {
    expect(wf.permissions).toEqual({ contents: 'read', actions: 'read' });
  });

  it('has a job timeout and the same owner switches as publish.yml', () => {
    expect(typeof job['timeout-minutes']).toBe('number');
    expect(wf.env).toEqual(readWorkflow('publish.yml').env);
  });

  it('validates the job id before any step uses it, and passes it only through env (T-04-08-02)', () => {
    const validate = steps.findIndex((s) => s.name === 'Validate');
    expect(validate).toBeGreaterThanOrEqual(0);
    expect(steps[validate]!.env?.JOB_ID).toBe('${{ inputs.job_id }}');
    expect(steps[validate]!.run).toContain('^j_[0-9]{14}_[0-9a-f]{6}$');
    steps.forEach((s, i) => {
      if (i !== validate && (s.env?.JOB_ID !== undefined || s.run?.includes('JOB_ID'))) expect(i, s.name).toBeGreaterThan(validate);
      if (s.run) {
        expect(s.run).not.toContain('${{ inputs.');
        expect(s.run).not.toContain('${{ github.event.');
      }
    });
  });

  it('locates the artifact from the DB, downloads it with GH_TOKEN and runs upload retry in the image', () => {
    const locate = steps.find((s) => s.id === 'locate')!;
    expect(locate.run).toContain('upload pending --job "$JOB_ID" --json');
    expect(locate.run).toContain('^[0-9]+$');
    expect(locate.run).toContain('video-$JOB_ID');
    const download = steps.find((s) => s.name === 'Download')!;
    expect(download.env?.GH_TOKEN).toBe('${{ github.token }}');
    expect(download.run).toContain('gh run download "$RUN_ID" -n "$NAME" -D "pending/$JOB_ID"');
    const retry = steps.find((s) => s.id === 'retry')!;
    expect(retry.run).toContain('scripts/ci/run-eli5.sh eli5-retry --in');
    expect(retry.run).toContain('upload retry --job "$JOB_ID" --video');
    expect(retry['timeout-minutes']).toBeLessThan(job['timeout-minutes']!);
    expect(steps.indexOf(download)).toBeLessThan(steps.indexOf(retry));
    // Every secret the step receives is one run-eli5.sh passes into the container.
    const script = readFileSync(path.join(repoRoot, 'scripts/ci/run-eli5.sh'), 'utf8');
    for (const name of Object.keys(retry.env ?? {}).filter((n) => n !== 'JOB_ID')) {
      expect(script, name).toMatch(new RegExp(`^\\s+${name}$`, 'm'));
    }
  });
});

/** Shared checks for the small cron workflows (heartbeat, backup, token-health): no Docker, own group. */
function cronWorkflowChecks(file: string, group: string, secrets: string[]): void {
  const wf = readWorkflow(file);
  const crons = ((wf.on.schedule as { cron: string }[] | undefined) ?? []).map((s) => s.cron);

  it('runs on an off-the-hour cron and by hand', () => {
    expect(crons.length).toBeGreaterThan(0);
    for (const c of crons) expect(c.split(' ')[0]).not.toMatch(/^0+$/);
    expect(wf.on).toHaveProperty('workflow_dispatch');
  });

  it(`has its own concurrency group (${group}), never 'pipeline' (research anti-pattern)`, () => {
    expect(wf.concurrency).toEqual({ group, 'cancel-in-progress': false });
    expect(wf.concurrency?.group).not.toBe('pipeline');
  });

  it('asks only for contents: read', () => {
    expect(wf.permissions).toEqual({ contents: 'read' });
  });

  it('sets the CI config overlay and the kill switch from Actions variables', () => {
    expect(wf.env?.ELI5_CONFIG_FILE).toBe('config/actions.yaml');
    expect(wf.env?.ELI5_KILL_SWITCH).toBe("${{ vars.ELI5_KILL_SWITCH || '0' }}");
  });

  it('runs without Docker, with short timeouts, and passes secrets by name to the pnpm eli5 step only', () => {
    for (const job of Object.values(wf.jobs)) {
      expect(job['timeout-minutes']).toBeLessThanOrEqual(20);
      for (const step of job.steps) {
        expect(step.uses ?? '').not.toMatch(/^docker\//);
        expect(step.run ?? '').not.toMatch(/\bdocker\b|run-eli5\.sh|--env-file/);
        expect(step.run ?? '').not.toContain('${{');
      }
    }
    const steps = allSteps(wf);
    const withSecrets = steps.filter((s) => Object.values(s.env ?? {}).some((v) => v.includes('secrets.')));
    expect(withSecrets).toHaveLength(1);
    expect(withSecrets[0]!.run).toMatch(/^pnpm eli5 /);
    const env = withSecrets[0]!.env ?? {};
    expect(Object.keys(env).sort()).toEqual([...secrets].sort());
    for (const name of secrets) expect(env[name]).toBe(`\${{ secrets.${name} }}`);
    expect(steps.some((s) => s.run?.includes('pnpm install --frozen-lockfile'))).toBe(true);
  });
}

describe('heartbeat.yml (OPS-04 / D-15)', () => {
  cronWorkflowChecks('heartbeat.yml', 'heartbeat', ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']);

  it('runs every 6 h at :47 and calls pnpm eli5 heartbeat', () => {
    const wf = readWorkflow('heartbeat.yml');
    expect(wf.on.schedule).toEqual([{ cron: '47 */6 * * *' }]);
    expect(allSteps(wf).some((s) => s.run === 'pnpm eli5 heartbeat')).toBe(true);
  });
});

describe('backup.yml (OPS-08 / D-18)', () => {
  cronWorkflowChecks('backup.yml', 'backup', ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN']);

  it('dumps nightly at 03:37 UTC and keeps the gzip 30 days as a private artifact', () => {
    const wf = readWorkflow('backup.yml');
    expect(wf.on.schedule).toEqual([{ cron: '37 3 * * *' }]);
    const steps = allSteps(wf);
    const dump = steps.find((s) => s.run?.includes('pnpm eli5 db dump --out'))!;
    expect(dump.run).toContain('backup/state-');
    const upload = steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'))!;
    expect(steps.indexOf(upload)).toBeGreaterThan(steps.indexOf(dump));
    expect(upload.with).toMatchObject({ path: 'backup/', 'retention-days': 30, 'if-no-files-found': 'error' });
    expect(String(upload.with?.name)).toBe('db-backup-${{ github.run_id }}');
  });

  it('never receives the token encryption key (the dump holds ciphertext only, T-04-09-01)', () => {
    expect(readFileSync(path.join(workflowsDir, 'backup.yml'), 'utf8')).not.toContain('secrets.TOKEN_ENC_KEY');
  });
});

describe('token-health.yml (OPS-07 / D-17)', () => {
  cronWorkflowChecks('token-health.yml', 'token-health', [
    'GOOGLE_OAUTH_CLIENT_ID',
    'GOOGLE_OAUTH_CLIENT_SECRET',
    'TOKEN_ENC_KEY',
    'TURSO_DATABASE_URL',
    'TURSO_AUTH_TOKEN',
    'TELEGRAM_BOT_TOKEN',
    'TELEGRAM_CHAT_ID',
  ]);

  it('runs daily at 10:23 UTC, before the first publish cron of the day, and calls pnpm eli5 token check', () => {
    const wf = readWorkflow('token-health.yml');
    expect(wf.on.schedule).toEqual([{ cron: '23 10 * * *' }]);
    const minutes = (cron: string) => {
      const [m, h] = cron.split(' ');
      return Number(h) * 60 + Number(m);
    };
    const publishCrons = ((readWorkflow('publish.yml').on.schedule as { cron: string }[]) ?? []).map((s) => minutes(s.cron));
    const firstSlotRun = Math.min(...publishCrons);
    expect(minutes('23 10 * * *')).toBeLessThan(firstSlotRun);
    // Early enough for the owner to re-auth (at least 90 min of warning).
    expect(firstSlotRun - minutes('23 10 * * *')).toBeGreaterThanOrEqual(90);
    expect(allSteps(wf).some((s) => s.run === 'pnpm eli5 token check')).toBe(true);
  });
});
