import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DIAGRAM_SCENES,
  isSingleEmoji,
  lintPasses,
  lintScript,
  targetWordRange,
  valueNumbersSpoken,
  type BeatRole,
} from '@eli5/core';
import { SKY_BLUE_SCRIPT } from '../src/adapters/llm/fake-script.js';
import { fakeScriptFor } from '../src/adapters/llm/fake.js';
import {
  factcheckPromptVars,
  loadJargon,
  loadPromptTemplate,
  loadVariationCatalog,
  renderPrompt,
  scriptPromptVars,
} from '../src/adapters/llm/prompts.js';
import { ConfigError } from '../src/config.js';
import { CATALOG, JARGON } from '../../../packages/core/test/fixtures/jargon.js';
import { repoRoot } from './helpers/deps.js';

const promptsDir = path.join(repoRoot, 'config', 'prompts');
const variationFile = path.join(repoRoot, 'config', 'variation.yaml');

describe('prompt rendering (D-06)', () => {
  it('substitutes {{name}} and hashes the rendered text', () => {
    const a = renderPrompt('Hello {{who}}, {{n}} words', { who: 'you', n: 3 });
    expect(a.text).toBe('Hello you, 3 words');
    expect(a.version).toMatch(/^[0-9a-f]{12}$/);
    expect(renderPrompt('Hello {{who}}', { who: 'me' }).version).not.toBe(a.version);
  });

  it('an unreplaced placeholder is a ConfigError naming the placeholder only', () => {
    expect(() => renderPrompt('Hi {{missing}}', {})).toThrow(ConfigError);
    expect(() => renderPrompt('Hi {{missing}}', {})).toThrow(/\{\{missing\}\}/);
  });

  it('script.md and factcheck.md render fully from jargon.yaml with no onScreenText', () => {
    const jargon = loadJargon(promptsDir);
    const script = renderPrompt(loadPromptTemplate(promptsDir, 'script'), scriptPromptVars(jargon, { min: 208, max: 232 }));
    const fc = renderPrompt(loadPromptTemplate(promptsDir, 'factcheck'), factcheckPromptVars(jargon));
    for (const text of [script.text, fc.text]) {
      expect(text).not.toMatch(/\{\{/);
      expect(text).not.toMatch(/onScreenText/i);
    }
    expect(script.text).toContain('molecule -> "tiny bits of air"');
    expect(script.text).toContain('kids, kiddo');
    expect(script.text).toContain('"subscribe"');
    expect(fc.text).toContain('molecule, atom');
  });

  it('a jargon edit changes the script promptVersion', () => {
    const jargon = loadJargon(promptsDir);
    const tpl = loadPromptTemplate(promptsDir, 'script');
    const v1 = renderPrompt(tpl, scriptPromptVars(jargon, { min: 208, max: 232 })).version;
    const v2 = renderPrompt(tpl, scriptPromptVars({ ...jargon, cta: [...jargon.cta, 'smash that'] }, { min: 208, max: 232 })).version;
    expect(v2).not.toBe(v1);
  });
});

describe('jargon.yaml / variation.yaml (single source, T-02-02)', () => {
  it('jargon.yaml loads to exactly the lists core tests use', () => {
    expect(loadJargon(promptsDir)).toEqual(JARGON);
  });

  it('variation.yaml loads to exactly the catalog core tests use', () => {
    expect(loadVariationCatalog(variationFile)).toEqual(CATALOG);
  });

  it('an invalid catalog is a ConfigError naming the file, not its content', async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'eli5-var-'));
    try {
      const file = path.join(tmp, 'variation.yaml');
      await writeFile(file, 'structures: {}\nhookStyles: [secret-hook]\nanalogyWorlds: []\n');
      expect(() => loadVariationCatalog(file)).toThrow(ConfigError);
      expect(() => loadVariationCatalog(file)).toThrow(/variation\.yaml/);
      expect(() => loadVariationCatalog(file)).not.toThrow(/secret-hook/);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe('fake writer', () => {
  it('embeds the core sky-blue fixture unchanged', () => {
    const fixture = JSON.parse(
      readFileSync(path.join(repoRoot, 'packages', 'core', 'test', 'fixtures', 'sky-blue-script.json'), 'utf8'),
    );
    expect(SKY_BLUE_SCRIPT).toEqual(fixture);
  });

  it('VID-02/VID-03: covers all 4 diagram scenes with spoken values, one cutaway after beat 1 and cast emoji', () => {
    const scenes = new Set(SKY_BLUE_SCRIPT.beats.map((b) => b.visual.scene));
    for (const s of ['labeled_diagram', 'process_flow', 'comparison', 'scale_zoom'] as const) expect(scenes.has(s)).toBe(true);
    for (const b of SKY_BLUE_SCRIPT.beats) {
      if (DIAGRAM_SCENES.includes(b.visual.scene)) {
        expect(b.visual.diagram, b.id).not.toBeNull();
        for (const it of b.visual.diagram!.items) {
          if (it.value !== null) expect(valueNumbersSpoken(it.value, b.narration)).toBe(true);
        }
      } else {
        expect(b.visual.diagram, b.id).toBeNull();
      }
    }
    expect(SKY_BLUE_SCRIPT.beats.some((b) => b.visual.diagram?.items.some((i) => i.value === '5x'))).toBe(true);
    const cut = SKY_BLUE_SCRIPT.beats.map((b, i) => ({ b, i })).filter(({ b }) => b.cutaway !== null);
    expect(cut).toHaveLength(1);
    expect(cut[0]!.i).toBeGreaterThanOrEqual(3);
    expect(cut[0]!.b.cutaway).toEqual({ stockQuery: 'ocean waves beach', frame: 'window', label: 'Real ocean' });
    for (const c of SKY_BLUE_SCRIPT.cast) expect(isSingleEmoji(c.emoji), c.id).toBe(true);
  });

  it.each(Object.entries(CATALOG.structures))('fakeScriptFor(%s) passes lint', (_id, roles) => {
    const structure = roles as readonly BeatRole[];
    const issues = lintScript(fakeScriptFor(structure), {
      structure,
      targets: targetWordRange({ targetSec: [70, 78], wordsPerSec: 2.8 }, 1.06),
      jargon: JARGON,
    });
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(lintPasses(issues)).toBe(true);
  });
});
