import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { AppConfigSchema } from '@eli5/core';
import { ConfigError, deepMerge, loadConfig } from '../src/config.js';
import { loadStyleCatalog } from '../src/adapters/llm/prompts.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');
const readYaml = (rel: string): Record<string, unknown> =>
  parseYaml(readFileSync(path.join(repoRoot, rel), 'utf8')) as Record<string, unknown>;

function expectRealProviders(cfg: ReturnType<typeof AppConfigSchema.parse>): void {
  expect(cfg.topics.provider).toBe('seed-file');
  expect(cfg.llm.provider).toBe('anthropic');
  expect(cfg.tts.provider).toBe('fal');
  if (cfg.tts.provider === 'fal') expect(cfg.tts.voice).toBe('Chris');
  expect(cfg.publisher.youtube.provider).toBe('youtube');
  if (cfg.llm.provider === 'anthropic') {
    expect(cfg.llm.writerModel).toBe('claude-haiku-5-5');
    expect(cfg.llm.verifierModel).toBe('claude-sonnet-5-5');
  }
  if (cfg.publisher.youtube.provider === 'youtube') {
    expect(cfg.publisher.youtube.privacy).toBe('private');
    expect(cfg.publisher.youtube.containsSyntheticMedia).toBe(true);
  }
  expect(cfg.pipeline.dryRun).toBe(false);
  // D-15: real runs use the owner's YouTube Audio Library tracks.
  expect(cfg.music.provider).toBe('library');
  // VID-03: real runs search Pexels then Pixabay.
  expect(cfg.stock.provider).toBe('real');
}

describe('config/real.example.yaml', () => {
  it('merged over config/default.yaml validates with every adapter on its real provider', () => {
    const merged = deepMerge(readYaml('config/default.yaml'), readYaml('config/real.example.yaml'));
    expectRealProviders(AppConfigSchema.parse(merged));
  });

  it('contains no secret-looking values', () => {
    const text = readFileSync(path.join(repoRoot, 'config/real.example.yaml'), 'utf8');
    expect(text).not.toMatch(/sk-ant-|apiKey:|secret:|token:/i);
  });
});

describe('config/actions.yaml (OPS-01, GitHub Actions overlay)', () => {
  const cfg = AppConfigSchema.parse(deepMerge(readYaml('config/default.yaml'), readYaml('config/actions.yaml')));

  it('merged over config/default.yaml validates with the CI providers', () => {
    expect(cfg.topics.provider).toBe('seed-file');
    expect(cfg.llm.provider).toBe('anthropic');
    if (cfg.llm.provider === 'anthropic') {
      expect(cfg.llm.writerModel).toBe('claude-haiku-5-5');
      expect(cfg.llm.verifierModel).toBe('claude-sonnet-5-5');
    }
    // Published videos use the channel voice only (no Edge fallback in CI).
    expect(cfg.tts.provider).toBe('fal');
    if (cfg.tts.provider === 'fal') expect(cfg.tts.voice).toBe('Chris');
    expect(cfg.music.provider).toBe('library');
    expect(cfg.stock.provider).toBe('off');
    expect(cfg.pipeline.dryRun).toBe(false);
  });

  it('publishes privately to YouTube only, with the AI disclosure and no automatic re-upload', () => {
    expect(cfg.publisher.youtube.provider).toBe('youtube');
    if (cfg.publisher.youtube.provider === 'youtube') {
      expect(cfg.publisher.youtube.privacy).toBe('private');
      expect(cfg.publisher.youtube.containsSyntheticMedia).toBe(true);
    }
    expect(cfg.reconcile.autoReupload).toBe(false);
    const enabled = Object.entries(cfg.publishing.platforms)
      .filter(([, on]) => on)
      .map(([p]) => p);
    expect(enabled).toEqual(['youtube']);
    expect(cfg.schedule.slotsUtc).toEqual(['14:00', '22:00']);
  });

  it('contains no secret-looking values', () => {
    const text = readFileSync(path.join(repoRoot, 'config/actions.yaml'), 'utf8');
    expect(text).not.toMatch(/sk-ant-|api_key|apiKey:|secret|token:/i);
  });

  it('loads through ELI5_CONFIG_FILE like the workflow does', () => {
    const loaded = loadConfig({ root: repoRoot, env: { ELI5_CONFIG_FILE: 'config/actions.yaml', ANTHROPIC_API_KEY: 'x', FAL_KEY: 'x' } });
    expect(loaded.tts.provider).toBe('fal');
    expect(loaded.channel.name).not.toMatch(/placeholder/i);
  });
});

describe('config/style.yaml (VID-04, D-12, D-15, D-16)', () => {
  it('loads through the contrast rule with the starting pools', () => {
    const cfg = loadConfig({ root: repoRoot, env: {} });
    expect(cfg.paths.styleFile).toBe(path.join(repoRoot, 'config/style.yaml'));
    const cat = loadStyleCatalog(cfg.paths.styleFile);
    expect(cat.palettes.length).toBeGreaterThanOrEqual(6);
    expect([...cat.captionStyles].sort()).toEqual(['color', 'pill', 'pop', 'underline']);
    expect([...cat.captionPositions].sort()).toEqual(['middle', 'top']);
    expect(cat.settings.map((s) => s.id).sort()).toEqual(['beach', 'meadow', 'snow', 'spaceRock']);
    expect(cat.props.length).toBeGreaterThanOrEqual(8);
    expect([...cat.cameraStyles].sort()).toEqual(['orbit', 'overhead', 'pushIn']);
  });
});

describe('ELI5_CONFIG_FILE overlay (Docker real mode)', () => {
  it('loads the named file instead of config/local.yaml', () => {
    const cfg = loadConfig({ root: repoRoot, env: { ELI5_CONFIG_FILE: 'config/real.example.yaml' } });
    expectRealProviders(cfg);
  });

  it('accepts an absolute path, and env overrides still win over it', () => {
    const cfg = loadConfig({
      root: repoRoot,
      env: { ELI5_CONFIG_FILE: path.join(repoRoot, 'config/real.example.yaml'), ELI5_TTS_PROVIDER: 'fake' },
    });
    expect(cfg.llm.provider).toBe('anthropic');
    expect(cfg.tts.provider).toBe('fake');
  });

  it('throws a ConfigError naming ELI5_CONFIG_FILE when the file is missing', () => {
    const load = () => loadConfig({ root: repoRoot, env: { ELI5_CONFIG_FILE: 'config/does-not-exist.yaml' } });
    expect(load).toThrow(ConfigError);
    expect(load).toThrow(/ELI5_CONFIG_FILE/);
  });
});

describe('.env.example', () => {
  const envExample = readFileSync(path.join(repoRoot, '.env.example'), 'utf8');
  const listed = new Set(
    envExample
      .split('\n')
      .map((l) => /^([A-Z][A-Z0-9_]*)=/.exec(l)?.[1])
      .filter((n): n is string => n !== undefined),
  );

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const p = path.join(dir, name);
      return statSync(p).isDirectory() ? sourceFiles(p) : p.endsWith('.ts') ? [p] : [];
    });
  }

  it('commits names only, never values', () => {
    expect(envExample).not.toMatch(/^[A-Z_]+=.+/m);
  });

  it('lists every env var read in apps/pipeline/src', () => {
    const srcDir = path.join(repoRoot, 'apps/pipeline/src');
    const used = new Set<string>();
    for (const file of sourceFiles(srcDir)) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/\benv(?:\.([A-Z][A-Z0-9_]+)|\[['"]([A-Z][A-Z0-9_]+)['"]\])/g)) {
        used.add((m[1] ?? m[2])!);
      }
    }
    // ENV_OVERRIDES keys are read via a loop (env[envName]), so add them explicitly.
    const configSrc = readFileSync(path.join(srcDir, 'config.ts'), 'utf8');
    const table = /ENV_OVERRIDES[^{]*\{([\s\S]*?)\};/.exec(configSrc)?.[1] ?? '';
    for (const m of table.matchAll(/^\s*([A-Z][A-Z0-9_]+):/gm)) used.add(m[1]!);

    expect(used.size).toBeGreaterThan(10);
    const missing = [...used].filter((n) => !listed.has(n)).sort();
    expect(missing).toEqual([]);
  });
});

describe('hermetic config for tests (explicit env)', () => {
  it('ignores an implicit config/local.yaml when an explicit env is passed', async () => {
    const { mkdtemp, mkdir, copyFile, rm } = await import('node:fs/promises');
    const os = await import('node:os');
    const root = await mkdtemp(path.join(os.tmpdir(), 'eli5-cfg-'));
    try {
      await mkdir(path.join(root, 'config'));
      await copyFile(path.join(repoRoot, 'config/default.yaml'), path.join(root, 'config/default.yaml'));
      await copyFile(path.join(repoRoot, 'config/real.example.yaml'), path.join(root, 'config/local.yaml'));
      const cfg = loadConfig({ root, env: {} });
      expect(cfg.llm.provider).toBe('fake');
      expect(cfg.publisher.youtube.provider).toBe('fake');
      // An explicit ELI5_CONFIG_FILE still applies.
      const real = loadConfig({ root, env: { ELI5_CONFIG_FILE: 'config/local.yaml', ANTHROPIC_API_KEY: 'x' } });
      expect(real.publisher.youtube.provider).toBe('youtube');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('ELI5_NO_DOTENV (WR-09)', () => {
  it('stops loadConfig from filling process.env from <root>/.env', async () => {
    const { mkdtemp, mkdir, copyFile, writeFile, rm } = await import('node:fs/promises');
    const os = await import('node:os');
    const root = await mkdtemp(path.join(os.tmpdir(), 'eli5-dotenv-'));
    const SENTINEL = 'ELI5_WR09_DOTENV_SENTINEL';
    const savedOptOut = process.env.ELI5_NO_DOTENV;
    try {
      await mkdir(path.join(root, 'config'));
      await copyFile(path.join(repoRoot, 'config/default.yaml'), path.join(root, 'config/default.yaml'));
      await writeFile(path.join(root, '.env'), `${SENTINEL}=from-dotenv\n`);
      delete process.env[SENTINEL];

      process.env.ELI5_NO_DOTENV = '1';
      loadConfig({ root });
      expect(process.env[SENTINEL]).toBeUndefined();

      // Without the opt-out the implicit .env load still happens (production behaviour).
      delete process.env.ELI5_NO_DOTENV;
      loadConfig({ root });
      expect(process.env[SENTINEL]).toBe('from-dotenv');
    } finally {
      delete process.env[SENTINEL];
      if (savedOptOut === undefined) delete process.env.ELI5_NO_DOTENV;
      else process.env.ELI5_NO_DOTENV = savedOptOut;
      await rm(root, { recursive: true, force: true });
    }
  });
});
